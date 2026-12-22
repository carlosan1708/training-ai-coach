"""Inputs and bounded output for a reviewable, measurement-aware training plan."""

import json
import re
from datetime import date, timedelta
from math import isfinite
from pathlib import Path

from lib.exercise_focus import exercise_focus, requested_area, set_exercise_focus
from lib.load_basis import generated_convention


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
    "Count timed cardio separately from hypertrophy sets. Do not add redundant isolation work to fill the session time. "
    "Use adequate rest for compounds and place lighter work or recovery between demanding exposures to the same muscles.\n"
)

WEEKLY_EMPHASIS_RULES = (
    "Focus means priorities within a balanced whole-body week, never an exclusive list of muscles. "
    "Give EACH priority direct work early on relevant days, with recovery between hard exposures. "
    "Keep complementary pushing, pulling, lower body and core work across the week. Respect restrictions first. "
    "Do not turn every day into a focus day. On a six-day muscle-gain plan consider two distinct push/pull/legs "
    "rotations. When shoulders are a priority include lateral raises where suitable. If chest and shoulders are "
    "both priorities, distribute chest and lateral-delt work across both rotations, with rows, vertical pulls, "
    "quads and posterior-chain work elsewhere. "
    "Adapt to the available equipment. Explain how you distributed priorities in the description.\n"
)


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
    return {"goal": goal, "days_per_week": days, "minutes_per_session": minutes}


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


def validate_training_balance(routine, *, require_coverage=False, shoulder_priority=False):
    """Flag pronounced imbalances using known movements and explicit primary targets."""
    back = biceps = side_delts = rear_delts = 0
    muscles = set()
    for day in routine["days"]:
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
            elif any(term in name for term in ("rear delt", "face pull", "reverse machine fly")) or target == "rear delts":
                rear_delts += sets

    findings = []
    if require_coverage:
        for label, group in (("upper-body pushing", {"chest", "shoulders"}),
                             ("back pulling", {"back"}),
                             ("lower-body work", {"quadriceps", "hamstrings", "glutes"})):
            if not muscles.intersection(group):
                findings.append(f"missing {label}")
        if shoulder_priority and not side_delts:
            findings.append("include lateral raises for the shoulder emphasis")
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


def session_window(minutes):
    target = minutes * 60
    return target - min(300, target // 10), target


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


def time_instructions(minutes):
    minimum, target = session_window(minutes)
    count, sets, rest, seconds = time_example(minutes)
    return (
        f"Each individual day must total {minimum} to {target} seconds. "
        "Include 300 seconds of warm-up implicitly and 60 seconds between exercises. "
        "Add sets * max(30, 3 * reps) + (sets - 1) * rest_sec for each exercise. "
        "For holds and cardio use reps=0 and duration_sec (seconds per set) instead of max(30, 3 * reps). "
        "Use total reps or seconds across both sides per set. Do not count unlisted work or duplicate the warm-up. "
        f"Example that fits: {count} distinct exercises, each {sets} sets of 10 with {rest}s rest = {seconds}s. "
        "Adapt this to the goal and restrictions. Use up to 12 distinct movements, including appropriate timed "
        "conditioning or mobility if useful. Never pad with excessive sets or rests. Check each day separately."
    )


def _fit_rests(exercises, minimum, target):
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
            if not row["reps"] or row["sets"] < 2 or not 60 <= rest <= 180:
                continue
            floor = 120 if exercise_focus(row).pattern in (
                "knee-dominant compound", "hip hinge", "horizontal press", "incline press",
                "vertical press", "horizontal pull", "vertical pull") else 60
            if (direction < 0 and rest - 5 < floor) or (direction > 0 and rest + 5 > 180):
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
    minimum, target = session_window(preferences["minutes_per_session"])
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
            weight = row.get("weight_kg")
            exercise = {"name": label(row.get("name"), 120, True), "sets": sets, "reps": reps, "rest_sec": rest,
                        "weight_kg": 0 if type(weight) in (int, float) and weight == 0 else None,
                        "muscle_group": label(row.get("muscle_group"), 80), "notes": label(row.get("notes")),
                        "load_basis": row.get("load_basis")}
            if timed is not None:
                exercise["duration_sec"] = timed
            exercises.append(generated_convention(set_exercise_focus(exercise)))
        if fit_rests:
            _fit_rests(exercises, minimum, target)
        times.append(session_seconds(exercises))
        days.append({"name": label(day.get("name"), 80, True), "exercises": exercises})
    if any(not minimum <= seconds <= target for seconds in times):
        raise SessionTimeError(f"Calculated seconds by day: {times}. Required range: {minimum}–{target} seconds each.")
    return {"name": label(value.get("name"), 80, True), "description": label(value.get("description")),
            "days": days, "exercises": days[0]["exercises"]}
