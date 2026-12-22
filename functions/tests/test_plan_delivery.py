"""Offline callable tests for interrupted mobile training plan requests."""

import inspect
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from firebase_functions import https_fn

import main
import measurement_api
from test_pin_access import Store


class PlanDeliveryTests(unittest.TestCase):
    def setUp(self):
        self.db = Store()
        self.addCleanup(patch.stopall)
        patch.object(main.fs, "client", return_value=self.db).start()
        patch.object(main.fs, "transactional", side_effect=lambda fn: fn).start()
        patch.object(main, "require_approved", return_value="synthetic").start()
        patch.object(main, "set_ai_user").start()
        self.result = {"routine": {"name": "Six days", "days": [{"name": "Synthetic"}] * 6}}
        self.generate_patch = patch.object(main, "_generate_routine", return_value=self.result)
        self.generate = self.generate_patch.start()
        self.path = "users/synthetic/training_plan_drafts/current"
        self.plan = {"days_per_week": 6, "minutes_per_session": 80, "minimum_minutes": 60, "goal": "muscle_gain"}
        self.data = {"request_id": "a" * 20, "plan": self.plan, "focus": "Pectoral, hombros"}

    def call(self, **changes):
        req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data={**self.data, **changes})
        return inspect.unwrap(main.generate_routine)(req)

    def test_result_survives_response_loss_replay_and_stale_dismissal(self):
        def generating(*_):
            self.assertEqual(self.db.data[self.path]["focus"], self.data["focus"])
            self.assertEqual(self.db.data[self.path]["plan"], self.plan)
            return self.result

        self.generate.side_effect = generating
        self.call()
        self.assertEqual(self.db.data, {self.path: {"request_id": "a" * 20, "status": "ready",
                                                   "plan": self.plan, "focus": self.data["focus"], "result": self.result}})
        self.assertEqual(self.call(), self.result)
        self.generate.assert_called_once()
        self.call(request_id="b" * 20)
        self.call(dismiss_draft=True)
        self.assertEqual(self.db.data[self.path]["request_id"], "b" * 20)
        self.assertEqual(self.db.data[self.path]["status"], "ready")
        self.call(request_id="b" * 20, dismiss_draft=True)
        self.assertEqual(self.db.data[self.path], {"request_id": "b" * 20, "status": "closed"})
        self.assertEqual(self.generate.call_count, 2)

    def test_simultaneous_requests_do_not_generate_twice_or_block_expired_recovery(self):
        self.db.data[self.path] = {"status": "processing", "request_id": "b" * 20,
                                   "expires_at": datetime.now(timezone.utc) + timedelta(minutes=5)}
        with self.assertRaises(https_fn.HttpsError) as blocked:
            self.call()
        self.assertEqual(blocked.exception.details["reason"], "PLAN_PENDING")
        self.generate.assert_not_called()
        self.db.data[self.path]["expires_at"] -= timedelta(minutes=11)
        self.assertEqual(self.call(), self.result)
        self.generate.assert_called_once()

    def test_cancel_before_start_is_idempotent_and_preserves_an_unrelated_draft(self):
        self.call(request_id="b" * 20)
        saved = self.db.data[self.path].copy()
        for _ in range(2):
            self.assertEqual(self.call(cancel_generation=True), {"cancelled": True})
        with self.assertRaises(https_fn.HttpsError) as aborted:
            self.call()
        self.assertEqual(aborted.exception.code, https_fn.FunctionsErrorCode.CANCELLED)
        self.assertEqual(self.db.data[self.path], saved)
        self.generate.assert_called_once()

    def test_cancel_releases_slot_and_late_response_cannot_overwrite_replacement(self):
        def delayed(*_):
            self.call(cancel_generation=True)
            self.assertEqual(self.db.data[self.path]["status"], "closed")
            self.generate.side_effect = None
            self.call(request_id="b" * 20, plan={**self.plan, "minutes_per_session": 90})
            return self.result

        self.generate.side_effect = delayed
        with self.assertRaises(https_fn.HttpsError) as aborted:
            self.call()
        self.assertEqual(aborted.exception.code, https_fn.FunctionsErrorCode.CANCELLED)
        self.assertEqual(self.db.data[self.path]["request_id"], "b" * 20)
        self.assertEqual(self.db.data[self.path]["plan"]["minutes_per_session"], 90)
        self.assertEqual(self.db.data[self.path]["status"], "ready")

    def test_cancel_during_preparation_or_first_response_prevents_more_model_calls(self):
        self.generate_patch.stop()
        def during_preparation(*_):
            self.call(cancel_generation=True)
            return []

        def during_generation(*_):
            self.call(request_id="b" * 20, cancel_generation=True)
            return SimpleNamespace(content="{}")

        with patch.object(main, "make_llm"), patch.object(measurement_api, "load_measurement_entries", side_effect=during_preparation) as entries, \
             patch.object(main, "_invoke_llm", side_effect=during_generation) as invoke:
            with self.assertRaises(https_fn.HttpsError) as aborted:
                self.call()
            self.assertEqual(aborted.exception.code, https_fn.FunctionsErrorCode.CANCELLED)
            invoke.assert_not_called()
            entries.side_effect = None
            entries.return_value = []
            with self.assertRaises(https_fn.HttpsError) as aborted:
                self.call(request_id="b" * 20)
            self.assertEqual(aborted.exception.code, https_fn.FunctionsErrorCode.CANCELLED)
            invoke.assert_called_once()
            self.assertEqual(self.db.data[self.path]["status"], "closed")

    def test_failure_is_safe_and_discard_cannot_be_undone_by_late_delivery(self):
        self.generate.side_effect = RuntimeError("private error text")
        with self.assertRaises(RuntimeError):
            self.call()
        self.assertEqual(self.db.data[self.path], {"status": "failed", "reason": "PLAN_FAILED", "request_id": "a" * 20})

        def late(*_):
            self.call(request_id="b" * 20, dismiss_draft=True)
            return self.result

        self.generate.side_effect = late
        with self.assertRaises(https_fn.HttpsError) as aborted:
            self.call(request_id="b" * 20)
        self.assertEqual(aborted.exception.code, https_fn.FunctionsErrorCode.CANCELLED)
        self.assertEqual(self.db.data[self.path]["status"], "closed")
        with self.assertRaises(https_fn.HttpsError):
            self.call(request_id="../another-user/draft")

    def test_late_result_is_terminal_and_never_delivered_as_ready(self):
        def delayed(*_):
            self.db.data[self.path]["expires_at"] = datetime.now(timezone.utc) - timedelta(seconds=1)
            return self.result

        self.generate.side_effect = delayed
        with self.assertRaises(https_fn.HttpsError) as raised:
            self.call()
        self.assertEqual(raised.exception.code, https_fn.FunctionsErrorCode.DEADLINE_EXCEEDED)
        self.assertEqual(self.db.data[self.path]["status"], "failed")
        self.assertNotIn("result", self.db.data[self.path])
        self.generate.assert_called_once()

    def test_expired_first_attempt_cannot_start_a_correction(self):
        self.generate_patch.stop()

        def expired(*_):
            self.db.data[self.path]["expires_at"] = datetime.now(timezone.utc) - timedelta(seconds=1)
            return SimpleNamespace(content="{}")

        with patch.object(main, "make_llm"), patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
             patch.object(main, "_invoke_llm", side_effect=expired) as invoke:
            with self.assertRaises(https_fn.HttpsError) as raised:
                self.call()
            self.assertEqual(raised.exception.code, https_fn.FunctionsErrorCode.DEADLINE_EXCEEDED)
            invoke.assert_called_once()
            self.assertEqual(self.db.data[self.path]["status"], "failed")

    def test_impossible_plan_stops_after_one_revision_and_replay_costs_nothing(self):
        self.generate_patch.stop()
        with patch.object(main, "make_llm"), patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
             patch.object(main, "_invoke_llm", return_value=SimpleNamespace(content="{}")) as invoke:
            with self.assertRaises(https_fn.HttpsError) as failure:
                self.call()
            self.assertEqual(failure.exception.details["reason"], "PLAN_REQUIREMENTS")
            self.assertEqual(self.db.data[self.path]["status"], "failed")
            with self.assertRaises(https_fn.HttpsError) as replay:
                self.call()
            self.assertEqual(replay.exception.code, https_fn.FunctionsErrorCode.ALREADY_EXISTS)
            self.assertEqual(invoke.call_count, 2)

    def test_provider_timeout_is_not_a_validation_retry(self):
        self.generate_patch.stop()
        timeout = https_fn.HttpsError(https_fn.FunctionsErrorCode.DEADLINE_EXCEEDED, "Timed out.")
        with patch.object(main, "make_llm"), patch.object(measurement_api, "load_measurement_entries", return_value=[]), \
             patch.object(main, "_invoke_llm", side_effect=timeout) as invoke:
            with self.assertRaises(https_fn.HttpsError) as raised:
                self.call()
            self.assertEqual(raised.exception.code, timeout.code)
            self.assertEqual(self.db.data[self.path]["status"], "failed")
            invoke.assert_called_once()
