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
        patch.object(api, "require_owner", return_value="owner").start()
        patch.object(api, "require_approved", side_effect=lambda req: req.auth.uid).start()
        self.mint = patch.object(api.auth, "create_custom_token", return_value=b"synthetic-token").start()
        self.device = "a" * 64

    def test_pin_login_requires_an_activated_device_and_allows_changing_only_the_pin(self):
        config = unwrap(api.set_up_pin_access)(request({"displayName": "Test participant", "username": "7272", "pin": "7272"}))
        details = {"username": "7272", "pin": "7272", "device": self.device}
        with self.assertRaises(api.https_fn.HttpsError):
            unwrap(api.sign_in_with_pin)(request(details))
        self.assertEqual(unwrap(api.sign_in_with_pin)(request({**details, "activation": config["activation"]})), {"token": "synthetic-token"})
        uid, claims = self.mint.call_args.args
        self.assertEqual(claims, {"pin_login": True})
        self.assertEqual(self.store.data[f"user_status/{uid}"]["email"], "")
        with self.assertRaises(api.https_fn.HttpsError):
            unwrap(api.sign_in_with_pin)(request({**details, "device": "b" * 64, "activation": config["activation"]}))
        with self.assertRaises(api.https_fn.HttpsError):
            unwrap(api.change_account_pin)(request({"device": "b" * 64, "currentPin": "7272", "newPin": "1212"}, uid))
        self.assertEqual(unwrap(api.change_account_pin)(request({"device": self.device, "currentPin": "7272", "newPin": "1212"}, uid)), {"ok": True})
        with self.assertRaises(api.https_fn.HttpsError):
            unwrap(api.sign_in_with_pin)(request(details))
        self.assertEqual(unwrap(api.sign_in_with_pin)(request({**details, "pin": "1212"})), {"token": "synthetic-token"})
        with self.assertRaises(api.https_fn.HttpsError):
            unwrap(api.set_up_pin_access)(request({"uid": uid, "username": "new-name", "pin": "1212"}))

    def test_valid_device_is_rate_limited_and_an_admin_cannot_be_enrolled(self):
        self.store.data["admins/owner"] = {}
        self.store.data["user_status/owner"] = {"status": "approved"}
        with self.assertRaises(api.https_fn.HttpsError):
            unwrap(api.set_up_pin_access)(request({"uid": "owner", "username": "owner", "pin": "1111"}))
        config = unwrap(api.set_up_pin_access)(request({"displayName": "Test participant", "username": "test", "pin": "1111"}))
        details = {"username": "test", "device": self.device, "activation": config["activation"]}
        for _ in range(5):
            with self.assertRaises(api.https_fn.HttpsError):
                unwrap(api.sign_in_with_pin)(request({**details, "pin": "2222"}))
        with self.assertRaises(api.https_fn.HttpsError):
            unwrap(api.sign_in_with_pin)(request({**details, "pin": "1111"}))
        self.mint.assert_not_called()


if __name__ == "__main__":
    unittest.main()
