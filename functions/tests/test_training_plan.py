import inspect
import json
import unittest
from datetime import date
from types import SimpleNamespace
from unittest.mock import Mock, patch

import main
import measurement_api
from firebase_functions import https_fn
from lib.training_plan import SessionTimeError, session_seconds, time_example, training_measurements, training_measurement_sources, validate_generated_plan, validate_plan_preferences
from lib.openai_client import _mock_response
from lib.training_plan import (TrainingBalanceError, time_instructions, validate_adjacent_days,
                               validate_weekly_prescriptions, weekly_priorities)


PREFERENCES = {"goal": "endurance", "days_per_week": 2, "minutes_per_session": 20}
EXERCISE = {"name": "Bodyweight Squat", "sets": 3, "reps": 10, "rest_sec": 75, "weight_kg": 99}
DAY = {"name": "Piernas", "exercises": [EXERCISE, {**EXERCISE, "name": "Glute Bridge"}, {**EXERCISE, "name": "Step Up"}]}
OTHER_DAY = {"name": "Cuerpo completo", "exercises": [
    {**EXERCISE, "name": name} for name in ("Pushups", "Seated Cable Rows", "Cable Crunch")]}
GENERATED = {"name": "Base funcional", "description": "Propuesta inicial", "days": [DAY, OTHER_DAY]}


def reading(measured, value, *, confirmed=True, method="manual", key="waist_cm", unit="cm"):
    return {"measured_at": measured, "method": method, "confirmed": confirmed,
            "metrics": [{"key": key, "value": value, "unit": unit}]}


class TrainingPlanTests(unittest.TestCase):
    def test_bodybuilding_splits_without_notes_or_external_search(self):
        db = Mock()
        db.document.return_value.get.return_value = SimpleNamespace(
            exists=True, to_dict=lambda: {"equipment": "gym", "response_language": "es"})
        for count, split in [(3, "full-body days"), (5, "Upper, lower, rest"), (6, "Push A, pull A")]:
            prefs = {"goal": "muscle_gain", "days_per_week": count, "minutes_per_session": 90}
            req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data={
                "plan": prefs, "focus": "Pectoral, hombros", "notes": ""})

            def generate(_, messages):
                prompt = messages[0].content
                self.assertIn('["Pectoral, hombros", ""]', prompt)
                self.assertIn("TWO nonconsecutive days", prompt)
                self.assertIn(split, prompt)
                self.assertIn("10-12 chest" if count == 3 else "12-16 chest", prompt)
                self.assertIn("ONE horizontal row", prompt)
                self.assertNotIn("Europe PMC", prompt)
                return SimpleNamespace(content=_mock_response([{"content": prompt}]))

            with self.subTest(days=count), patch.object(main.fs, "client", return_value=db), \
                 patch.object(main, "require_approved", return_value="synthetic"), patch.object(main, "set_ai_user"), \
                 patch.object(main, "make_llm"), patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
                 patch("socket.getaddrinfo", side_effect=AssertionError("Unexpected external lookup")), \
                 patch.object(main, "_invoke_llm", side_effect=generate) as invoke:
                plan = inspect.unwrap(main.generate_routine)(req)["routine"]
                invoke.assert_called_once()
                self.assertEqual(len(plan["days"]), count)
                self.assertNotIn("research", plan)
                validate_weekly_prescriptions(plan)
                for day in plan["days"]:
                    self.assertLessEqual(sum(ex["sets"] for ex in day["exercises"]), 20)
                    self.assertLess(session_seconds(day["exercises"]), 60 * 60)

    def test_current_bodybuilding_request_uses_personal_context_without_inheriting_an_old_focus(self):
        db = Mock()
        profile = {"equipment": "gym", "training_goal": "general", "training_days_per_week": 6,
                   "session_length_min": 80, "goal_weight_kg": 85, "response_language": "es"}
        db.document.return_value.get.return_value = SimpleNamespace(exists=True, to_dict=lambda: profile)
        facts = [{"category": "training_goal", "text": "Practico fisicoculturismo.", "source_message_id": "private-id"},
                 {"category": "schedule", "text": "Entreno seis días normalmente."},
                 {"category": "experience", "text": "Tengo dos años de experiencia."},
                 {"category": "movement_constraint", "text": "Evito saltos."},
                 {"category": "dietary_preference", "text": "Prefiero arroz."},
                 {"category": "personal_context", "text": "Mi perro se llama Rex."}]
        prefs = {"goal": "muscle_gain", "days_per_week": 3, "minutes_per_session": 60}
        notes = "Prefiero alternar torso y pierna esta semana."
        req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data={
            "plan": prefs, "focus": "Piernas", "notes": notes})
        entries = [reading("2026-12-01", 79.2, key="weight_kg", unit="kg")]

        def generate(_, messages):
            return SimpleNamespace(content=_mock_response([{"content": messages[0].content}]))

        with patch.object(main.fs, "client", return_value=db), patch.object(main, "require_approved", return_value="synthetic"), \
             patch.object(main, "set_ai_user"), patch.object(main, "make_llm"), \
             patch.object(main, "local_today", return_value=date(2026, 12, 3)), \
             patch("lib.chat_memory.read_memory", return_value={"facts": facts}) as read, \
             patch.object(measurement_api, "load_measurement_entries", return_value=entries), \
             patch.object(main, "_invoke_llm", side_effect=generate) as invoke:
            result = inspect.unwrap(main.generate_routine)(req)
        read.assert_called_once_with(db, "synthetic")
        invoke.assert_called_once()
        prompt = invoke.call_args.args[1][0].content
        for text in [notes, "Piernas", "gym", "Goal weight kg: 85", '"value": 79.2', json.dumps(prefs),
                     "over older preferences", *(fact["text"] for fact in facts[:4])]:
            self.assertIn(text, prompt)
        for text in ("private-id", "arroz", "Rex", "10-12 chest", "12-16 chest"):
            self.assertNotIn(text, prompt)
        self.assertEqual(len(result["routine"]["days"]), 3)
        self.assertNotIn("fisicoculturismo", json.dumps(result))

    def test_unavailable_memory_leaves_plan_inputs_intact(self):
        from lib.training_plan import training_preferences
        db = Mock()
        with patch("lib.chat_memory.read_memory", side_effect=RuntimeError("offline")):
            self.assertEqual(training_preferences(db, "synthetic"), [])
        self.assertEqual(db.mock_calls, [])

    def test_bodybuilding_rejects_redundant_rows_and_aggregates_volume_across_variants(self):
        def day(*names):
            return {"exercises": [{**EXERCISE, "name": name, "muscle_group": "", "sets": 4, "reps": 7 + i}
                                  for i, name in enumerate(names)]}

        movements = [day("Bent Over Barbell Row", "Neutral Grip Lat Pulldown", "One-Arm Dumbbell Row"),
                     day("Squat"), day("Pullups", "Lying T-Bar Row", "Meadows Row", "Straight-Arm Pulldown")]
        with self.assertRaises(TrainingBalanceError) as error:
            validate_weekly_prescriptions({"days": movements})
        self.assertIn("one horizontal row", str(error.exception))
        self.assertIn("28 weekly back sets", str(error.exception))
        with self.assertRaisesRegex(TrainingBalanceError, "20 weekly quadriceps"):
            validate_weekly_prescriptions({"days": [day("Squat", "Leg Extensions"), day("Press"),
                day("Dumbbell Lunge", "Leg Press", "Front Squat")]})
        with self.assertRaisesRegex(TrainingBalanceError, "maximum 20"):
            validate_weekly_prescriptions({"days": [day(*("Lift " + str(i) for i in range(6)))] + [day("Press")] * 5})
        with self.assertRaisesRegex(TrainingBalanceError, "20 weekly chest"):
            validate_weekly_prescriptions({"days": [day("Incline Dumbbell Press", "Bench Press"),
                day("Cable Crossover"), day("Chest Fly", "Machine Chest Press")]})

    def test_rejects_cloned_schemes_even_when_reordered_and_rest_changed(self):
        day = [{**EXERCISE, "muscle_group": "back", "sets": 4 if i < 3 else 3, "reps": reps}
               for i, reps in enumerate([6, 8, 9, 10, 12, 15, 18, 20])]
        clone = [{**exercise, "name": "Seated Row", "rest_sec": 100} for exercise in reversed(day)]
        with self.assertRaisesRegex(TrainingBalanceError, "identical sets and reps"):
            validate_weekly_prescriptions({"days": [{"exercises": day}, {"exercises": clone}]})

    def test_direct_core_counts_names_labels_and_timed_holds_but_not_bracing(self):
        def week(*names):
            return {"days": [{"exercises": [{**EXERCISE, "name": name, "muscle_group": group}]}
                             for name, group in names]}
        legs = ("Squat", "quadriceps")
        push = ("Press", "chest")
        pull = ("Row", "back")
        for name in ("Pallof Press", "Side Bridge", "Russian Twist", "Hanging Knee Raise", "Plancha lateral"):
            with self.subTest(name=name), self.assertRaisesRegex(TrainingBalanceError, "direct core"):
                validate_weekly_prescriptions(week(("Cable Crunch", ""), (name, "")))
        core = ("Accessory", "abdominals")
        plank = ("Plank", "")
        validate_weekly_prescriptions(week(core, pull, legs, plank, pull, legs))
        with self.assertRaisesRegex(TrainingBalanceError, "direct core"):
            validate_weekly_prescriptions(week(core, pull, plank, push, ("Leg Raises", ""), legs))
        with self.assertRaisesRegex(TrainingBalanceError, "direct core"):
            validate_weekly_prescriptions(week(core, pull, legs, push, pull, legs, plank))
        with self.assertRaisesRegex(TrainingBalanceError, "one movement"):
            validate_weekly_prescriptions({"days": [{"exercises": [
                {**EXERCISE, "name": "Pallof Press", "muscle_group": ""},
                {**EXERCISE, "name": "Plank", "muscle_group": "", "duration_sec": 45, "reps": 0}]}]})

    def test_adjacent_variants_and_week_boundary(self):
        def week(*names):
            return {"days": [{"exercises": [{"name": name}]} for name in names]}

        for pair in (("Cable Face Pull", "Face-Pulls"), ("Dumbbell Shrug", "Smith Machine Shrug"),
                     ("Standing Calf Raises", "Seated Calf Raise"),
                     ("Elevación de talones sentado", "Calf Press On The Leg Press Machine"),
                     ("Encogimientos de hombros", "Barbell Shrugs"), ("Push-Ups", "Pushups"),
                     ("Cable Crunch", "cable crunch")):
            with self.subTest(pair=pair), self.assertRaisesRegex(TrainingBalanceError, "days 1 and 2"):
                validate_adjacent_days(week(*pair))
        validate_adjacent_days(week("Bench Press", "Squat", "Bench Press"))
        validate_adjacent_days(week("Standing Calf Raises", "Leg Press", "Seated Calf Raise"))
        validate_adjacent_days(week("Lateral Raise", "Rear Delt Fly", "Shoulder Press"))
        with self.assertRaisesRegex(TrainingBalanceError, "days 7 and 1"):
            validate_adjacent_days(week("Face Pull", "Squat", "Row", "Bench Press", "Leg Curl", "Plank", "Face Pull"))

    def test_corrects_adjacent_duplicates_without_search_or_fabricated_references(self):
        def day(*names):
            return {**DAY, "exercises": [{**EXERCISE, "name": name} for name in names]}
        bad = {**GENERATED, "days": [day("Bench Press", "Face Pull", "Dumbbell Shrug"),
                                     day("Seated Cable Rows", "Face Pull", "Smith Machine Shrug")]}
        good = {**GENERATED, "days": [day("Bench Press", "Lateral Raise", "Cable Crunch"), bad["days"][1]]}
        good["days"][0]["exercises"][0]["reps"] = 8
        def response(value):
            return SimpleNamespace(content=json.dumps({**value, "research": {"studies": ["fake"]}}))
        db = Mock()
        db.document.return_value.get.return_value.exists = False
        req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data={
            "plan": {**PREFERENCES, "goal": "muscle_gain"}, "notes": "private notes"})
        with patch.object(main.fs, "client", return_value=db), patch.object(main, "require_approved", return_value="synthetic"), \
             patch.object(main, "set_ai_user"), patch.object(main, "make_llm"), \
             patch("socket.getaddrinfo", side_effect=AssertionError("Unexpected network access")), \
             patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
             patch.object(main, "_invoke_llm", side_effect=[response(bad), response(good), response(bad), response(bad)]) as invoke:
            result = inspect.unwrap(main.generate_routine)(req)
            self.assertNotIn("research", result["routine"])
            self.assertIn("days 1 and 2: Face Pull, Smith Machine Shrug", invoke.call_args.args[1][-1].content)
            validate_adjacent_days(result["routine"])
            with self.assertRaises(https_fn.HttpsError) as rejected:
                inspect.unwrap(main.generate_routine)(req)
            self.assertEqual(rejected.exception.details["reason"], "PLAN_REQUIREMENTS")
            self.assertEqual(invoke.call_count, 4)

    def test_six_day_emphasis_keeps_pulls_legs_and_both_priorities_at_80_and_90_minutes(self):
        self.assertEqual(weekly_priorities("Pectoral , hombros"), ("chest", "shoulders"))
        self.assertEqual(weekly_priorities("Pecho y hombros"), ("chest", "shoulders"))
        self.assertEqual(weekly_priorities("Upper chest and shoulders"), ("upper chest", "shoulders"))
        self.assertEqual(weekly_priorities("Pecho sin trabajo de hombros"), ())
        db = Mock()
        db.document.return_value.get.return_value = SimpleNamespace(
            exists=True, to_dict=lambda: {"response_language": "es", "equipment": "gym"})
        push = ["Dumbbell Bench Press", "Incline Dumbbell Press", "Side Lateral Raise",
                "Dumbbell Shoulder Press", "External Rotation", "Triceps Pushdown", "Cable Crunch", "Farmer's Walk"]
        pull = ["Seated Cable Rows", "Wide-Grip Lat Pulldown", "Face Pull", "Barbell Curl",
                "Hammer Curls", "Dumbbell Shrug", "Reverse Machine Flyes", "Suitcase Carry"]
        legs = ["Front Barbell Squat", "Romanian Deadlift", "Leg Press", "Lying Leg Curls",
                "Barbell Hip Thrust", "Standing Calf Raises", "Thigh Adductor", "Wall Sit"]
        description = "Weekly progression and recovery. " * 24 + "Last guideline."
        coaching = "Detailed movement cue. " * 24 + "Last cue."
        for minutes in (80, 90):
            prefs = {"goal": "muscle_gain", "days_per_week": 6, "minutes_per_session": minutes}
            req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"),
                                  data={"plan": prefs, "focus": "Pectoral , hombros", "notes": ""})

            def response(days):
                size = 7 if minutes == 80 else 8
                return SimpleNamespace(content=json.dumps({"name": "Week", "description": description, "days": [
                    {"name": f"Day {index + 1}", "exercises": [
                        {"name": name, "sets": 2, "reps": 0, "rest_sec": 90, "duration_sec": 30} if i == 7 else
                        {"name": name, "sets": 4 if i == 0 else 3 if i < 3 else 2, "reps": (5 + index if i == 1 else 8) if i < 4 else 15,
                         "rest_sec": 165 if i < 4 else 120, "notes": coaching,
                         "load_basis": "per_dumbbell" if "Dumbbell" in name else "total"}
                        for i, name in enumerate(day[:size])]} for index, day in enumerate(days)]}))

            balanced = response([push, pull, legs] * 2)
            for wrong, reason in (([push] * 6, "missing back pulling"),
                                  ([pull, legs] * 3, "chest, shoulders"),
                                  ([push, pull] * 3, "missing lower-body work")):
                with self.subTest(minutes=minutes, reason=reason), patch.object(main.fs, "client", return_value=db), \
                     patch.object(main, "require_approved", return_value="synthetic"), patch.object(main, "set_ai_user"), \
                     patch.object(main, "make_llm") as llm, patch.object(main, "monotonic", return_value=10), \
                     patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
                     patch.object(main, "_invoke_llm", side_effect=[response(wrong), balanced]) as invoke:
                    routine = inspect.unwrap(main.generate_routine)(req)["routine"]
                    self.assertEqual(llm.call_args.kwargs["deadline"], 565)
                    self.assertEqual(llm.call_args.kwargs["max_output_tokens"], 14000)
                    self.assertEqual(routine["description"], description)
                    self.assertEqual(routine["days"][-1]["exercises"][0]["notes"], coaching)
                    self.assertIn("chest, shoulders", invoke.call_args_list[0].args[1][0].content)
                    self.assertIn(reason, invoke.call_args.args[1][-1].content)
                    self.assertEqual(len(routine["days"]), 6)
                    self.assertEqual(routine["exercises"][0]["load_basis"], "per_dumbbell")
                    for day in routine["days"]:
                        seconds = session_seconds(day["exercises"])
                        self.assertTrue(30 * 60 <= seconds < (minutes - 5) * 60)
                        self.assertEqual(day["exercises"][0]["sets"], 4)
                        self.assertEqual(day["exercises"][0]["reps"], 8)
                        if minutes == 90:
                            self.assertEqual(day["exercises"][-1]["duration_sec"], 30)

    def test_rejects_filler_and_uniform_reps_even_when_six_days_hit_the_time_window(self):
        prefs = {"goal": "muscle_gain", "days_per_week": 6, "minutes_per_session": 90}
        lifts = [{**EXERCISE, "name": name, "sets": 4, "rest_sec": 150}
                 for name in ("Incline Dumbbell Press", "Dumbbell Shoulder Press", "Side Lateral Raise",
                              "Machine Bench Press", "Triceps Pushdown", "Cable Crunch")]
        for name in ("Bicycling, Stationary", "Recumbent Bike", "Walking, Treadmill", "Bicicleta", "Plank"):
            day = {**DAY, "exercises": [*lifts, {"name": name, "sets": 4, "duration_sec": 195, "rest_sec": 90}]}
            self.assertEqual(session_seconds(day["exercises"]), 5130)
            with self.assertRaisesRegex(TrainingBalanceError, "No cardio"):
                validate_generated_plan({**GENERATED, "days": [day] * 6}, prefs, fit_rests=True)
        lifts.extend([{**lifts[0], "name": "Walking Lunge"}, {**lifts[0], "name": "Bicycle Crunch"}])
        for lift in lifts:
            lift["rest_sec"] = 145
        day = {**DAY, "exercises": lifts}
        with self.assertRaisesRegex(TrainingBalanceError, "vary rep targets"):
            validate_generated_plan({**GENERATED, "days": [day] * 6}, prefs)
        for i, lift in enumerate(lifts):
            lift["reps"] = 8 if i < 4 else 12
        value = {**GENERATED, "days": [day] * 6}
        self.assertEqual(len(validate_generated_plan(value, prefs)["days"]), 6)
        for field, value_text in (("name", "Stationary Bike"), ("muscle_group", "cardio")):
            with patch.dict(lifts[-1], {field: value_text}), self.assertRaises(TrainingBalanceError):
                validate_generated_plan(value, prefs)

    def test_hard_range_is_inclusive_per_session_and_distinct_from_soft_target(self):
        prefs = {"goal": "muscle_gain", "days_per_week": 6, "minimum_minutes": 60, "minutes_per_session": 80}
        self.assertEqual(validate_plan_preferences(prefs), prefs)
        for change in ({"minimum_minutes": n} for n in (False, None, -1, 14, 80, 90, "60", 60.5)):
            with self.assertRaises(ValueError):
                validate_plan_preferences({**prefs, **change})
        for change in ({"target_minutes": 65}, {"goal": "general"}, {"days_per_week": 1}):
            with self.assertRaises(ValueError):
                validate_plan_preferences({**prefs, **change})

        def boundary(upper, delta=0):
            rows = [{**EXERCISE, "sets": 4, "reps": 6 + i % 4, "rest_sec": 180 if upper else 200}
                    for i in range(6 if upper else 4)]
            rows.append({**EXERCISE, "sets": 2, "rest_sec": 120 + delta})
            self.assertEqual(session_seconds(rows), (4800 if upper else 3600) + delta)
            return {**DAY, "exercises": rows}

        value = {**GENERATED, "days": [boundary(False), boundary(True)] * 3}
        validate_generated_plan(value, prefs)
        for miss in (boundary(False, -1), boundary(True, 1)):
            with self.assertRaises(SessionTimeError):
                validate_generated_plan({**value, "days": [*value["days"][:-1], miss]}, prefs)
        with self.assertRaises(SessionTimeError):
            validate_generated_plan({**value, "days": [DAY, *value["days"][1:]]}, prefs, fit_rests=True)
        with patch.dict(value["days"][0]["exercises"][0], rest_sec=300), self.assertRaisesRegex(
                TrainingBalanceError, "Do not pad time"):
            validate_generated_plan(value, prefs, fit_rests=True)
        near = {**value, "days": [boundary(False, -30), *value["days"][1:]]}
        adjusted = validate_generated_plan(near, prefs, fit_rests=True)
        self.assertGreaterEqual(session_seconds(adjusted["exercises"]), 3600)
        for before, after in zip(near["days"][0]["exercises"], adjusted["exercises"]):
            self.assertEqual((before["sets"], before["reps"]), (after["sets"], after["reps"]))
            self.assertLessEqual(abs(before["rest_sec"] - after["rest_sec"]), 45)

    def test_bounded_hypertrophy_generates_each_day_within_range_without_extra_notes(self):
        db = Mock()
        db.document.return_value.get.return_value = SimpleNamespace(exists=True, to_dict=lambda: {"equipment": "gym"})
        for count in (3, 5, 6):
            prefs = {"goal": "muscle_gain", "days_per_week": count, "minimum_minutes": 60, "minutes_per_session": 80}
            req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data={
                "plan": prefs, "focus": "Pecho y hombros", "notes": ""})

            def generate(_, messages):
                prompt = messages[0].content
                self.assertIn("3600 to 4800 seconds", prompt)
                self.assertNotIn("A shorter day is valid", prompt)
                return SimpleNamespace(content=_mock_response([{"content": prompt}]))

            with self.subTest(days=count), patch.object(main.fs, "client", return_value=db), \
                 patch.object(main, "require_approved", return_value="synthetic"), patch.object(main, "set_ai_user"), \
                 patch.object(main, "make_llm"), patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
                 patch.object(main, "_invoke_llm", side_effect=generate) as invoke:
                result = inspect.unwrap(main.generate_routine)(req)
                invoke.assert_called_once()
                self.assertEqual(len(result["routine"]["days"]), count)
                for day in result["routine"]["days"]:
                    self.assertTrue(3600 <= session_seconds(day["exercises"]) <= 4800)

    def test_flexible_target_is_optional_and_keeps_the_original_cap(self):
        strict = {"goal": "muscle_gain", "days_per_week": 1, "minutes_per_session": 90}
        flexible = {**strict, "target_minutes": 75}
        self.assertEqual(validate_plan_preferences(flexible), flexible)
        for invalid in (False, 0, 90, 91, "75"):
            with self.assertRaises(ValueError):
                validate_plan_preferences({**strict, "target_minutes": invalid})
        prompt = time_instructions(90, hypertrophy=True, target_minutes=75)
        self.assertIn("4500s", prompt)
        self.assertNotIn("sets of 10", prompt)
        for rest, fits in ((90, False), (120, True), (140, True), (165, False)):
            day = {**DAY, "exercises": [{**EXERCISE, "sets": 4, "reps": 8 + i % 3, "rest_sec": rest}
                                        for i in range(8)]}
            value = {**GENERATED, "days": [day]}
            if fits:
                validate_generated_plan(value, flexible)
            else:
                with self.assertRaises(SessionTimeError):
                    validate_generated_plan(value, flexible)
            if rest == 120:
                with self.assertRaises(SessionTimeError):
                    validate_generated_plan(value, strict)

    def test_picks_recent_confirmed_measurements_with_dates_and_methods(self):
        rows = [reading("2026-12-04", 90), reading("2026-12-03", 91, confirmed=False),
                reading("2026-11-29", 88, method="anthropometric"), reading("2026-11-12", 93),
                reading("2026-06-01", 70, key="weight_kg", unit="kg"), reading("unknown", 95),
                reading("2026-12-01", 30, method="bia", key="body_fat_pct", unit="%")]
        self.assertEqual(training_measurements(rows, date(2026, 12, 3)), [
            {"key": "body_fat_pct", "value": 30, "unit": "%", "measured_at": "2026-12-01", "method": "bia"},
            {"key": "waist_cm", "value": 88, "unit": "cm", "measured_at": "2026-11-29", "method": "anthropometric"},
        ])

    def test_validation_bounds_time_frequency_and_unsourced_load(self):
        self.assertEqual(validate_plan_preferences(PREFERENCES), PREFERENCES)
        with self.assertRaises(ValueError):
            validate_plan_preferences({**PREFERENCES, "minutes_per_session": 10})
        with self.assertRaises(ValueError):
            validate_generated_plan({**GENERATED, "days": [DAY]}, PREFERENCES)
        over_time = {**DAY, "exercises": [{**EXERCISE, "sets": 10, "rest_sec": 200}]}
        with self.assertRaises(ValueError):
            validate_generated_plan({**GENERATED, "days": [DAY, over_time]}, PREFERENCES)
        plan = validate_generated_plan(GENERATED, PREFERENCES)
        self.assertIsNone(plan["days"][0]["exercises"][0]["weight_kg"])

    def test_time_window_checks_each_day_and_preserves_timed_sets(self):
        prefs = {**PREFERENCES, "minutes_per_session": 90}
        full = {**DAY, "exercises": [{**EXERCISE, "sets": 4, "rest_sec": 120}] * 8}
        self.assertEqual(session_seconds(full["exercises"]), 76 * 60)
        for minutes in (8, 13):
            timed = {"name": "Stationary Bike", "sets": 1, "duration_sec": minutes * 60, "rest_sec": 90}
            day = {**full, "exercises": [*full["exercises"], timed]}
            plan = validate_generated_plan({**GENERATED, "days": [day, day]}, prefs)
            self.assertEqual(session_seconds(plan["exercises"]), (77 + minutes) * 60)
            self.assertEqual(plan["exercises"][-1]["reps"], 0)
            with self.assertRaises(SessionTimeError):
                validate_generated_plan({**GENERATED, "days": [day, full]}, prefs)
        for seconds in (479, 781, True, -1, 0, 2.5):
            invalid = {**day, "exercises": [*full["exercises"], {**timed, "duration_sec": seconds}]}
            with self.assertRaises(ValueError):
                validate_generated_plan({**GENERATED, "days": [day, invalid]}, prefs)
        self.assertEqual(session_seconds([{**EXERCISE, "sets": 2, "reps": 15, "rest_sec": 0}]), 390)

    def test_time_examples_fit_every_supported_minute(self):
        for minutes in range(15, 121):
            count, sets, rest, seconds = time_example(minutes)
            self.assertEqual(seconds, session_seconds([{**EXERCISE, "sets": sets, "rest_sec": rest}] * count))
            self.assertTrue(minutes * 60 - min(300, minutes * 6) <= seconds <= minutes * 60)

    def test_retries_only_once_with_actual_per_day_totals(self):
        db = Mock()
        db.document.return_value.get.return_value.exists = False
        req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data={"plan": PREFERENCES})
        short = {**GENERATED, "days": [DAY, {**DAY, "exercises": [EXERCISE]}]}
        bad = SimpleNamespace(content=json.dumps(short))
        good = SimpleNamespace(content=json.dumps(GENERATED))
        with patch.object(main.fs, "client", return_value=db), patch.object(main, "require_approved", return_value="synthetic"), \
             patch.object(main, "set_ai_user"), patch.object(main, "make_llm"), \
             patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
             patch.object(main, "_invoke_llm", side_effect=[bad, good, bad, bad]) as invoke:
            result = inspect.unwrap(main.generate_routine)(req)
            self.assertEqual(len(result["routine"]["days"]), 2)
            self.assertIn("[1140, 540]", invoke.call_args.args[1][-1].content)
            with self.assertRaises(https_fn.HttpsError):
                inspect.unwrap(main.generate_routine)(req)
            self.assertEqual(invoke.call_count, 4)

    def test_keeps_both_import_sources_without_promoting_old_or_undated_readings(self):
        old_pdf = {**reading("2025-05-01", 91, method="anthropometric"), "storage_path": "old.PDF"}
        written = {**reading("2026-12-02", 88), "import_id": "old-text-import", "notes": "Medición después de entrenar."}
        undated = {**reading(None, 90), "source_import_kind": "pdf"}
        future = {**reading("2026-12-04", 99), "source_import_kind": "text"}
        sources = training_measurement_sources([old_pdf, written, undated, future, old_pdf], date(2026, 12, 3))
        self.assertEqual([(item["kind"], item["measured_at"], item["reference_only"], item["metrics"][0]["value"]) for item in sources],
                         [("text", "2026-12-02", False, 88), ("pdf", "2025-05-01", True, 91), ("pdf", None, True, 90)])
        self.assertEqual(sources[0]["notes"], "Medición después de entrenar.")

    def test_balanced_hypertrophy_revises_weekly_sets_even_when_all_days_fit(self):
        prefs = {"goal": "muscle_gain", "days_per_week": 6, "minutes_per_session": 33}
        movements = [
            ["Dumbbell Shoulder Press", "Side Lateral Raise", "Dumbbell Bench Press", "Cable Triceps Pushdown"],
            ["Wide-Grip Lat Pulldown", "Bayesian Cable Curl", "Hammer Curls", "Reverse Machine Flyes"],
            ["Front Barbell Squat", "Leg Press", "Romanian Deadlift", "Standing Calf Raises"],
            ["Incline Dumbbell Press", "Machine Bench Press", "Face Pull", "Cable Triceps Pushdown"],
            ["Seated Cable Rows", "Dumbbell Bicep Curl", "One Arm Dumbbell Preacher Curl", "Cable Rear Delt Fly"],
            ["Hack Squat", "Lying Leg Curls", "Barbell Hip Thrust", "Seated Calf Raise"],
        ]

        def response(days):
            return SimpleNamespace(content=json.dumps({"name": "Hypertrophy", "days": [
                {"name": f"Day {index + 1}", "exercises": [
                    {**EXERCISE, "name": name, "rest_sec": 135, "reps": (5 + index if i == 0 else 8) if i < 2 else 10,
                     "muscle_group": "biceps" if "Curl" in name and "Leg" not in name else ""}
                    for i, name in enumerate(day)
                ]} for index, day in enumerate(days)
            ]}))

        revised = [day.copy() for day in movements]
        revised[1][2] = "Bent Over Barbell Row"
        revised[3][2] = "Cable Lateral Raise"
        revised[4][2] = "Neutral Grip Lat Pulldown"
        stale = response(movements)
        revised_response = response(revised)
        db = Mock()
        db.document.return_value.get.return_value.exists = False
        req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data={"plan": prefs, "focus": "Hipertrofia equilibrada"})
        with patch.object(main.fs, "client", return_value=db), patch.object(main, "require_approved", return_value="synthetic"), \
             patch.object(main, "set_ai_user"), patch.object(main, "make_llm"), \
             patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
             patch.object(main, "_invoke_llm", side_effect=[stale, revised_response, stale, stale]) as invoke:
            routine = inspect.unwrap(main.generate_routine)(req)["routine"]
            self.assertEqual(routine["days"][4]["exercises"][2]["name"], "Neutral Grip Lat Pulldown")
            self.assertIn("No cardio", invoke.call_args_list[0].args[1][0].content)
            correction = invoke.call_args.args[1][-1].content
            self.assertIn("12 direct biceps sets versus 6 back pulling sets", correction)
            self.assertIn("9 rear-delt sets versus 3 side-delt sets", correction)
            with self.assertRaises(https_fn.HttpsError):
                inspect.unwrap(main.generate_routine)(req)
            self.assertEqual(invoke.call_count, 4)

    def test_callable_uses_only_requesting_users_measurements_and_returns_review_data(self):
        profile = SimpleNamespace(exists=True, to_dict=lambda: {"response_language": "es", "equipment": "home"})
        db = Mock()
        db.document.return_value.get.return_value = profile
        notes = "Preferencias de entrenamiento.\n" * 150 + "Última restricción: sin saltos."
        req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"),
                              data={"plan": PREFERENCES, "focus": "Fuerza", "notes": notes})
        entries = [{**reading("2026-11-29", 88), "source_import_kind": "pdf"},
                   {**reading("2026-11-25", 90), "source_import_kind": "text", "notes": "Medición en casa."}]
        with patch.object(main.fs, "client", return_value=db), patch.object(main, "require_approved", return_value="synthetic"), \
             patch.object(main, "set_ai_user"), patch.object(main, "make_llm"), \
             patch.object(main, "local_today", return_value=date(2026, 12, 3)), \
             patch.object(measurement_api, "load_measurement_entries", return_value=entries) as source, \
             patch.object(main, "_invoke_llm", return_value=SimpleNamespace(content=json.dumps(GENERATED))) as invoke:
            result = inspect.unwrap(main.generate_routine)(req)
        source.assert_called_once_with("synthetic", db)
        self.assertEqual(result["measurements"][0]["value"], 88)
        self.assertEqual([row["kind"] for row in result["measurement_sources"]], ["pdf", "text"])
        self.assertEqual(len(result["routine"]["days"]), 2)
        prompt = invoke.call_args.args[1][0].content
        self.assertIn(json.dumps(["Fuerza", notes], ensure_ascii=False), prompt)
        for text in ('"goal": "endurance"', '"minutes_per_session": 20', '"value": 88', '2026-11-29', 'Spanish', 'home',
                     '"kind": "pdf"', '"kind": "text"', 'Medición en casa.'):
            self.assertIn(text, prompt)
        fixture = validate_generated_plan(json.loads(_mock_response([{"content": prompt}])), PREFERENCES)
        self.assertEqual(fixture["days"][0]["name"], "Día 1")
        self.assertEqual([call.args[0] for call in db.document.call_args_list],
                         ["users/synthetic/profile/data", "users/synthetic/chat_memory/state"])
        self.assertNotIn("Bodybuilding for muscle growth", prompt)

    def test_routine_and_weekly_plan_require_work_for_an_explicit_region(self):
        profile = SimpleNamespace(exists=True, to_dict=lambda: {"response_language": "es"})
        db = Mock()
        db.document.return_value.get.return_value = profile
        for weekly in (False, True):
            wrong = {**EXERCISE, "name": "Dumbbell Shoulder Press", "muscle_group": "upper chest"}
            right = {**EXERCISE, "name": "Incline Dumbbell Bench Press", "muscle_group": "chest"}
            data = {"focus": "Pecho superior", **({"plan": PREFERENCES} if weekly else {})}
            req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data=data)
            def result(exercise):
                if not weekly:
                    return {"name": "Upper", "exercises": [exercise]}
                return {**GENERATED, "days": [{**DAY, "exercises": [exercise, *DAY["exercises"][1:]]}, OTHER_DAY]}

            with self.subTest(weekly=weekly), patch.object(main.fs, "client", return_value=db), \
                 patch.object(main, "require_approved", return_value="synthetic"), patch.object(main, "set_ai_user"), \
                 patch.object(main, "make_llm"), patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
                 patch.object(main, "_invoke_llm", return_value=SimpleNamespace(content=json.dumps(result(wrong)))) as invoke:
                with self.assertRaises(https_fn.HttpsError):
                    inspect.unwrap(main.generate_routine)(req)
                invoke.return_value.content = json.dumps(result(right))
                routine = inspect.unwrap(main.generate_routine)(req)["routine"]
                self.assertEqual(routine["exercises"][0]["muscle_group"], "upper chest")
                prompt = invoke.call_args.args[1][0].content
                self.assertIn("primary muscle, movement pattern", prompt)
                self.assertIn("Prefer these GIFs", prompt)
                self.assertIn("Arnold Dumbbell Press", prompt)
                self.assertIn("Bodyweight Squat", prompt)
                fixture = json.loads(_mock_response([{"content": prompt}]))
                movements = fixture["days"][0]["exercises"] if weekly else fixture["exercises"]
                self.assertEqual(movements[0]["name"], "Incline Dumbbell Bench Press")
