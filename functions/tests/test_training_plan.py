import inspect
import json
import unittest
from datetime import date
from types import SimpleNamespace
from unittest.mock import Mock, patch

import main
import measurement_api
from firebase_functions import https_fn
from lib.training_plan import training_measurements, training_measurement_sources, validate_generated_plan, validate_plan_preferences
from lib.openai_client import _mock_response


PREFERENCES = {"goal": "endurance", "days_per_week": 2, "minutes_per_session": 20}
EXERCISE = {"name": "Bodyweight Squat", "sets": 2, "reps": 10, "rest_sec": 45, "weight_kg": 99}
DAY = {"name": "Piernas", "exercises": [EXERCISE]}
GENERATED = {"name": "Base funcional", "description": "Propuesta inicial", "days": [DAY, {**DAY, "name": "Cuerpo completo"}]}


def reading(measured, value, *, confirmed=True, method="manual", key="waist_cm", unit="cm"):
    return {"measured_at": measured, "method": method, "confirmed": confirmed,
            "metrics": [{"key": key, "value": value, "unit": unit}]}


class TrainingPlanTests(unittest.TestCase):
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

    def test_keeps_both_import_sources_without_promoting_old_or_undated_readings(self):
        old_pdf = {**reading("2025-05-01", 91, method="anthropometric"), "storage_path": "old.PDF"}
        written = {**reading("2026-12-02", 88), "import_id": "old-text-import", "notes": "Medición después de entrenar."}
        undated = {**reading(None, 90), "source_import_kind": "pdf"}
        future = {**reading("2026-12-04", 99), "source_import_kind": "text"}
        sources = training_measurement_sources([old_pdf, written, undated, future, old_pdf], date(2026, 12, 3))
        self.assertEqual([(item["kind"], item["measured_at"], item["reference_only"], item["metrics"][0]["value"]) for item in sources],
                         [("text", "2026-12-02", False, 88), ("pdf", "2025-05-01", True, 91), ("pdf", None, True, 90)])
        self.assertEqual(sources[0]["notes"], "Medición después de entrenar.")

    def test_callable_uses_only_requesting_users_measurements_and_returns_review_data(self):
        profile = SimpleNamespace(exists=True, to_dict=lambda: {"response_language": "es", "equipment": "home"})
        db = Mock()
        db.document.return_value.get.return_value = profile
        req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data={"plan": PREFERENCES, "focus": "Fuerza"})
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
        for text in ('"goal": "endurance"', '"minutes_per_session": 20', '"value": 88', '2026-11-29', 'Spanish', 'home',
                     '"kind": "pdf"', '"kind": "text"', 'Medición en casa.'):
            self.assertIn(text, prompt)
        fixture = validate_generated_plan(json.loads(_mock_response([{"content": prompt}])), PREFERENCES)
        self.assertEqual(fixture["days"][0]["name"], "Día 1")
        self.assertEqual([call[0] for call in db.mock_calls], ["document", "document().get"])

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
                return {**GENERATED, "days": [{**DAY, "exercises": [exercise]}, DAY]}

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
                fixture = json.loads(_mock_response([{"content": prompt}]))
                movements = fixture["days"][0]["exercises"] if weekly else fixture["exercises"]
                self.assertEqual(movements[0]["name"], "Incline Dumbbell Bench Press")
