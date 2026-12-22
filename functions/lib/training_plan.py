"""Inputs and bounded output for a reviewable, measurement-aware training plan."""

from collections import Counter
import json
import re
import unicodedata
from datetime import date, timedelta
from math import isfinite
from pathlib import Path

from lib.exercise_focus import exercise_focus, requested_area, set_exercise_focus
from lib.load_basis import generated_convention
from lib.hypertrophy import volume_issues


# Compact list checked against the web catalog in training-plan.spec.ts.
_DEMOS = json.loads(Path(__file__).with_name("plan_demos.json").read_text(encoding="utf-8"))
DEMO_RULES = (
    "Use exact English names from the lists below for exercise.name so demonstrations work. "
    "Keep cues, grip details and per-side instructions in notes. Always respect the requested movement, "
    "equipment and restrictions. Use an unlisted name only if there is no suitable listed exercise.\n"
    "Prefer these GIFs: " + " | ".join(_DEMOS["gifs"]) + "\n"
    "Additional animated exercises: " + " | ".join(_DEMOS["frames"]) + "\n"
)

HYPERTROPHY_BALANCE_RULES = (
    "For hypertrophy, plan the weekly resistance work across movement patterns before assigning exercises to days. "
    "For a balanced full-body plan, distribute pressing, horizontal and vertical pulling, "
    "knee-dominant work, hip hinges and knee flexion across the week as equipment and restrictions allow. "
    "Review weekly direct sets for chest, back, front/side/rear delts, quads, hamstrings, glutes, calves and arms. "
    "Count presses and pulls as additional work for the arms and shoulders when choosing isolation volume. "
    "Avoid two similar curl variations on multiple days when back needs more work, or repeatedly training rear delts "
    "while giving side delts just one small slot. Keep a requested emphasis without crowding out complementary work. "
    "Prescribe resistance training only. No cardio, cycling, conditioning, extra warm-up or mobility blocks. "
    "Do not fill time with redundant exercises, excess sets, prolonged holds or inflated rest. "
    "Plan recoverable weekly volume first. Around 10 challenging weekly sets per major muscle is a reference, "
    "not a quota. Scale to experience and capacity. "
    "Allow recovery between hard exposures. Vary sets, reps and rest by movement on each day. "
    "Across days vary the actual set and rep distributions by training emphasis. Never reuse a day's "
    "prescription by swapping names, changing rests or reordering slots. "
    "Use at most TWO nonconsecutive days of direct abdominal/core training in the entire week, "
    "one targeted movement per such day. In a six-day push/pull/legs rotation reserve it for the two "
    "push days. On all other days omit direct abs, planks, leg raises, crunches, antirotation and oblique work. "
    "Count bracing in compounds as indirect. Do not replace core with repetitive arm work. "
    "Use duration_sec for static holds, never count a plank in repetitions. "
    "For example, demanding compounds 3-4 sets of 6-9 reps with 150-240s rest, secondary lifts 3 sets of "
    "8-12 with 120-180s, isolation 2-3 sets of 12-20 with 60-120s. Choose a specific rep target per lift. "
    "Use controlled full comfortable range, usually 1-3 reps in reserve, no required failure. Explain when to "
    "add reps or load and when to reduce volume. Never prescribe the same rep scheme across a workout.\n"
)

WEEKLY_EMPHASIS_RULES = (
    "Never repeat the same exercise on adjacent training days, including core work and timed exercises. "
    "A different grip or machine does not make consecutive face pulls or shrugs acceptable. "
    "Treat seated, standing and leg press calf raises as the same movement for recovery. "
    "In a push/pull/legs split reserve calf work for the two leg sessions. "
    "Keep face pulls and shrugs on pulling days, not the preceding push day. For seven days check day 7 against day 1. "
    "Resolve conflicts with complementary work that fits the goal and restrictions. Never pad the session. "
    "Focus means priorities within a balanced whole-body week, never an exclusive list of muscles. "
    "Give EACH priority direct work early on relevant days, with recovery between hard exposures. "
    "Keep complementary pushing, pulling, lower body and core work across the week. Respect restrictions first. "
    "Do not turn every day into a focus day. "
    "Adapt to the available equipment. Explain how you distributed priorities in the description.\n"
)


def training_preferences(db, uid):
    """Supply only the requesting user's relevant statements, without chat or provenance IDs."""
    from lib.chat_memory import read_memory
    try:
        facts = read_memory(db, uid)["facts"]
    except Exception:
        # An unavailable optional context source must not block generation or change memory.
        print("Training memory unavailable, using profile and current request.")
        return []
    categories = {"training_goal", "schedule", "equipment", "experience", "movement_constraint"}
    return [{"category": fact["category"], "text": fact["text"]} for fact in facts
            if fact["category"] in categories]


def weekly_priorities(text):
    """Recognize lists of standalone areas without guessing at free text or exclusions."""
    labels = re.split(r"\s*(?:[,;/+&]|\b(?:and|y)\b)\s*", text, flags=re.I)
    aliases = {"pectorales": "chest", "pecs": "chest", "hombro": "shoulders", "delts": "shoulders",
               "deltoides": "shoulders", "piernas": "legs", "legs": "legs"}
    areas = [aliases.get(label.strip().casefold()) or requested_area(label) for label in labels if label.strip()]
    return tuple(dict.fromkeys(areas)) if all(areas) else ()


GOALS = {"fat_loss", "muscle_gain", "endurance", "general"}
METRIC_UNITS = {"weight_kg": "kg", "body_fat_pct": "%", "lean_mass_kg": "kg",
                "skeletal_muscle_kg": "kg", "waist_cm": "cm"}
IMPORTED_METRIC_UNITS = {**METRIC_UNITS, "body_fat_kg": "kg", "muscle_mass_kg": "kg", "muscle_mass_pct": "%",
                         "skeletal_muscle_pct": "%", "height_cm": "cm", "hips_cm": "cm", "chest_cm": "cm",
                         "relaxed_arm_cm": "cm", "tensed_arm_cm": "cm", "arms_cm": "cm", "thighs_cm": "cm", "calf_cm": "cm"}


def _measured_date(entry):
    value = entry.get("measured_at")
    if not isinstance(value, str) or len(value) != 10:
        return None
    try:
        return date.fromisoformat(value)
    except ValueError:
        return None


def _imported_kind(entry):
    kind = entry.get("source_import_kind")
    if kind in ("pdf", "text", "image"):
        return kind
    path = str(entry.get("storage_path") or entry.get("original_url") or "").lower().partition("?")[0]
    if path.endswith(".pdf"):
        return "pdf"
    if path.endswith((".jpg", ".jpeg", ".png", ".webp")):
        return "image"
    if entry.get("import_id") and not path:
        return "text"


def training_measurement_sources(entries, today):
    """Keep distinct confirmed PDF/text observations, including dated historical references."""
    sources = []
    seen = set()
    counts = {}
    cutoff = today - timedelta(days=90)
    for entry in sorted(entries, key=lambda row: _measured_date(row) or date.min, reverse=True):
        kind = _imported_kind(entry)
        if not kind or counts.get(kind, 0) >= 3 or entry.get("confirmed") is not True:
            continue
        measured = _measured_date(entry)
        if measured and measured > today:
            continue
        metrics = []
        for metric in entry.get("metrics", []):
            key, unit, value = (metric.get(field) for field in ("key", "unit", "value"))
            if (key in IMPORTED_METRIC_UNITS and unit == IMPORTED_METRIC_UNITS[key]
                    and type(value) in (int, float) and isfinite(value) and value > 0):
                metrics.append({"key": key, "unit": unit, "value": value})
        notes = str(entry.get("notes") or "").strip()[:500]
        if not metrics and not notes:
            continue
        source_name = str(entry.get("source_name") or "")[:120]
        method = str(entry.get("method") or "")[:80]
        signature = (kind, measured, source_name, method, tuple(sorted((m["key"], m["value"]) for m in metrics)), notes)
        if signature in seen:
            continue
        seen.add(signature)
        counts[kind] = counts.get(kind, 0) + 1
        sources.append({"kind": kind, "source_name": source_name, "method": method,
                        "measured_at": measured.isoformat() if measured else None,
                        "reference_only": measured is None or measured < cutoff,
                        "metrics": metrics, "notes": notes})
    return sources


def validate_plan_preferences(value):
    if not isinstance(value, dict):
        raise ValueError("Choose a goal, days per week and minutes per session.")
    goal, days, minutes = (value.get(key) for key in ("goal", "days_per_week", "minutes_per_session"))
    if (not isinstance(goal, str) or goal not in GOALS or type(days) is not int or not 1 <= days <= 7
            or type(minutes) is not int or not 15 <= minutes <= 120):
        raise ValueError("Choose a valid goal, 1–7 days per week and 15–120 minutes per session.")
    plan = {"goal": goal, "days_per_week": days, "minutes_per_session": minutes}
    if "minimum_minutes" in value:
        minimum = value["minimum_minutes"]
        if (goal != "muscle_gain" or days < 3 or type(minimum) is not int
                or not 15 <= minimum < minutes or "target_minutes" in value):
            raise ValueError("Choose a minimum below the session limit instead of a flexible target.")
        plan["minimum_minutes"] = minimum
    if "target_minutes" in value:
        target = value["target_minutes"]
        if goal != "muscle_gain" or type(target) is not int or not 15 <= target < minutes:
            raise ValueError("The preferred duration must be below the session limit.")
        plan["target_minutes"] = target
    return plan


def training_measurements(entries, today):
    """Take the latest dated, confirmed value per metric and keep its provenance."""
    since = (today - timedelta(days=90)).isoformat()
    latest = {}
    for entry in sorted(entries, key=lambda item: str(item.get("measured_at") or ""), reverse=True):
        measured = str(entry.get("measured_at") or "")[:10]
        try:
            if not since <= date.fromisoformat(measured).isoformat() <= today.isoformat():
                continue
        except ValueError:
            continue
        if entry.get("confirmed") is not True:
            continue
        for metric in entry.get("metrics", []):
            key, unit, value = (metric.get(field) for field in ("key", "unit", "value"))
            if (key in METRIC_UNITS and unit == METRIC_UNITS[key] and key not in latest
                    and type(value) in (int, float) and isfinite(value) and value > 0):
                latest[key] = {"key": key, "value": value, "unit": unit, "measured_at": measured,
                               "method": str(entry.get("method") or "")[:80]}
    return list(latest.values())


class SessionTimeError(ValueError):
    """The draft does not fit the requested time."""


class TrainingBalanceError(ValueError):
    """A requested balanced draft has a clear concentration of accessory work."""


def _movement_key(name):
    plain = unicodedata.normalize("NFKD", name).casefold()
    words = " ".join(re.findall(r"[a-z0-9]+", "".join(c for c in plain if not unicodedata.combining(c))))
    if re.search(r"\b(face ?pulls?|jalon(?:es)? (?:a la |al )(?:cara|rostro))\b", words):
        return "face pull"
    if re.search(r"\b(shrugs?|encogimientos? (?:de )?(?:hombros?|trapecios?))\b", words):
        return "shrug"
    if re.search(r"\b(?:calf (?:raises?|press(?:es)?)|(?:elevacion(?:es)?|extension(?:es)?) de "
                 r"(?:gemelos?|pantorrillas?|talon(?:es)?))\b", words):
        return "calf raise"
    return re.sub(r"\b(push|pull|chin|step) ups?\b", r"\1up", words).replace(" ", "").removesuffix("s")


def validate_adjacent_days(routine):
    days = [{_movement_key(row["name"]): row["name"] for row in day["exercises"]}
            for day in routine["days"]]
    conflicts = []
    for i in range(len(days) if len(days) == 7 else len(days) - 1):
        j = (i + 1) % len(days)
        repeated = [name for key, name in days[j].items() if key in days[i]]
        if repeated:
            conflicts.append(f"days {i + 1} and {j + 1}: {', '.join(repeated)}")
    if conflicts:
        raise TrainingBalanceError(
            "Repeated exercises on adjacent " + "; ".join(conflicts) +
            ". Keep each on the more appropriate day. Revise the other day without a renamed variant, "
            "then check all adjacent pairs again.")


_CORE = re.compile(
    r"\b(?:abs|abdominals?|abdominales|abdomen|core|obliques?|oblicuos?|rectus abdominis|"
    r"planks?|planchas?|side bridge|crunch(?:es)?|sit ?ups?|pallof|russian twists?|"
    r"(?:leg|knee) raises?|dead bugs?|bird dogs?|ab (?:wheel|roller)|wood ?chops?|"
    r"elevaci[oó]n de (?:piernas|rodillas)|giros rusos|rueda abdominal)\b", re.I)


def validate_weekly_prescriptions(routine):
    """Inspect actual working sets; rest tweaks and exercise order do not count as variety."""
    days = routine["days"]
    core_days = []
    signatures = {}
    issues = volume_issues(days) if len(days) >= 3 else []
    for index, day in enumerate(days, 1):
        exercises = day["exercises"]
        core = [row for row in exercises if _CORE.search(
            re.sub(r"[-_]", " ", row["name"] + " " + row["muscle_group"]))]
        if core:
            core_days.append(index)
        if len(core) > 1:
            issues.append(f"limit direct abs on day {index} to one movement")
        signature = tuple(sorted((row["sets"], row["reps"], row.get("duration_sec", 0)) for row in exercises))
        signatures.setdefault(signature, []).append(index)
    if (len(core_days) > 2 or any(b == a + 1 for a, b in zip(core_days, core_days[1:]))
            or (len(days) == 7 and 1 in core_days and 7 in core_days)):
        issues.append(f"direct core on days {core_days}; use at most two separated days")
    for signature, matches in signatures.items():
        if len(matches) > 1 and len(signature) >= 3:
            issues.append(f"identical sets and reps on days {matches}; vary the loading by movement and day")
    if issues:
        raise TrainingBalanceError("Weekly prescription: " + "; ".join(issues) + ".")


def validate_training_balance(routine, *, require_coverage=False, shoulder_priority=False):
    """Flag pronounced imbalances using known movements and explicit primary targets."""
    back = biceps = side_delts = rear_delts = 0
    lateral_days = set()
    muscles = set()
    for index, day in enumerate(routine["days"]):
        for exercise in day["exercises"]:
            if not exercise["reps"]:
                continue
            sets = exercise["sets"]
            focus = exercise_focus(exercise)
            muscles.add(focus.muscle)
            name = exercise["name"].lower()
            target = exercise["muscle_group"].lower()
            if focus.pattern in ("vertical pull", "horizontal pull") or target == "lats":
                back += sets
            elif focus.muscle == "biceps":
                biceps += sets
            elif "lateral raise" in name or "elevaciones laterales" in name or target in ("side delts", "lateral delts"):
                side_delts += sets
                lateral_days.add(index)
            elif any(term in name for term in ("rear delt", "face pull", "reverse machine fly")) or target == "rear delts":
                rear_delts += sets

    findings = []
    if require_coverage:
        for label, group in (("upper-body pushing", {"chest", "shoulders"}),
                             ("back pulling", {"back"}),
                             ("lower-body work", {"quadriceps", "hamstrings", "glutes"})):
            if not muscles.intersection(group):
                findings.append(f"missing {label}")
        if shoulder_priority and len(lateral_days) < 2:
            findings.append("include lateral raises on two separate days for the shoulder emphasis")
    if back and biceps >= 12 and biceps > back:
        findings.append(f"{biceps} direct biceps sets versus {back} back pulling sets")
    if side_delts and rear_delts >= 3 * side_delts and rear_delts - side_delts >= 6:
        findings.append(f"{rear_delts} rear-delt sets versus {side_delts} side-delt sets")
    if findings:
        raise TrainingBalanceError("Weekly set distribution needs revision: " + "; ".join(findings) + ".")


def validate_weekly_priorities(routine, priorities, *, repeated=False):
    days = []
    for day in routine["days"]:
        covered = set()
        for row in day["exercises"]:
            if row["reps"]:
                target = exercise_focus(row)
                covered.update((target.muscle, target.region))
        if covered.intersection({"quadriceps", "hamstrings", "glutes"}):
            covered.add("legs")
        days.append(covered)
    required = 2 if repeated else 1
    missing = [area for area in priorities if sum(area in day for day in days) < required]
    if missing:
        raise TrainingBalanceError(f"Include direct work on at least {required} day(s) for each of: {', '.join(missing)}.")


def session_seconds(exercises):
    """Keep in sync with web/src/lib/sessionEstimate.ts. No rest after the last set."""
    if not exercises:
        return 0
    return 300 + 60 * (len(exercises) - 1) + sum(
        ex["sets"] * (ex.get("duration_sec") or max(30, ex["reps"] * 3))
        + (ex["sets"] - 1) * ex["rest_sec"] for ex in exercises)


def session_window(minutes, target_minutes=None):
    target = (target_minutes or minutes) * 60
    return target - min(300, target // 10), minutes * 60


def time_example(minutes):
    """A computed example for the prompt and offline fixtures, never a prescribed volume."""
    minimum, target = session_window(minutes)
    options = []
    for count in range(2, 11):
        for sets in range(2, 5):
            for rest in range(45, 181, 5):
                seconds = session_seconds([{"sets": sets, "reps": 10, "rest_sec": rest}] * count)
                if minimum <= seconds <= target:
                    options.append((abs(seconds - (minimum + target) // 2) + abs(rest - min(150, minutes + 45))
                                    + 25 * abs(sets - 3) + 40 * max(0, count - 8), count, sets, rest, seconds))
    _, count, sets, rest, seconds = min(options)
    return count, sets, rest, seconds


def plan_window(minutes, target_minutes, hypertrophy, days, minimum_minutes=None):
    if minimum_minutes is not None:
        return minimum_minutes * 60, minutes * 60
    if hypertrophy and days >= 3:
        # Leave room for shorter accessory days without accepting token sessions.
        return min(30 * 60, (target_minutes or minutes) * 30), minutes * 60
    return session_window(minutes, target_minutes)


def time_instructions(minutes, *, hypertrophy=False, target_minutes=None, days=1, minimum_minutes=None):
    minimum, target = plan_window(minutes, target_minutes, hypertrophy, days, minimum_minutes)
    instructions = (
        f"Each individual day must total {minimum} to {target} seconds. "
        "Include 300 seconds of warm-up implicitly and 60 seconds between exercises. "
        "Add sets * max(30, 3 * reps) + (sets - 1) * rest_sec for each exercise. "
        "For timed work use reps=0 and duration_sec (seconds per set) instead of max(30, 3 * reps). "
        "Use total reps or seconds across both sides per set. Do not count unlisted work or duplicate the warm-up. "
        "Check each day separately. Use up to 12 distinct movements. "
    )
    if hypertrophy:
        if minimum_minutes is not None:
            instructions += (
                f"Enforce {minimum_minutes}-{minutes} minutes inclusive on EVERY day, including pull and leg days. "
                "This is a hard range, never a weekly average. Check the arithmetic before answering. "
                "Balance useful work within the set budgets. No filler, inflated reps, long holds or artificial pauses. "
                "Use 150-240s for demanding multi-joint lifts and 60-120s for isolations as appropriate. ")
            if (minimum_minutes, minutes) == (60, 80):
                instructions += (
                    "Example time budget in seconds for six lifts: 600 warm-up and transitions plus "
                    "4x8 at 225s (795), 4x9 at 210s (750), 3x10 at 180s (450), 3x14 per arm at 120s (492), "
                    "3x12 per arm at 105s (426), 2x15 at 90s (180) = 3693s. "
                    "For a two-compound day, 4x7 at 225s, 4x10 at 210s, 4x14 at 120s, 3x12 at 120s, "
                    "3x12 per arm at 105s and 2x15 at 90s = 3627s including setup. "
                    "These are feasibility examples only. Vary loading by exercise and day. ")
        if target_minutes:
            instructions += (f"Aim close to {target_minutes * 60}s per day. {target}s is only a hard ceiling. "
                             "Go over the preferred duration only for useful strength work or recovery. ")
        if days >= 3:
            if minimum_minutes is None:
                instructions += "The upper time bound is availability. A shorter day is valid. Respect volume limits first. "
                if not target_minutes:
                    instructions += "Aim towards the available duration only if useful work and recovery justify it. "
            instructions += (
                "Never pad rest or extra sets to reach a duration. "
                "For unilateral lifts use total reps across both sides in reps. In notes give both the target "
                "and progression range PER SIDE, e.g. 24 total means 12 per side in a range of 10-15 per side. "
                "Do not double the reps for bilateral lifts. ")
        return instructions + (
            "Budget time by exercise role. One main lift at 4x8 with 180s rest costs 660s, "
            "a secondary lift at 3x10 with 150s costs 390s, an isolation at 3x15 with 90s costs 315s. "
            "Reserve timed work for brief loaded carries or isometric strength holds of at most 90s per set. "
            "Do not include calculated totals in the description. The app computes them."
        )
    count, sets, rest, seconds = time_example(minutes)
    return instructions + (
        f"Example that fits: {count} distinct exercises, each {sets} sets of 10 with {rest}s rest = {seconds}s. "
        "Adapt this to the goal and restrictions, including conditioning or mobility if useful."
    )


_CONDITIONING = re.compile(
    r"\b(?:cardio|conditioning|aerobics?|bicycling|cycling|bike|bicycle(?! crunch)|bicicleta|ciclismo|"
    r"treadmill|caminadora|elliptical|el[ií]ptica|stairmaster|stair climber|rowing[ ,]+(?:stationary|machine)|"
    r"jump rope|rope jumping|jumping jacks|jogging|running|mountain climbers?|warm[ -]?up|cool[ -]?down)\b",
    re.I,
)


def validate_hypertrophy_day(exercises, day):
    """Check movement names as well as labels. Timed holds cannot mask uniform lifting."""
    reps = Counter()
    for row in exercises:
        if row["name"].casefold() in {"plank", "side plank", "plancha", "plancha lateral"} and row["reps"]:
            raise TrainingBalanceError(f"Day {day}: prescribe static planks in seconds with reps=0.")
        if (_CONDITIONING.search(row["name"]) or _CONDITIONING.search(row["muscle_group"])
                or row.get("duration_sec", 0) > 90):
            raise TrainingBalanceError(
                f"Day {day}: replace {row['name']} with purposeful resistance work. "
                "No cardio or long timed blocks anywhere in the week.")
        if row["reps"]:
            reps[row["reps"]] += 1
    total = sum(reps.values())
    if not total or (total >= 4 and max(reps.values()) * 4 > total * 3):
        raise TrainingBalanceError(
            f"Day {day}: vary rep targets by movement across all days. "
            "Use lower reps for demanding lifts and higher reps for isolation work.")


def _fit_rests(exercises, minimum, target, *, hypertrophy=False):
    """Correct small timing errors without adding work or changing reps, sets or holds."""
    seconds = session_seconds(exercises)
    if minimum <= seconds <= target:
        return
    adjusted = [row.copy() for row in exercises]
    direction = 1 if seconds < minimum else -1
    # At most 45 seconds per rest in five-second increments. Leave short
    # circuits, timed work, and intentionally long rest prescriptions alone.
    for _ in range(9):
        for row in adjusted:
            rest = row["rest_sec"]
            if not row["reps"] or row["sets"] < 2 or not 60 <= rest <= (240 if hypertrophy else 180):
                continue
            floor = 120 if exercise_focus(row).pattern in (
                "knee-dominant compound", "hip hinge", "horizontal press", "incline press",
                "vertical press", "horizontal pull", "vertical pull") else 60
            ceiling = (240 if floor == 120 else 120) if hypertrophy else 180
            if (direction < 0 and rest - 5 < floor) or (direction > 0 and rest + 5 > ceiling):
                continue
            row["rest_sec"] += 5 * direction
            seconds += 5 * direction * (row["sets"] - 1)
            if minimum <= seconds <= target:
                exercises[:] = adjusted
                return


def validate_generated_plan(value, preferences, *, fit_rests=False):
    if not isinstance(value, dict) or not isinstance(value.get("days"), list) or len(value["days"]) != preferences["days_per_week"]:
        raise ValueError("Unexpected training days.")

    def label(text, maximum=None, required=False):
        text = text.strip()[:maximum] if isinstance(text, str) else ""
        if required and not text:
            raise ValueError("A required name is missing.")
        return text

    days = []
    times = []
    hypertrophy = preferences["goal"] == "muscle_gain"
    minimum_minutes = preferences.get("minimum_minutes")
    minimum, target = plan_window(preferences["minutes_per_session"], preferences.get("target_minutes"),
                                  hypertrophy, preferences["days_per_week"], minimum_minutes)
    for day in value["days"]:
        if not isinstance(day, dict) or not isinstance(day.get("exercises"), list) or not 1 <= len(day["exercises"]) <= 12:
            raise ValueError("Unexpected training exercises.")
        exercises = []
        for row in day["exercises"]:
            if not isinstance(row, dict):
                raise ValueError("Invalid exercise.")
            sets, reps, rest = (row.get(key) for key in ("sets", "reps", "rest_sec"))
            timed = row.get("duration_sec")
            if timed is not None:
                if type(timed) is not int or not 1 <= timed <= 7200 or (reps is not None and (type(reps) is not int or reps != 0)):
                    raise ValueError("Invalid timed prescription.")
                reps = 0
            elif type(reps) is not int or not 1 <= reps <= 100:
                raise ValueError("Invalid repetitions.")
            if (type(sets) is not int or not 1 <= sets <= 10
                    or type(rest) is not int or not 0 <= rest <= 300):
                raise ValueError("Invalid training targets.")
            if minimum_minutes is not None and rest > 240:
                raise TrainingBalanceError("Keep rests within four minutes even on heavy compounds. Do not pad time.")
            weight = row.get("weight_kg")
            exercise = {"name": label(row.get("name"), 120, True), "sets": sets, "reps": reps, "rest_sec": rest,
                        "weight_kg": 0 if type(weight) in (int, float) and weight == 0 else None,
                        "muscle_group": label(row.get("muscle_group"), 80), "notes": label(row.get("notes")),
                        "load_basis": row.get("load_basis")}
            if timed is not None:
                exercise["duration_sec"] = timed
            exercises.append(generated_convention(set_exercise_focus(exercise)))
        if preferences["goal"] == "muscle_gain":
            validate_hypertrophy_day(exercises, len(days) + 1)
        # Only an explicit floor allows a small upward correction within the normal rest limits.
        if fit_rests and (minimum_minutes is not None or not hypertrophy
                          or preferences["days_per_week"] < 3 or session_seconds(exercises) >= minimum):
            _fit_rests(exercises, minimum, target, hypertrophy=hypertrophy)
        times.append(session_seconds(exercises))
        days.append({"name": label(day.get("name"), 80, True), "exercises": exercises})
    if any(not minimum <= seconds <= target for seconds in times):
        raise SessionTimeError(f"Calculated seconds by day: {times}. Required range: {minimum}–{target} seconds each.")
    return {"name": label(value.get("name"), 80, True), "description": label(value.get("description")),
            "days": days, "exercises": days[0]["exercises"]}
