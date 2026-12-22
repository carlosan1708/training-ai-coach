"""Bodybuilding defaults for new plans. No network or changes to saved routines.

ACSM 2026 (PMID 41843416), Pelland et al. (41343037) and Remmert et al.
(43155272) inform the emphasis on weekly volume and diminishing returns.
The splits and conservative upper bounds below are product defaults, not
universal physiological thresholds. Count each working set once, by primary
target. Secondary work is accounted for in the programming instructions.
"""

import re
from collections import Counter

from lib.exercise_focus import exercise_focus


_SPLITS = {
    3: "Three nonconsecutive full-body days A/B/C. Rotate the opening lift. Include a push, a pull "
       "and legs each day. Alternate row and vertical-pull emphasis and knee and hip dominance.",
    5: "Upper, lower, rest, push, pull, legs, rest. Rotate which priority opens each session.",
    6: "Push A, pull A, legs A, push B, pull B, legs B, rest. Vary angles and loads between rotations. "
       "Use one row and one vertical pull per pull day. Keep the second block recoverable.",
}

_LIMITS = {"back": 16, "chest": 16, "quadriceps": 16, "hamstrings": 16, "glutes": 16,
           "side delts": 12, "biceps": 12, "triceps": 12}


def set_budget(days):
    daily = 22 if days <= 5 else 20
    return daily, min(120, daily * days)


def bodybuilding_guidance(days, priorities=()):
    daily, weekly = set_budget(days)
    split = _SPLITS.get(days, "Distribute major muscle groups and recovery across the available days.")
    emphasis = ""
    if "shoulders" in priorities:
        emphasis = "Distribute lateral raises over two separate days if appropriate. "
        if days in _SPLITS and any(area.endswith("chest") for area in priorities):
            dose = "10-12 chest and 6-8 lateral raise" if days == 3 else "12-16 chest and 8-10 lateral raise"
            emphasis += f"For this emphasis consider {dose} sets per week if appropriate. "
    return (
        f"Bodybuilding for muscle growth. Suggested split for {days} training days: {split} "
        "Change that split and starting doses to suit the user's notes, training experience, equipment, "
        "restrictions, schedule and recovery. Give rest-day placement in the description. "
        "Use 2-4 quality sets per movement. Start below the limits. "
        f"At most {daily} sets per day, {weekly} in the week, 10 direct sets per target per day "
        "and only 8 for back pulls. Weekly direct set limits: "
        + ", ".join(f"{name} {limit}" for name, limit in _LIMITS.items()) + ". "
        "Use ONE horizontal row variation at most per day, including unilateral and supported rows. "
        "Count all rows, pull-ups, pulldowns and straight-arm pulldowns in the same back budget. "
        "Count all chest press angles and chest flies towards chest, all squat, lunge, leg press and leg extension "
        "sets towards quads. Count each unilateral set once. Avoid redundant front raises after pressing. "
        f"{emphasis}Use less when time or recovery is limited. Keep direct arm work modest given pressing and pulling. "
        "Keep useful lifts stable across weeks. Give a rep range in notes, a concrete rep target in JSON, "
        "and small load increases after reaching the range top on all sets with good technique and target RIR. "
        "If performance or recovery declines, reduce sets before adding load. No mandatory failure. "
        "Never add work or raise reps to fill spare minutes.\n"
    )


def _target(row):
    name = re.sub(r"[-_]", " ", row["name"].casefold())
    # Resolve overlapping names before generic 'row' and 'press' matches.
    if re.search(r"\b(upright row|remo al ment[oó]n|rear delt|face pull|calf press)", name):
        return "", False
    if re.search(r"\b(lateral raises?|elevaci[oó]n lateral|elevaciones laterales)\b", name):
        return "side delts", False
    if re.search(r"\b(leg (?:extensions?|press)|(?:extensi[oó]n|extensiones) de (?:piernas|cu[aá]driceps))\b", name):
        return "quadriceps", False
    if re.search(r"\b(?:pull ?downs?|jal[oó]n(?:es)?)\b", name) and "tricep" not in name:
        return "back", False
    if re.search(r"\b(?:pec deck|cable crossover|chest fl(?:y|ye|ies|yes))\b", name):
        return "chest", False
    focus = exercise_focus(row)
    return focus.muscle, focus.pattern == "horizontal pull"


def volume_issues(days):
    daily_cap, weekly_cap = set_budget(len(days))
    issues = []
    weekly = Counter()
    total = 0
    for index, day in enumerate(days, 1):
        counts = Counter()
        rows = []
        sets = 0
        for exercise in day["exercises"]:
            amount = exercise["sets"]
            sets += amount
            if amount > 4:
                issues.append(f"day {index}: reduce {exercise['name']} to at most 4 sets")
            muscle, is_row = _target(exercise)
            if muscle in _LIMITS:
                counts[muscle] += amount
            if is_row:
                rows.append(exercise["name"])
        if len(rows) > 1:
            issues.append(f"day {index}: keep only one horizontal row from {', '.join(rows)}")
        if sets > daily_cap:
            issues.append(f"day {index}: {sets} sets, maximum {daily_cap}")
        for muscle, amount in counts.items():
            cap = 8 if muscle == "back" else 10
            if amount > cap:
                issues.append(f"day {index}: {amount} {muscle} sets, maximum {cap}")
        weekly.update(counts)
        total += sets
    if total > weekly_cap:
        issues.append(f"{total} weekly sets, maximum {weekly_cap}")
    for muscle, amount in weekly.items():
        if amount > _LIMITS[muscle]:
            issues.append(f"{amount} weekly {muscle} sets, maximum {_LIMITS[muscle]}")
    return issues
