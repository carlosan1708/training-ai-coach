"""Offline callable tests for interrupted mobile training plan requests."""

import inspect
import unittest
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

from firebase_functions import https_fn

import main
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
        self.generate = patch.object(main, "_generate_routine", return_value=self.result).start()
        self.path = "users/synthetic/training_plan_drafts/current"
        self.plan = {"days_per_week": 6, "minutes_per_session": 80, "goal": "muscle_gain"}
        self.data = {"request_id": "a" * 20, "plan": self.plan, "focus": "Pectoral, hombros"}

    def call(self, **changes):
        req = SimpleNamespace(auth=SimpleNamespace(uid="synthetic"), data={**self.data, **changes})
        return inspect.unwrap(main.generate_routine)(req)

    def test_result_survives_response_loss_replay_and_stale_dismissal(self):
        def generating(*_):
            self.assertEqual(self.db.data[self.path]["focus"], self.data["focus"])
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

    def test_failure_is_safe_and_discard_cannot_be_undone_by_late_delivery(self):
        self.generate.side_effect = RuntimeError("private error text")
        with self.assertRaises(RuntimeError):
            self.call()
        self.assertEqual(self.db.data[self.path], {"status": "failed", "reason": "PLAN_FAILED", "request_id": "a" * 20})

        def late(*_):
            self.call(request_id="b" * 20, dismiss_draft=True)
            return self.result

        self.generate.side_effect = late
        self.call(request_id="b" * 20)
        self.assertEqual(self.db.data[self.path]["status"], "closed")
        with self.assertRaises(https_fn.HttpsError):
            self.call(request_id="../another-user/draft")
