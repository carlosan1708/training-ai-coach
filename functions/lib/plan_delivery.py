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


def deliver_plan(db, uid, data, generate):
    request_id = _request_id(data.get("request_id"))
    ref = db.document(f"users/{uid}/training_plan_drafts/current")

    @fs.transactional
    def finish(tx, status, **fields):
        current = ref.get(transaction=tx).to_dict() or {}
        if current.get("request_id") == request_id and current.get("status") != "closed":
            tx.set(ref, {"request_id": request_id, "status": status, **fields})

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
    except Exception as error:
        reason = error.details.get("reason") if isinstance(getattr(error, "details", None), dict) else None
        if reason not in ("PLAN_REQUIREMENTS", "QA_AI_PAUSED", "AI_WEEKLY_BUDGET"):
            reason = "PLAN_FAILED"
        try:
            finish(db.transaction(), "failed", reason=reason)
        except (GoogleAPIError, ValueError):
            print("Could not update plan failure status.")
        raise
    try:
        finish(db.transaction(), "ready", plan=plan, focus=focus, result=result)
    except (GoogleAPIError, ValueError):
        # Preserve direct delivery if the recovery channel is unavailable.
        print("Could not persist the generated plan for recovery.")
    return result
