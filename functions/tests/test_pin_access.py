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

    def set_up_account(self, username="athlete", **account):
        if not account:
            account = {"displayName": "Test participant"}
        return unwrap(api.set_up_pin_access)(request({**account, "username": username}))

    def sign_in(self, username, pin, **extra):
        return unwrap(api.sign_in_with_pin)(SimpleNamespace(
            auth=None, data={"username": username, "pin": pin, **extra},
        ))

    def assert_denied(self, code, call, *args, **kwargs):
        with self.assertRaises(api.https_fn.HttpsError) as raised:
            call(*args, **kwargs)
        self.assertEqual(raised.exception.code, code)
        return raised.exception.message

    def test_new_account_signs_in_with_just_username_and_pin(self):
        credential = self.set_up_account(username="7272")
        self.assertEqual(credential["username"], "7272")
        self.assertRegex(credential["pin"], r"^[0-9]{12}$")
        self.assertEqual(self.sign_in(**credential), {"token": "synthetic-token"})
        uid, claims = self.mint.call_args.args
        self.assertEqual(claims, {"pin_login": True})
        self.assertEqual(self.store.data[f"user_status/{uid}"]["email"], "")
        login = self.store.data[f"pin_logins/{api._digest('7272')}"]
        self.assertEqual(login["uid"], uid)
        self.assertNotIn("activation", login)
        self.assertNotIn("device", login)
        self.assertNotIn("pin", login)
        self.assert_denied(api.https_fn.FunctionsErrorCode.FAILED_PRECONDITION,
                           self.set_up_account, username="new-name", uid=uid)

    def test_an_admin_provisioned_password_signs_in_without_device_activation(self):
        credential = self.set_up_account(username="fixture")
        path = f"pin_logins/{api._digest(credential['username'])}"
        password = "SyntheticPassword-42"
        self.store.data[path].update(api._pin_record(password))
        self.assertEqual(self.sign_in(credential["username"], password), {"token": "synthetic-token"})
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED,
                           self.sign_in, credential["username"], credential["pin"])

    def test_owner_rotation_preserves_existing_uid_and_history(self):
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
                denied = api.https_fn.FunctionsErrorCode.UNAUTHENTICATED
                self.mint.reset_mock()
                self.assert_denied(denied, self.sign_in, "athlete", "0042")
                self.mint.assert_not_called()
                self.assertEqual(self.store.data, before)

                credential = self.set_up_account("athlete", uid=uid)
                self.assertEqual(self.sign_in("  ATHLETE  ", credential["pin"]), {"token": "synthetic-token"})
                self.assert_denied(denied, self.sign_in, "athlete", "0042")
                self.mint.assert_called_once_with(uid, {"pin_login": True})
                for path, value in before.items():
                    if not path.startswith("pin_logins/"):
                        self.assertEqual(self.store.data[path], value)
                self.assertEqual(set(self.store.data), set(before))

    def test_invalid_credentials_and_ineligible_accounts_do_not_mint_tokens(self):
        credential = self.set_up_account()
        uid = self.store.data[f"pin_logins/{api._digest('athlete')}"]["uid"]
        denied = api.https_fn.FunctionsErrorCode.UNAUTHENTICATED
        wrong_pin = self.assert_denied(denied, self.sign_in, "athlete", "111111111111")
        self.assertEqual(self.assert_denied(denied, self.sign_in, "unknown", credential["pin"]), wrong_pin)
        for status in ("pending", "rejected"):
            self.store.data[f"user_status/{uid}"]["status"] = status
            self.assertEqual(self.assert_denied(denied, self.sign_in, **credential), wrong_pin)
        self.store.data[f"user_status/{uid}"]["status"] = "approved"
        self.store.data[f"admins/{uid}"] = {}
        self.assertEqual(self.assert_denied(denied, self.sign_in, **credential), wrong_pin)
        self.assert_denied(api.https_fn.FunctionsErrorCode.PERMISSION_DENIED, self.set_up_account, uid="owner")
        self.mint.assert_not_called()

    def test_malformed_credentials_are_rejected(self):
        for data in (None, [], {"username": "bad/user", "pin": "0042"},
                     {"username": {}, "pin": "123456789012"}):
            with self.subTest(data=data):
                self.assert_denied(api.https_fn.FunctionsErrorCode.INVALID_ARGUMENT,
                                   unwrap(api.sign_in_with_pin), SimpleNamespace(auth=None, data=data))
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED,
                           self.sign_in, "athlete", 123456789012)
        self.mint.assert_not_called()

    def test_legacy_pin_requires_owner_rotation(self):
        uid = "legacy-user"
        username = "7272"
        handle = api._digest(username)
        salt = "ab" * 16
        self.store.data.update({
            f"user_status/{uid}": {"status": "approved", "pin_username": username},
            f"pin_login_accounts/{uid}": {"handle": handle},
            f"pin_logins/{handle}": {"uid": uid, "salt": salt, "pin_hash": api._pin_hash("7272", salt)},
        })
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED, self.sign_in, username, "7272")
        self.mint.assert_not_called()

    def test_an_enrolled_legacy_device_can_migrate_its_pin_in_place(self):
        uid, username = "legacy-user", "fixture"
        device = "a" * 64
        handle = api._digest(username)
        salt = "ab" * 16
        self.store.data.update({
            f"user_status/{uid}": {"status": "approved", "pin_username": username},
            f"pin_login_accounts/{uid}": {"handle": handle},
            f"pin_logins/{handle}": {"uid": uid, "salt": salt, "pin_hash": api._pin_hash("3647", salt),
                                      "device": api._digest(device)},
        })
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED,
                           self.sign_in, username, "3647", device="b" * 64)
        self.assertEqual(self.sign_in(username, "3647", device=device), {"token": "synthetic-token"})
        credential = unwrap(api.change_account_pin)(request({"currentPin": "3647", "device": device}, uid=uid))
        self.assertEqual(self.sign_in(username, credential["pin"]), {"token": "synthetic-token"})
        self.assertNotIn("device", self.store.data[f"pin_logins/{handle}"])

    def test_legacy_record_with_twelve_digit_pin_still_requires_rotation(self):
        username = "legacy"
        pin = "698174306825"
        handle = api._digest(username)
        salt = "ab" * 16
        self.store.data[f"user_status/{username}"] = {"status": "approved", "pin_username": username}
        self.store.data[f"pin_logins/{handle}"] = {"uid": username, "salt": salt, "pin_hash": api._pin_hash(pin, salt)}
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED, self.sign_in, username, pin)
        self.mint.assert_not_called()

    def test_setup_requires_owner_and_rejects_an_empty_pin(self):
        setup = unwrap(api.set_up_pin_access)
        payload = {"displayName": "Athlete", "username": "athlete"}
        self.assert_denied(api.https_fn.FunctionsErrorCode.PERMISSION_DENIED, setup, request(payload, "participant"))
        self.assert_denied(api.https_fn.FunctionsErrorCode.INVALID_ARGUMENT, setup, request({**payload, "pin": ""}))
        self.assertEqual(set(self.store.data), {"admins/owner"})

    def test_owner_sets_a_chosen_password_and_rotates_it_without_email(self):
        first, second = "7272", "ñ ! "
        username = "fixture"
        self.assertEqual(self.set_up_account(username, displayName="Athlete", pin=first), {"username": username})
        self.sign_in(username, first)
        uid = self.mint.call_args.args[0]
        self.assertEqual(self.set_up_account(username, uid=uid, pin=second), {"username": username})
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED, self.sign_in, username, first)
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED, self.sign_in, username, second.strip())
        self.sign_in(username, second)
        self.assertEqual(self.mint.call_args.args[0], uid)
        self.assertNotIn(second, repr(self.store.data))

    def test_member_chooses_a_new_pin_with_their_current_credential(self):
        credential = self.set_up_account()
        username, original = credential["username"], credential["pin"]
        self.sign_in(username, original)
        uid = self.mint.call_args.args[0]
        change = unwrap(api.change_account_pin)
        next_pin = "🙂"
        payload = {"currentPin": original, "newPin": next_pin}
        self.assert_denied(api.https_fn.FunctionsErrorCode.PERMISSION_DENIED, change,
                           request({**payload, "currentPin": "Invalid-Password"}, uid))
        self.assertEqual(change(request(payload, uid)), {"changed": True})
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED, self.sign_in, username, original)
        self.sign_in(username, next_pin)
        self.assertNotIn(next_pin, repr(self.store.data))

    def test_generator_rejects_repeats_sequences_and_username_digits(self):
        with patch.object(api.secrets, "randbelow", side_effect=[
            111111111111, 123123123123, 123456789012, 210987654321,
            324895607182, 281706598423, 4185639702,
        ]):
            self.assertEqual(api._generate_pin("member-324895-607182"), "004185639702")

    def test_attempt_limit_is_shared_across_clients_and_expires(self):
        credential = self.set_up_account()
        login = self.store.data[f"pin_logins/{api._digest('athlete')}"]
        uid = login["uid"]
        denied = api.https_fn.FunctionsErrorCode.UNAUTHENTICATED
        for attempt in range(api.SHORT_LIMIT):
            self.assert_denied(denied, self.sign_in, " ATHLETE ", "111111111111", device=str(attempt))
        self.assertEqual(login["attempts"], api.SHORT_LIMIT)
        deadline = login["attempts_until"]
        self.assert_denied(denied, self.sign_in, **credential)
        self.assert_denied(api.https_fn.FunctionsErrorCode.PERMISSION_DENIED, unwrap(api.change_account_pin),
                           request({"currentPin": credential["pin"]}, uid))
        self.assertEqual(login["attempts_until"], deadline)
        self.mint.assert_not_called()

        with patch.object(api, "datetime", wraps=datetime) as clock:
            clock.now.return_value = deadline
            self.assertEqual(self.sign_in(**credential), {"token": "synthetic-token"})
        self.assertEqual(login["attempts"], 0)
        self.assertNotIn("attempts_until", login)
        self.assertEqual(len(login["pin_failures"]), api.SHORT_LIMIT)

    def test_daily_limit_survives_short_windows_and_owner_can_recover(self):
        credential = self.set_up_account()
        login_path = f"pin_logins/{api._digest('athlete')}"
        uid = self.store.data[login_path]["uid"]
        denied = api.https_fn.FunctionsErrorCode.UNAUTHENTICATED
        start = datetime.now(timezone.utc)
        with patch.object(api, "datetime", wraps=datetime) as clock:
            for attempt in range(api.DAILY_LIMIT):
                clock.now.return_value = start + (attempt // api.SHORT_LIMIT) * api.SHORT_WINDOW
                self.assert_denied(denied, self.sign_in, "athlete", "111111111111")
            clock.now.return_value = start + timedelta(hours=1)
            self.assert_denied(denied, self.sign_in, **credential)
            self.mint.assert_not_called()

            clock.now.return_value = start + api.DAILY_WINDOW
            self.assertEqual(self.sign_in(**credential), {"token": "synthetic-token"})

            clock.now.return_value = start + timedelta(days=2)
            for _ in range(api.SHORT_LIMIT):
                self.assert_denied(denied, self.sign_in, "athlete", "111111111111")
            self.assert_denied(denied, self.sign_in, **credential)
            rotated = self.set_up_account(uid=uid)
            self.assertEqual(self.sign_in(**rotated), {"token": "synthetic-token"})
            self.mint.assert_called_with(uid, {"pin_login": True})

    def test_pin_change_requires_the_account_and_current_pin(self):
        credential = self.set_up_account()
        uid = self.store.data[f"pin_logins/{api._digest('athlete')}"]["uid"]
        change = unwrap(api.change_account_pin)
        payload = {"currentPin": credential["pin"]}
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED, change,
                           SimpleNamespace(auth=None, data=payload))
        self.assert_denied(api.https_fn.FunctionsErrorCode.INVALID_ARGUMENT, change,
                           request({**payload, "newPin": ""}, uid))
        self.assert_denied(api.https_fn.FunctionsErrorCode.PERMISSION_DENIED, change,
                           request({"currentPin": "111111111111"}, uid))
        new_pin = change(request(payload, uid))["pin"]
        self.assertRegex(new_pin, r"^[0-9]{12}$")
        self.assert_denied(api.https_fn.FunctionsErrorCode.UNAUTHENTICATED, self.sign_in, **credential)
        self.assertEqual(self.sign_in("athlete", new_pin), {"token": "synthetic-token"})


if __name__ == "__main__":
    unittest.main()
