"""One private, recoverable generation per account. No routine is created here."""

import re
from datetime import datetime, timedelta, timezone

from firebase_admin import firestore as fs
from firebase_functions import https_fn
from google.api_core.exceptions import GoogleAPIError

from lib.training_plan import validate_plan_preferences


def _request_id(value):
    if not isinstance(value, str) or not re.fullmatch(r"[a-zA-Z0-9_-]{20,64}", value):
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.INVALID_ARGUMENT, "Invalid draft identifier.")
    return value


def _cancelled():
    return https_fn.HttpsError(https_fn.FunctionsErrorCode.CANCELLED, "Plan generation cancelled.")


def _check_expiry(current):
    expiry = current.get("expires_at")
    if not isinstance(expiry, datetime) or expiry <= datetime.now(timezone.utc):
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.DEADLINE_EXCEEDED,
                                  "The plan generation window expired.")


def check_plan_active(db, uid, request_id):
    """Do not start more model work after cancellation or supersession."""
    if request_id is None:
        return
    current = db.document(f"users/{uid}/training_plan_drafts/current").get().to_dict() or {}
    if current.get("request_id") != request_id or current.get("status") != "processing":
        raise _cancelled()
    _check_expiry(current)


def deliver_plan(db, uid, data, generate):
    request_id = _request_id(data.get("request_id"))
    ref = db.document(f"users/{uid}/training_plan_drafts/current")
    cancellations = db.document(f"users/{uid}/training_plan_drafts/cancellations")

    @fs.transactional
    def cancel(tx):
        # A fast tap can reach the server before the original request. Retain
        # only bounded opaque IDs, never discard a different request's draft.
        current = ref.get(transaction=tx).to_dict() or {}
        ids = (cancellations.get(transaction=tx).to_dict() or {}).get("ids", [])
        if request_id not in ids:
            tx.set(cancellations, {"ids": [*ids[-15:], request_id]})
        if current.get("request_id") == request_id:
            tx.set(ref, {"request_id": request_id, "status": "closed"})

    if data.get("cancel_generation") is True:
        cancel(db.transaction())
        return {"cancelled": True}

    @fs.transactional
    def finish(tx, status, **fields):
        current = ref.get(transaction=tx).to_dict() or {}
        if current.get("request_id") == request_id and current.get("status") != "closed":
            if status == "ready":
                if current.get("status") != "processing":
                    return False
                _check_expiry(current)
            tx.set(ref, {"request_id": request_id, "status": status, **fields})
            return True
        return False

    if data.get("dismiss_draft") is True:
        finish(db.transaction(), "closed")
        return {"dismissed": True}

    try:
        plan = validate_plan_preferences(data.get("plan"))
    except ValueError as exc:
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.INVALID_ARGUMENT, str(exc)) from exc

    now = datetime.now(timezone.utc)
    focus = (data.get("focus") or "").strip()[:250]

    @fs.transactional
    def begin(tx):
        current = ref.get(transaction=tx).to_dict() or {}
        if request_id in (cancellations.get(transaction=tx).to_dict() or {}).get("ids", []):
            raise _cancelled()
        if current.get("request_id") == request_id:
            if current.get("status") == "ready":
                return current["result"]
            raise https_fn.HttpsError(https_fn.FunctionsErrorCode.ALREADY_EXISTS, "Draft already requested.")
        if current.get("status") == "processing" and current["expires_at"] > now:
            raise https_fn.HttpsError(https_fn.FunctionsErrorCode.ALREADY_EXISTS, "A plan is being generated.",
                                      details={"reason": "PLAN_PENDING"})
        tx.set(ref, {"request_id": request_id, "status": "processing", "plan": plan, "focus": focus,
                     "expires_at": now + timedelta(minutes=10)})

    cached = begin(db.transaction())
    if cached:
        return cached
    try:
        result = generate()
        try:
            if not finish(db.transaction(), "ready", plan=plan, focus=focus, result=result):
                raise _cancelled()
        except (GoogleAPIError, ValueError):
            # Preserve direct delivery if the recovery channel is unavailable.
            print("Could not persist the generated plan for recovery.")
    except Exception as error:
        reason = error.details.get("reason") if isinstance(getattr(error, "details", None), dict) else None
        if reason not in ("PLAN_REQUIREMENTS", "QA_AI_PAUSED", "AI_WEEKLY_BUDGET"):
            reason = "PLAN_FAILED"
        try:
            finish(db.transaction(), "failed", reason=reason)
        except (GoogleAPIError, ValueError):
            print("Could not update plan failure status.")
        raise
    return result
