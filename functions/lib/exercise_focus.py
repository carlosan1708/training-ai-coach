"""Use recognizable movement names to preserve the focus of training prescriptions."""

import re
import unicodedata
from typing import NamedTuple


class ExerciseFocus(NamedTuple):
    muscle: str
    pattern: str = ""
    region: str = ""


def _words(value):
    if not isinstance(value, str):
        return ""
    text = unicodedata.normalize("NFKD", value).casefold()
    return " ".join(re.findall(r"[a-z0-9]+", "".join(char for char in text if not unicodedata.combining(char))))


_MOVEMENTS = (
    (r"\b(overhead|shoulder|military|arnold|vertical|hombros?|militar)\b.*\bpress\b|"
     r"\bpress\b.*\b(overhead|shoulder|military|arnold|vertical|hombros?|militar)\b",
     ExerciseFocus("shoulders", "vertical press")),
    (r"\b(?:incline[sd]?|inclinad[oa]s?|low to high)\b.*\b(?:fly|flye|flies|flyes|crossover|aperturas)\b|"
     r"\b(?:fly|flye|flies|flyes|crossover|aperturas)\b.*\b(?:incline[sd]?|inclinad[oa]s?|low to high)\b",
     ExerciseFocus("chest", "fly", "upper chest")),
    (r"\b(?:incline[sd]?|inclinad[oa]s?|low to high)\b.*\bpress\b|"
     r"\bpress\b.*\b(?:incline[sd]?|inclinad[oa]s?|low to high)\b",
     ExerciseFocus("chest", "incline press", "upper chest")),
    (r"\b(?:decline[sd]?|declinad[oa]s?)\b.*\bpress\b|\bpress\b.*\b(?:decline[sd]?|declinad[oa]s?)\b",
     ExerciseFocus("chest", "decline press", "lower chest")),
    (r"\b(?:bench press|chest press|floor press|push ?ups?|flexiones|lagartijas|press (?:de |en )?(?:banca|pecho))\b",
     ExerciseFocus("chest", "horizontal press")),
    (r"\b(?:pec deck|chest fly|cable fly|dumbbell fly|aperturas)\b", ExerciseFocus("chest", "fly")),
    (r"\b(?:lat pull ?down|pull ?ups?|chin ?ups?|dominadas|jalon al pecho)\b", ExerciseFocus("back", "vertical pull")),
    (r"\b(?:rows?|remos?)\b", ExerciseFocus("back", "horizontal pull")),
    (r"\b(?:squats?|sentadillas?|lunges?|zancadas?|leg press|prensa de piernas?|step ups?)\b",
     ExerciseFocus("quadriceps", "knee-dominant compound")),
    (r"\b(?:leg curls?|curl femoral|curl de piernas?)\b", ExerciseFocus("hamstrings", "knee flexion")),
    (r"\b(?:romanian deadlift|stiff leg deadlift|peso muerto rumano)\b", ExerciseFocus("hamstrings", "hip hinge")),
    (r"\b(?:hip thrust|glute bridge|puente de gluteos)\b", ExerciseFocus("glutes", "hip extension")),
    (r"\b(?:lateral raise|front raise|elevaciones laterales)\b", ExerciseFocus("shoulders", "shoulder raise")),
    (r"\b(?:triceps extension|pushdown|skull crusher|extension de triceps)\b", ExerciseFocus("triceps", "elbow extension")),
    (r"\b(?:biceps?|hammer curl|concentration curl|preacher curl|dumbbell curl|barbell curl|curl de biceps?)\b",
     ExerciseFocus("biceps", "elbow flexion")),
)

_AREA_NAMES = {
    "upper chest": "upper chest", "pecho superior": "upper chest", "pectoral superior": "upper chest",
    "lower chest": "lower chest", "pecho inferior": "lower chest", "pectoral inferior": "lower chest",
    "chest": "chest", "pecho": "chest", "pectoral": "chest",
    "shoulders": "shoulders", "shoulder": "shoulders", "hombros": "shoulders",
    "back": "back", "espalda": "back", "dorsales": "back", "lats": "back", "upper back": "back", "middle back": "back",
    "quadriceps": "quadriceps", "cuadriceps": "quadriceps",
    "hamstrings": "hamstrings", "isquiotibiales": "hamstrings",
    "glutes": "glutes", "gluteos": "glutes", "biceps": "biceps", "triceps": "triceps",
}


def exercise_focus(exercise):
    name = _words(exercise.get("name"))
    for pattern, focus in _MOVEMENTS:
        if re.search(pattern, name):
            return focus
    area = _AREA_NAMES.get(_words(exercise.get("muscle_group")), "")
    if area in ("upper chest", "lower chest"):
        return ExerciseFocus("chest", region=area)
    return ExerciseFocus(area)


def matches_focus(original, alternative, *, described):
    if not alternative.muscle:
        return described or not original.region
    if original.muscle and alternative.muscle != original.muscle:
        return False
    return (
        not original.region or original.region == alternative.region
        or (described and not alternative.region)
    )


def focus_rank(original, alternative):
    return (
        bool(original.region and alternative.region == original.region),
        bool(original.pattern and alternative.pattern == original.pattern),
        bool(original.muscle and alternative.muscle == original.muscle),
    )


def requested_area(focus):
    """Only enforce unambiguous, standalone area requests; free text stays in the prompt."""
    return _AREA_NAMES.get(_words(focus), "")


def validate_requested_area(area, exercises):
    if area and not any(area in (focus.muscle, focus.region) for focus in map(exercise_focus, exercises)):
        raise ValueError("The training plan is missing the requested muscle focus.")


def set_exercise_focus(exercise):
    focus = exercise_focus(exercise)
    if focus.region:
        return {**exercise, "muscle_group": focus.region}
    if focus.muscle and requested_area(exercise.get("muscle_group")) != focus.muscle:
        return {**exercise, "muscle_group": focus.muscle}
    return exercise


ROUTINE_FOCUS_RULES = (
    "Choose each exercise for its primary muscle, movement pattern and relevant angle or emphasis. "
    "When a focus specifies a muscle or region, give that target meaningful work early on the relevant day(s). "
    "For upper chest, include an upper-chest movement such as an incline chest press, followed by complementary work. "
    "An overhead shoulder press does not fulfill an upper-chest focus. "
    "With no explicit focus, select movements that support the user's goal and cover complementary patterns. "
    "For weekly plans, distribute overlapping work across days instead of repeating the same emphasis every day. "
    "In muscle_group, record the primary target and keep a specific region when relevant, for example upper chest. "
)
