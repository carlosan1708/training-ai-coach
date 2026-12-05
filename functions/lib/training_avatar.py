"""Compute minimal, comparable signals for a cosmetic avatar suggestion."""

from datetime import date, timedelta
from statistics import median
from uuid import uuid4

from lib.measurements import comparable_group
from lib.weekly_reporting import _number

BANDS = ("20-34", "35-54", "55-69", "70-mas")
IDS = {f"{style}-{band}" for style in ("hombre", "mujer") for band in BANDS}
MUSCLE = (("muscle_mass_kg", "kg"), ("skeletal_muscle_kg", "kg"),
          ("muscle_mass_pct", "%"), ("skeletal_muscle_pct", "%"))
FAT = (("body_fat_pct", "%"), ("body_fat_kg", "kg"))
UNSPECIFIED = {"", "unknown", "none", "report", "legacy report"}
POINTS_PER_EXERCISE = 5
POINTS_PER_LEVEL = 100
MAX_LEVEL = 10


def _day(value):
    try:
        return date.fromisoformat(value) if isinstance(value, str) and len(value) == 10 else None
    except ValueError:
        return None


def composition_directions(entries, start, end):
    """Compare two paired measurement dates in a single compatible series."""
    start, end = _day(start), _day(end)
    if not start or not end or start > end:
        return None
    groups = {}
    for entry in entries:
        day = _day(entry.get("measured_at"))
        source = comparable_group(entry)
        if (not day or not end - timedelta(days=89) <= day <= end
                or any(part in UNSPECIFIED for part in source)):
            continue
        metrics = {}
        for metric in entry.get("metrics", []):
            key = (metric.get("key"), metric.get("unit"))
            value = _number(metric.get("value"))
            if key in MUSCLE + FAT and value is not None and value > 0 and (key[1] != "%" or value <= 100):
                metrics.setdefault(key, []).append(value)
        for muscle in MUSCLE:
            for fat in FAT:
                if muscle in metrics and fat in metrics:
                    days = groups.setdefault((source, muscle, fat), {})
                    days.setdefault(day, []).append((median(metrics[muscle]), median(metrics[fat])))
    if not groups:
        return None
    # The latest paired reading starts its own baseline if its source changed.
    latest = max(max(days) for days in groups.values())
    candidates = [(key, days) for key, days in groups.items() if latest in days and len(days) >= 2]
    if latest < start or not candidates:
        return None
    (_, muscle, fat), days = min(candidates, key=lambda item: (
        MUSCLE.index(item[0][1]), FAT.index(item[0][2]), item[0][0]))
    previous = max(day for day in days if day < latest)

    def direction(index):
        delta = median(pair[index] for pair in days[latest]) - median(pair[index] for pair in days[previous])
        return "up" if delta > 0 else "down" if delta < 0 else "flat"

    return {"muscle": direction(0), "muscle_unit": muscle[1],
            "fat": direction(1), "fat_unit": fat[1], "latest": latest.isoformat()}


def valid_avatar(value):
    return (isinstance(value, dict) and isinstance(value.get("avatar_id"), str)
            and value["avatar_id"] in IDS and type(value.get("level")) is int
            and 1 <= value["level"] <= MAX_LEVEL)


def avatar_base(preference):
    preference = preference if isinstance(preference, dict) else {}
    selected = preference.get("avatar_id")
    cutoff = preference.get("accepted_through")
    revision = preference.get("revision")
    return [
        selected if isinstance(selected, str) and selected in IDS else None,
        preference["level"] if valid_avatar(preference) else None,
        cutoff if isinstance(cutoff, str) else None,
        revision if isinstance(revision, str) else None,
    ]


def _age_band(profile):
    age = _number(profile.get("age"))
    if age is not None and 20 <= age <= 120 and age == int(age):
        return BANDS[sum(age >= cutoff for cutoff in (35, 55, 70))]
    return None


def allowed_avatar_ids(profile, fallback):
    band = _age_band(profile)
    if band and avatar_base(profile.get("training_avatar"))[0] is None:
        return [f"hombre-{band}", f"mujer-{band}"]
    return [fallback["avatar_id"]]


def avatar_points_level(snapshots):
    """Mirror dashboard points for dated history and active drafts."""
    points = 0
    for snapshot in snapshots:
        session = snapshot.to_dict() or {}
        if "date" not in session and session.get("status") != "active":
            continue
        for exercise in session.get("exercises") or []:
            sets = exercise.get("sets")
            if ((exercise.get("exercise_substitution") or {}).get("role") != "retained"
                    and sets and all(entry.get("done") for entry in sets)):
                points += POINTS_PER_EXERCISE
                if points >= (MAX_LEVEL - 1) * POINTS_PER_LEVEL:
                    return MAX_LEVEL
    return points // POINTS_PER_LEVEL + 1


def avatar_options(profile, signals, points_level=1):
    preference = profile.get("training_avatar")
    selected = avatar_base(preference)[0]
    avatar_id = selected or f"hombre-{_age_band(profile) or BANDS[0]}"
    accepted = valid_avatar(preference)
    level = preference["level"] if accepted else (
        points_level if type(points_level) is int and 1 <= points_level <= MAX_LEVEL else 1)
    fallback = {"avatar_id": avatar_id, "level": level}
    previous_end = _day(preference.get("accepted_through")) if accepted else None
    if not signals or (previous_end and _day(signals["latest"]) <= previous_end):
        return fallback, [level], None

    # Young sheets primarily change muscle. Older sheets also depict fat change.
    young = avatar_id.endswith("20-34")
    muscle, fat = signals["muscle"], signals["fat"]
    step = {"up": 1, "flat": 0, "down": -1}[muscle]
    if not young and muscle == "flat":
        step = {"up": -1, "flat": 0, "down": 1}[fat]
    if not young and ((step > 0 and fat == "up") or (step < 0 and fat == "down")):
        step = 0
    levels = sorted({level, max(1, min(MAX_LEVEL, level + step))})
    return fallback, levels, {key: value for key, value in signals.items() if key != "latest"}


def avatar_suggestion(output, fallback, levels, allowed_ids=None):
    if (valid_avatar(output) and set(output) == {"avatar_id", "level"}
            and output["avatar_id"] in (allowed_ids or [fallback["avatar_id"]]) and output["level"] in levels):
        return output
    return fallback


def accepted_avatar(report, preference, level):
    """Accept only an exact match to the current preference and effective level."""
    base = avatar_base(preference)
    selected, _, cutoff, _ = base
    suggestion = report.get("avatar_suggestion")
    week_end = _day(report.get("week_end"))
    accepted_through = _day(cutoff)
    report_base = report.get("avatar_base")
    if (not valid_avatar(suggestion) or set(suggestion) != {"avatar_id", "level"}
            or not week_end or (accepted_through and accepted_through > week_end)
            or not isinstance(report_base, list) or len(report_base) != len(base)
            or any(type(expected) is not type(actual) or expected != actual
                   for expected, actual in zip(report_base, base))
            or (selected and selected != suggestion["avatar_id"])
            or type(report.get("avatar_base_level")) is not int or report["avatar_base_level"] != level):
        return None
    return {**suggestion, "accepted_through": week_end.isoformat(),
            "revision": str(uuid4()), "applied_report_id": report["id"]}
