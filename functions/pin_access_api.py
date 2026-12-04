"""Device-bound PIN access for participants. Administrative access uses its existing identity."""
import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone

from firebase_admin import auth, firestore as fs
from firebase_functions import https_fn

from lib.access import require_approved, require_owner
from lib.qa_runtime import qa_runtime_options


def _digest(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def _pin_hash(pin, salt):
    return hashlib.scrypt(pin.encode("utf-8"), salt=bytes.fromhex(salt), n=16384, r=8, p=1).hex()


def _error(code, message):
    raise https_fn.HttpsError(code, message)


def _credentials(data):
    data = data if isinstance(data, dict) else {}
    username = str(data.get("username") or "").strip().casefold()
    pin = str(data.get("pin") or "")
    if not re.fullmatch(r"[a-z0-9][a-z0-9_.-]{0,39}", username) or not _valid_pin(pin):
        _error(https_fn.FunctionsErrorCode.INVALID_ARGUMENT, "Check the username and PIN.")
    return username, pin


def _valid_pin(pin):
    return isinstance(pin, str) and re.fullmatch(r"[0-9]{4,12}", pin)


def _verify_pin(transaction, login_ref, data, pin, now):
    until = data.get("attempts_until")
    attempts = data.get("attempts", 0) if until and now < until else 0
    if attempts >= 5:
        return False
    if hmac.compare_digest(data["pin_hash"], _pin_hash(pin, data["salt"])):
        return True
    transaction.update(login_ref, {
        "attempts": attempts + 1, "attempts_until": until if attempts else now + timedelta(minutes=15),
    })
    return False


@https_fn.on_call()
def set_up_pin_access(req):
    require_owner(req)
    username, pin = _credentials(req.data)
    data = req.data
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
    salt = secrets.token_hex(16)
    activation = secrets.token_urlsafe(32)
    now = datetime.now(timezone.utc)
    pin_hash = _pin_hash(pin, salt)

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
            "uid": uid, "salt": salt, "pin_hash": pin_hash, "activation": _digest(activation),
            "activation_expires": now + timedelta(days=7),
        })

    write(db.transaction())
    return {"username": username, "activation": activation}


@https_fn.on_call(**(qa_runtime_options() or {"max_instances": 10}))
def sign_in_with_pin(req):
    username, pin = _credentials(req.data)
    device = str(req.data.get("device") or "")
    activation = str(req.data.get("activation") or "")
    if not re.fullmatch(r"[a-f0-9]{64}", device) or (activation and not re.fullmatch(r"[-_a-zA-Z0-9]{43}", activation)):
        _error(https_fn.FunctionsErrorCode.UNAUTHENTICATED, "Check the username, PIN and activated device.")
    db = fs.client()
    login_ref = db.document(f"pin_logins/{_digest(username)}")
    now = datetime.now(timezone.utc)
    device_hash = _digest(device)

    @fs.transactional
    def authenticate(transaction):
        data = login_ref.get(transaction=transaction).to_dict() or {}
        if not data:
            return None
        enrolled = hmac.compare_digest(data.get("device") or "", device_hash)
        activates = bool(activation and data.get("activation_expires") and now < data["activation_expires"]
                         and hmac.compare_digest(data.get("activation") or "", _digest(activation)))
        if not (enrolled or activates):
            return None
        uid = data["uid"]
        status = db.document(f"user_status/{uid}").get(transaction=transaction).to_dict() or {}
        owner = db.document(f"admins/{uid}").get(transaction=transaction)
        if status.get("status") != "approved" or owner.exists:
            return None
        if not _verify_pin(transaction, login_ref, data, pin, now):
            return None
        transaction.update(login_ref, {"attempts": 0, "device": device_hash, "activation": fs.DELETE_FIELD})
        return uid

    uid = authenticate(db.transaction())
    if not uid:
        _error(https_fn.FunctionsErrorCode.UNAUTHENTICATED, "Check the username, PIN and activated device.")
    return {"token": auth.create_custom_token(uid, {"pin_login": True}).decode("utf-8")}


@https_fn.on_call()
def change_account_pin(req):
    uid = require_approved(req)
    payload = req.data if isinstance(req.data, dict) else {}
    old_pin, new_pin = payload.get("currentPin"), payload.get("newPin")
    device = str(payload.get("device") or "")
    if not _valid_pin(old_pin) or not _valid_pin(new_pin) or not re.fullmatch(r"[a-f0-9]{64}", device):
        _error(https_fn.FunctionsErrorCode.INVALID_ARGUMENT, "Check the PIN and activated device.")
    db = fs.client()
    now = datetime.now(timezone.utc)
    device_hash = _digest(device)

    @fs.transactional
    def change(transaction):
        account = db.document(f"pin_login_accounts/{uid}").get(transaction=transaction).to_dict() or {}
        if not account.get("handle"):
            return False
        login_ref = db.document(f"pin_logins/{account['handle']}")
        login = login_ref.get(transaction=transaction).to_dict() or {}
        if login.get("uid") != uid or not hmac.compare_digest(login.get("device") or "", device_hash):
            return False
        if not _verify_pin(transaction, login_ref, login, old_pin, now):
            return False
        salt = secrets.token_hex(16)
        transaction.update(login_ref, {"salt": salt, "pin_hash": _pin_hash(new_pin, salt), "attempts": 0})
        return True

    if not change(db.transaction()):
        _error(https_fn.FunctionsErrorCode.PERMISSION_DENIED, "Check the current PIN and activated device.")
    return {"ok": True}
