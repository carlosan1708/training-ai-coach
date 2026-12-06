# SPDX-License-Identifier: LicenseRef-Training-AI-Coach-Proprietary
"""Username and credential access for approved participants."""
import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone

from firebase_admin import auth, firestore as fs
from firebase_functions import https_fn

from lib.access import require_approved, require_owner
from lib.qa_runtime import qa_runtime_options

PIN_LENGTH = 12
PIN_VERSION = 1
SHORT_WINDOW = timedelta(minutes=15)
DAILY_WINDOW = timedelta(days=1)
SHORT_LIMIT = 5
DAILY_LIMIT = 15


def _digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _pin_hash(pin, salt):
    return hashlib.scrypt(pin.encode("utf-8"), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()


def _error(code, message):
    raise https_fn.HttpsError(code, message)


def _username(data):
    data = data if isinstance(data, dict) else {}
    raw_username = data.get("username")
    username = raw_username.strip().casefold() if isinstance(raw_username, str) else ""
    if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]{0,39}", username):
        _error(https_fn.FunctionsErrorCode.INVALID_ARGUMENT, "Check the username.")
    return username


def _valid_pin(pin):
    if not isinstance(pin, str):
        return False
    if pin.isdecimal():
        return pin.isascii() and len(pin) == PIN_LENGTH
    return 8 <= len(pin) <= 128 and pin.isprintable() and bool(pin.strip())


def _generate_pin(username, previous_pin=None):
    digits = re.sub(r"[^0-9]", "", username)
    while True:
        pin = f"{secrets.randbelow(10 ** PIN_LENGTH):0{PIN_LENGTH}d}"
        if pin == previous_pin or pin in digits or pin[::-1] in digits:
            continue
        if re.fullmatch(r"([0-9]{1,6})\1+", pin):
            continue
        if pin in "0123456789" * 3 or pin in "9876543210" * 3:
            continue
        return pin


def _pin_record(pin):
    salt = secrets.token_hex(16)
    return {"salt": salt, "pin_hash": _pin_hash(pin, salt), "pin_version": PIN_VERSION}


def _credential_matches_record(data, pin, device):
    if data.get("pin_version") == PIN_VERSION:
        return bool(_valid_pin(pin))
    return (data.get("pin_version") is None and isinstance(device, str)
            and re.fullmatch(r"[a-f0-9]{64}", device) and isinstance(pin, str)
            and re.fullmatch(r"[0-9]{4,12}", pin)
            and hmac.compare_digest(data.get("device") or "", _digest(device)))


def _verify_pin(transaction, login_ref, data, pin, now):
    failures = [at for at in data.get("pin_failures", []) if now - DAILY_WINDOW < at]
    until = data.get("attempts_until")
    attempts = data.get("attempts", 0) if until and now < until else 0
    if attempts >= SHORT_LIMIT or len(failures) >= DAILY_LIMIT:
        return False
    if hmac.compare_digest(data["pin_hash"], _pin_hash(pin, data["salt"])):
        return True
    transaction.update(login_ref, {
        "attempts": attempts + 1,
        "attempts_until": until if attempts else now + SHORT_WINDOW,
        "pin_failures": [*failures, now],
    })
    return False


@https_fn.on_call()
def set_up_pin_access(req):
    require_owner(req)
    username = _username(req.data)
    data = req.data
    manual_pin = "pin" in data
    if manual_pin and not _valid_pin(data["pin"]):
        _error(https_fn.FunctionsErrorCode.INVALID_ARGUMENT, "Choose a valid PIN or password.")
    requested_uid = str(data.get("uid") or "")
    name = str(data.get("displayName") or "").strip()
    if requested_uid and ("/" in requested_uid or len(requested_uid) > 128):
        _error(https_fn.FunctionsErrorCode.INVALID_ARGUMENT, "Invalid account.")
    if not requested_uid and not (1 <= len(name) <= 100):
        _error(https_fn.FunctionsErrorCode.INVALID_ARGUMENT, "Enter the person's name.")
    uid = requested_uid or "pin-" + secrets.token_hex(16)
    db = fs.client()
    handle = _digest(username)
    login_ref = db.document(f"pin_logins/{handle}")
    index_ref = db.document(f"pin_login_accounts/{uid}")
    status_ref = db.document(f"user_status/{uid}")
    pin = data["pin"] if manual_pin else _generate_pin(username)
    credential = _pin_record(pin)

    @fs.transactional
    def write(transaction):
        status = status_ref.get(transaction=transaction)
        owner = db.document(f"admins/{uid}").get(transaction=transaction)
        existing = login_ref.get(transaction=transaction)
        index = index_ref.get(transaction=transaction)
        if owner.exists or (requested_uid and (status.to_dict() or {}).get("status") != "approved"):
            _error(https_fn.FunctionsErrorCode.PERMISSION_DENIED, "PIN access is for approved participants.")
        if existing.exists and (existing.to_dict() or {}).get("uid") != uid:
            _error(https_fn.FunctionsErrorCode.ALREADY_EXISTS, "This username is already registered.")
        previous = (index.to_dict() or {}).get("handle")
        if previous and previous != handle:
            _error(https_fn.FunctionsErrorCode.FAILED_PRECONDITION, "The username for an existing PIN account is fixed.")
        if not requested_uid:
            transaction.create(status_ref, {
                "uid": uid, "status": "approved", "displayName": name, "email": "", "acquisition": "existing", "pin_username": username,
                "created_at": fs.SERVER_TIMESTAMP, "updated_at": fs.SERVER_TIMESTAMP,
            })
        else:
            transaction.update(status_ref, {"pin_username": username})
        transaction.set(index_ref, {"handle": handle})
        transaction.set(login_ref, {
            "uid": uid, **credential,
        })

    write(db.transaction())
    return {"username": username} if manual_pin else {"username": username, "pin": pin}


@https_fn.on_call(**(qa_runtime_options() or {"max_instances": 10}))
def sign_in_with_pin(req):
    username = _username(req.data)
    pin = req.data.get("pin")
    device = req.data.get("device")
    if not _valid_pin(pin) and not (isinstance(pin, str) and re.fullmatch(r"[0-9]{4,12}", pin)):
        _error(https_fn.FunctionsErrorCode.UNAUTHENTICATED, "Check the username and PIN.")
    db = fs.client()
    login_ref = db.document(f"pin_logins/{_digest(username)}")
    now = datetime.now(timezone.utc)

    @fs.transactional
    def authenticate(transaction):
        data = login_ref.get(transaction=transaction).to_dict() or {}
        if not _credential_matches_record(data, pin, device):
            return None
        uid = data["uid"]
        status = db.document(f"user_status/{uid}").get(transaction=transaction).to_dict() or {}
        owner = db.document(f"admins/{uid}").get(transaction=transaction)
        if status.get("status") != "approved" or owner.exists:
            return None
        if not _verify_pin(transaction, login_ref, data, pin, now):
            return None
        transaction.update(login_ref, {"attempts": 0, "attempts_until": fs.DELETE_FIELD})
        return uid

    uid = authenticate(db.transaction())
    if not uid:
        _error(https_fn.FunctionsErrorCode.UNAUTHENTICATED, "Check the username and PIN.")
    return {"token": auth.create_custom_token(uid, {"pin_login": True}).decode("utf-8")}


@https_fn.on_call()
def change_account_pin(req):
    uid = require_approved(req)
    payload = req.data if isinstance(req.data, dict) else {}
    old_pin = payload.get("currentPin")
    manual_pin = "newPin" in payload
    requested_pin = payload.get("newPin")
    if not isinstance(old_pin, str) or (manual_pin and (not _valid_pin(requested_pin) or requested_pin == old_pin)):
        _error(https_fn.FunctionsErrorCode.INVALID_ARGUMENT, "Choose a valid PIN or password that differs from your current one.")
    db = fs.client()
    now = datetime.now(timezone.utc)

    @fs.transactional
    def change(transaction):
        account = db.document(f"pin_login_accounts/{uid}").get(transaction=transaction).to_dict() or {}
        status = db.document(f"user_status/{uid}").get(transaction=transaction).to_dict() or {}
        username = status.get("pin_username") or ""
        if status.get("status") != "approved" or account.get("handle") != _digest(username):
            return None
        login_ref = db.document(f"pin_logins/{account['handle']}")
        login = login_ref.get(transaction=transaction).to_dict() or {}
        if login.get("uid") != uid or not _credential_matches_record(login, old_pin, payload.get("device")):
            return None
        if not _verify_pin(transaction, login_ref, login, old_pin, now):
            return None
        new_pin = requested_pin if manual_pin else _generate_pin(username, previous_pin=old_pin)
        transaction.update(login_ref, {**_pin_record(new_pin), "attempts": 0, "attempts_until": fs.DELETE_FIELD,
                                       "device": fs.DELETE_FIELD, "activation": fs.DELETE_FIELD,
                                       "activation_expires": fs.DELETE_FIELD})
        return new_pin

    new_pin = change(db.transaction())
    if not new_pin:
        _error(https_fn.FunctionsErrorCode.PERMISSION_DENIED, "Check the current PIN.")
    return {"changed": True} if manual_pin else {"pin": new_pin}
