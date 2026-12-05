# SPDX-License-Identifier: LicenseRef-Training-AI-Coach-Proprietary
"""Per-account weekly OpenAI spending ceiling, in integer billionths of a dollar."""

from datetime import datetime, timedelta, timezone
from uuid import uuid4

from firebase_admin import firestore as fs
from firebase_functions import https_fn

WEEKLY_LIMIT = 5_000_000_000
COSTA_RICA = timezone(timedelta(hours=-6), "America/Costa_Rica")
PRICE_TABLE = {
    # Standard Terra pricing. Use the input cache-write rate for the upper bound.
    # https://developers.openai.com/api/docs/models/gpt-5.6-terra
    "gpt-5.6-terra": ((2_500, 12_000), (5_000, 18_000)),
}


def week_start(at):
    day = at.astimezone(COSTA_RICA).date()
    return (day - timedelta(days=day.weekday())).isoformat()


def cost_ceiling(model, input_tokens, output_tokens):
    if model not in PRICE_TABLE:
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.FAILED_PRECONDITION,
                                  "The configured AI model has no reviewed pricing.")
    if any(type(count) is not int or count < 0 for count in (input_tokens, output_tokens)):
        raise ValueError("Invalid provider token counts.")
    regular, long_context = PRICE_TABLE[model]
    input_rate, output_rate = long_context if input_tokens > 272_000 else regular
    return input_tokens * input_rate + output_tokens * output_rate


def reserve(uid, amount, *, now=None):
    period = week_start(now or datetime.now(timezone.utc))
    request_id = uuid4().hex
    try:
        db = fs.client()
        ref = db.document(f"ai_weekly_budgets/{uid}")

        @fs.transactional
        def debit(transaction):
            data = ref.get(transaction=transaction).to_dict() or {}
            stored_week = data.get("week", "")
            if stored_week > period:
                raise https_fn.HttpsError(https_fn.FunctionsErrorCode.UNAVAILABLE,
                                          "The weekly AI spending window changed. Try again.")
            if stored_week != period:
                data = {}
            charged = data.get("charged", 0)
            pending = data.get("pending", {})
            if request_id in pending:
                return
            if charged + amount > WEEKLY_LIMIT:
                raise https_fn.HttpsError(https_fn.FunctionsErrorCode.RESOURCE_EXHAUSTED,
                                          "Weekly AI spending limit reached.",
                                          details={"reason": "AI_WEEKLY_BUDGET"})
            transaction.set(ref, {"week": period, "charged": charged + amount,
                                  "pending": {**pending, request_id: amount}})

        debit(db.transaction())
    except https_fn.HttpsError:
        raise
    except Exception:
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.UNAVAILABLE,
                                  "Weekly AI spending could not be verified.") from None

    return db, ref, period, request_id


def settle(reservation, actual):
    db, ref, period, request_id = reservation
    try:
        @fs.transactional
        def reconcile(transaction):
            data = ref.get(transaction=transaction).to_dict() or {}
            pending = data.get("pending", {})
            if data.get("week") != period or request_id not in pending:
                return
            maximum = pending[request_id]
            charge = maximum if actual is None else actual
            transaction.set(ref, {"week": period, "charged": data["charged"] - maximum + charge,
                                  "pending": {key: value for key, value in pending.items() if key != request_id}})

        reconcile(db.transaction())
    except Exception:
        # The original reservation remains charged when reconciliation is unavailable.
        print("Weekly AI spending could not be reconciled.")
