from copy import deepcopy
from datetime import datetime, timedelta, timezone
from inspect import unwrap
import unittest
from types import SimpleNamespace
from unittest.mock import patch

import pin_access_api as api


class Document:
    def __init__(self, store, path):
        self.store, self.path = store, path

    def get(self, transaction=None):
        return SimpleNamespace(exists=self.path in self.store, to_dict=lambda: self.store.get(self.path))


class Store:
    def __init__(self):
        self.data = {}

    def document(self, path):
        return Document(self.data, path)

    def transaction(self):
        return self

    def set(self, doc, value):
        self.data[doc.path] = value.copy()

    create = set

    def update(self, doc, changes):
        for key, value in changes.items():
            if value is api.fs.DELETE_FIELD:
                self.data[doc.path].pop(key, None)
            else:
                self.data[doc.path][key] = value


def request(data, uid="owner"):
    return SimpleNamespace(auth=SimpleNamespace(uid=uid), data=data)


class PinAccessTests(unittest.TestCase):
    def setUp(self):
        self.store = Store()
        self.addCleanup(patch.stopall)
        patch.object(api.fs, "client", return_value=self.store).start()
        patch.object(api.fs, "transactional", side_effect=lambda fn: fn).start()
        self.store.data["admins/owner"] = {}
        self.mint = patch.object(api.auth, "create_custom_token", return_value=b"synthetic-token").start()

    def set_up_account(self, username="athlete", pin="0042", **account):
        if not account:
            account = {"displayName": "Test participant"}
        return unwrap(api.set_up_pin_access)(request({**account, "username": username, "pin": pin}))

    def sign_in(self, username="athlete", pin="0042", **extra):
        return unwrap(api.sign_in_with_pin)(SimpleNamespace(
            auth=None, data={"username": username, "pin": pin, **extra},
        ))

    def assert_denied(self, code, call, *args, **kwargs):
        with self.assertRaises(api.https_fn.HttpsError) as raised:
            call(*args, **kwargs)
        self.assertEqual(raised.exception.code, code)
        return raised.exception.message

    def test_new_account_signs_in_with_just_username_and_pin(self):
        self.assertEqual(self.set_up_account(username="7272", pin="7272"), {"username": "7272"})
        self.assertEqual(self.sign_in("7272", "7272"), {"token": "synthetic-token"})
        uid, claims = self.mint.call_args.args
        self.assertEqual(claims, {"pin_login": True})
        self.assertEqual(self.store.data[f"user_status/{uid}"]["email"], "")
        login = self.store.data[f"pin_logins/{api._digest('7272')}"]
        self.assertEqual(login["uid"], uid)
        self.assertNotIn("activation", login)
        self.assertNotIn("device", login)
        self.assert_denied(api.https_fn.FunctionsErrorCode.FAILED_PRECONDITION,
                           self.set_up_account, username="new-name", uid=uid)

    def test_existing_accounts_keep_uid_credentials_and_history(self):
        now = datetime.now(timezone.utc)
        for legacy_fields in (
            {"activation": "old-hash", "activation_expires": now + timedelta(days=1)},
            {"activation": "expired-hash", "activation_expires": now - timedelta(days=1)},
            {"device": api._digest("a" * 64)},
        ):
            with self.subTest(legacy_fields=legacy_fields):
                uid = "existing-user"
                handle = api._digest("athlete")
                salt = "ab" * 16
                self.store.data.update({
                    f"user_status/{uid}": {"status": "approved", "pin_username": "athlete"},
                    f"pin_login_accounts/{uid}": {"handle": handle},
                    f"pin_logins/{handle}": {
                        "uid": uid, "salt": salt, "pin_hash": api._pin_hash("0042", salt), **legacy_fields,
                    },
                    f"users/{uid}/workout_sessions/completed": {"sets": [{"reps": 10, "load": 25}]},
                })
                before = deepcopy(self.store.data)
                self.assertEqual(self.sign_in("  ATHLETE  "), {"token": "synthetic-token"})
                self.mint.assert_called_with(uid, {"pin_login": True})
                before[f"pin_logins/{handle}"]["attempts"] = 0
                self.assertEqual(self.store.data, before)

    def test_invalid_credentials_and_ineligible_accounts_do_not_mint_tokens(self):
        self.set_up_account()
        uid = self.store.data[f"pin_logins/{api._digest('athlete')}"]["uid"]
        denied = api.https_fn.FunctionsErrorCode.UNAUTHENTICATED
        wrong_pin = self.assert_denied(denied, self.sign_in, pin="1111")
        self.assertEqual(self.assert_denied(denied, self.sign_in, username="unknown"), wrong_pin)
        for status in ("pending", "rejected"):
            self.store.data[f"user_status/{uid}"]["status"] = status
            self.assertEqual(self.assert_denied(denied, self.sign_in), wrong_pin)
        self.store.data[f"user_status/{uid}"]["status"] = "approved"
        self.store.data[f"admins/{uid}"] = {}
        self.assertEqual(self.assert_denied(denied, self.sign_in), wrong_pin)
        self.assert_denied(api.https_fn.FunctionsErrorCode.PERMISSION_DENIED, self.set_up_account, uid="owner")
        self.mint.assert_not_called()

    def test_malformed_credentials_are_rejected(self):
        for data in (None, [], {"username": "bad/user", "pin": "0042"},
                     {"username": "athlete", "pin": 42}, {"username": "athlete", "pin": "123"}):
            with self.subTest(data=data):
                self.assert_denied(api.https_fn.FunctionsErrorCode.INVALID_ARGUMENT,
                                   unwrap(api.sign_in_with_pin), SimpleNamespace(auth=None, data=data))
        self.mint.assert_not_called()

    def test_attempt_limit_is_shared_across_clients_and_expires(self):
        self.set_up_account()
        login = self.store.data[f"pin_logins/{api._digest('athlete')}"]
        uid = login["uid"]
        denied = api.https_fn.FunctionsErrorCode.UNAUTHENTICATED
        for attempt in range(5):
            self.assert_denied(denied, self.sign_in, username=" ATHLETE ", pin="1111", device=str(attempt))
        self.assertEqual(login["attempts"], 5)
        deadline = login["attempts_until"]
        self.assert_denied(denied, self.sign_in)
        self.assert_denied(api.https_fn.FunctionsErrorCode.PERMISSION_DENIED, unwrap(api.change_account_pin),
                           request({"currentPin": "0042", "newPin": "1212"}, uid))
        self.assertEqual(login["attempts_until"], deadline)
        self.mint.assert_not_called()

        with patch.object(api, "datetime", wraps=datetime) as clock:
            clock.now.return_value = deadline
            self.assertEqual(self.sign_in(), {"token": "synthetic-token"})
        self.assertEqual(login["attempts"], 0)
        self.assertNotIn("attempts_until", login)

    def test_pin_change_requires_the_account_and_current_pin(self):
        self.set_up_account()
        uid = self.store.data[f"pin_logins/{api._digest('athlete')}"]["uid"]
        change = unwrap(api.change_account_pin)
        payload = {"currentPin": "0042", "newPin": "1212"}
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED, change,
                           SimpleNamespace(auth=None, data=payload))
        self.assert_denied(api.https_fn.FunctionsErrorCode.PERMISSION_DENIED, change,
                           request({**payload, "currentPin": "1111"}, uid))
        self.assertEqual(change(request(payload, uid)), {"ok": True})
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED, self.sign_in)
        self.assertEqual(self.sign_in(pin="1212"), {"token": "synthetic-token"})


if __name__ == "__main__":
    unittest.main()
