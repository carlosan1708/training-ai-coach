"""Inputs and bounded output for a reviewable, measurement-aware training plan."""

from datetime import date, timedelta
from math import isfinite

from lib.exercise_focus import set_exercise_focus
from lib.load_basis import generated_convention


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


def validate_generated_plan(value, preferences):
    if not isinstance(value, dict) or not isinstance(value.get("days"), list) or len(value["days"]) != preferences["days_per_week"]:
        raise ValueError("Unexpected training days.")

    def label(text, maximum, required=False):
        text = text.strip()[:maximum] if isinstance(text, str) else ""
        if required and not text:
            raise ValueError("A required name is missing.")
        return text

    days = []
    for day in value["days"]:
        if not isinstance(day, dict) or not isinstance(day.get("exercises"), list) or not 1 <= len(day["exercises"]) <= 10:
            raise ValueError("Unexpected training exercises.")
        exercises = []
        for row in day["exercises"]:
            if not isinstance(row, dict):
                raise ValueError("Invalid exercise.")
            sets, reps, rest = (row.get(key) for key in ("sets", "reps", "rest_sec"))
            if (type(sets) is not int or not 1 <= sets <= 10 or type(reps) is not int or not 1 <= reps <= 100
                    or type(rest) is not int or not 0 <= rest <= 300):
                raise ValueError("Invalid training targets.")
            weight = row.get("weight_kg")
            exercise = {"name": label(row.get("name"), 120, True), "sets": sets, "reps": reps, "rest_sec": rest,
                        "weight_kg": 0 if type(weight) in (int, float) and weight == 0 else None,
                        "muscle_group": label(row.get("muscle_group"), 80), "notes": label(row.get("notes"), 500),
                        "load_basis": row.get("load_basis")}
            exercises.append(generated_convention(set_exercise_focus(exercise)))
        # Allow five minutes of warm-up and account for work, rests, and transitions.
        duration = 300 + 30 * (len(exercises) - 1) + sum(
            ex["sets"] * max(30, ex["reps"] * 3) + (ex["sets"] - 1) * ex["rest_sec"] for ex in exercises)
        if duration > preferences["minutes_per_session"] * 60:
            raise ValueError("Training prescription exceeds the session time.")
        days.append({"name": label(day.get("name"), 80, True), "exercises": exercises})
    return {"name": label(value.get("name"), 80, True), "description": label(value.get("description"), 600),
            "days": days, "exercises": days[0]["exercises"]}
