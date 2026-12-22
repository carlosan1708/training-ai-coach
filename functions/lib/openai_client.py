"""Responses API adapter. Production authenticates exclusively through GCP WIF.

No API key, uploaded OpenAI file, conversation, or response state is persisted.
The SDK owns short-lived token exchange/refresh; application code never logs tokens.
"""

import base64
import json
import os
import uuid
from time import monotonic
from contextvars import ContextVar
from contextlib import contextmanager
from functools import lru_cache

from firebase_functions import https_fn
from firebase_functions.params import StringParam
from langchain_core.messages import AIMessage
from lib import provider_budget
from lib.qa_ai_gate import enforce_qa_ai_lease
from lib.qa_manual_chat import clear_manual_chat_scope, consume_manual_chat_permit

AI_RUNTIME_SERVICE_ACCOUNT = StringParam("AI_RUNTIME_SERVICE_ACCOUNT", default="")
OPENAI_IDENTITY_PROVIDER_ID = StringParam("OPENAI_IDENTITY_PROVIDER_ID", default="")
OPENAI_SERVICE_ACCOUNT_ID = StringParam("OPENAI_SERVICE_ACCOUNT_ID", default="")
OPENAI_AUDIENCE = StringParam("OPENAI_AUDIENCE", default="https://api.openai.com/v1")
OPENAI_GENERAL_MODEL = StringParam("OPENAI_GENERAL_MODEL", default="gpt-5.6-terra")
OPENAI_ANALYSIS_MODEL = StringParam("OPENAI_ANALYSIS_MODEL", default="gpt-5.6-terra")

MAX_FILE_BYTES = 10 * 1024 * 1024
IMAGE_MIME_TYPES = {"image/jpeg", "image/png", "image/webp", "image/gif"}
_AI_USER = ContextVar("ai_user", default=None)


def set_ai_user(uid):
    clear_manual_chat_scope()
    _AI_USER.set(uid)
    return uid


@contextmanager
def ai_user_scope(uid):
    clear_manual_chat_scope()
    token = _AI_USER.set(uid)
    try:
        yield
    finally:
        clear_manual_chat_scope()
        _AI_USER.reset(token)


def _record_ai(success):
    uid = _AI_USER.get()
    if not uid:
        return
    try:
        from usage_api import safe_record_usage
        safe_record_usage(uid, "ai_succeeded" if success else "ai_failed", uuid.uuid4().hex)
    except Exception:
        pass  # Usage collection never blocks coaching.


def _param(param):
    return str(param.value or "").strip()


def mock_enabled():
    """Explicit emulators/isolated QA only; production always requires real WIF."""
    enabled = os.environ.get("AI_MOCK_ENABLED", "").lower() in {"1", "true"}
    if not enabled:
        return False
    emulator = os.environ.get("FUNCTIONS_EMULATOR", "").lower() == "true"
    emulator = emulator or bool(os.environ.get("FIRESTORE_EMULATOR_HOST"))
    project = os.environ.get("GCLOUD_PROJECT") or os.environ.get("GOOGLE_CLOUD_PROJECT", "")
    qa_project = os.environ.get("QA_FIREBASE_PROJECT_ID", "")
    explicit_qa = (os.environ.get("APP_ENV") == "qa" and qa_project and project == qa_project
                   and project != "ai-training-coach-6880b")
    if not (emulator or explicit_qa):
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.FAILED_PRECONDITION,
                                 "Mock AI is restricted to emulators or the explicitly isolated QA project.")
    return True


@lru_cache(maxsize=1)
def get_client():
    identity_provider = _param(OPENAI_IDENTITY_PROVIDER_ID)
    service_account = _param(OPENAI_SERVICE_ACCOUNT_ID)
    audience = _param(OPENAI_AUDIENCE)
    if not identity_provider or not service_account or not audience:
        raise https_fn.HttpsError(
            https_fn.FunctionsErrorCode.FAILED_PRECONDITION,
            "OpenAI workload identity is not configured. Set OPENAI_IDENTITY_PROVIDER_ID, "
            "OPENAI_SERVICE_ACCOUNT_ID, OPENAI_AUDIENCE and the AI runtime service account.",
        )
    try:
        from openai import OpenAI
        from openai.auth import gcp_id_token_provider
    except ImportError as error:
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.FAILED_PRECONDITION,
                                 "Install an OpenAI Python SDK with workload identity support.") from error
    # Supplying api_key, an arbitrary base URL, or a client credential fallback is
    # deliberately unsupported. This client always uses OpenAI's official origin.
    return OpenAI(
        base_url="https://api.openai.com/v1",
        workload_identity={"identity_provider_id": identity_provider,
                           "service_account_id": service_account,
                           "provider": gcp_id_token_provider(audience=audience)},
        timeout=75.0,
        # One budget reservation covers one metered generation attempt.
        max_retries=0,
    )


def file_content(data: bytes, mime_type: str, filename="report.pdf"):
    if not data or len(data) > MAX_FILE_BYTES:
        raise ValueError("Choose a file no larger than 10 MB.")
    encoded = base64.b64encode(data).decode("ascii")
    if mime_type == "application/pdf":
        if not data.lstrip().startswith(b"%PDF-"):
            raise ValueError("The file does not contain a valid PDF header.")
        return {"type": "input_file", "filename": filename,
                "file_data": f"data:application/pdf;base64,{encoded}"}
    if mime_type not in IMAGE_MIME_TYPES:
        raise ValueError("Use a PDF, JPEG, PNG, WebP, or GIF report.")
    signatures = {"image/jpeg": data.startswith(b"\xff\xd8\xff"),
                  "image/png": data.startswith(b"\x89PNG\r\n\x1a\n"),
                  "image/webp": data.startswith(b"RIFF") and data[8:12] == b"WEBP",
                  "image/gif": data.startswith((b"GIF87a", b"GIF89a"))}
    if not signatures[mime_type]:
        raise ValueError("The file content does not match its image type.")
    return {"type": "input_image", "image_url": f"data:{mime_type};base64,{encoded}", "detail": "high"}


def _messages(messages):
    converted = []
    for message in messages:
        role = {"human": "user", "ai": "assistant", "system": "developer"}.get(
            getattr(message, "type", "human"), "user")
        content = getattr(message, "content", message)
        if isinstance(content, str):
            converted.append({"role": role, "content": content})
            continue
        blocks = []
        for block in content:
            if isinstance(block, str):
                blocks.append({"type": "input_text", "text": block})
            elif block.get("type") in {"text", "input_text"}:
                blocks.append({"type": "input_text", "text": block.get("text", "")})
            elif block.get("type") == "image_url":
                url = block.get("image_url", {})
                url = url.get("url", "") if isinstance(url, dict) else url
                if not url.startswith("data:"):
                    raise ValueError("Only inline owned file data is supported.")
                header, encoded = url.split(",", 1)
                mime_type = header.split(";", 1)[0].split(":", 1)[1]
                try:
                    raw = base64.b64decode(encoded, validate=True)
                except (ValueError, TypeError) as error:
                    raise ValueError("The image data is invalid.") from error
                blocks.append(file_content(raw, mime_type))
            elif block.get("type") in {"input_image", "input_file"}:
                blocks.append(block)
        converted.append({"role": role, "content": blocks})
    return converted


def _routine_fixture_exercise(focus):
    from lib.exercise_focus import requested_area

    return {
        "upper chest": "Incline Dumbbell Bench Press", "lower chest": "Decline Dumbbell Bench Press",
        "chest": "Bodyweight Push-Up", "shoulders": "Dumbbell Shoulder Press", "back": "Seated Cable Row",
        "hamstrings": "Leg Curl", "glutes": "Glute Bridge", "biceps": "Hammer Curl", "triceps": "Cable Pushdown",
    }.get(requested_area(focus), "Bodyweight Squat")


def _mock_response(inputs):
    text = "\n".join(item.get("content", "") if isinstance(item.get("content"), str) else
                     "\n".join(block.get("text", "") for block in item.get("content", []) if isinstance(block, dict))
                     for item in inputs)
    if "Classify this health coaching message" in text:
        return "general"
    if "Extract all exercise data" in text:
        return "[]"
    if "Extract ALL data from this body composition report" in text:
        return json.dumps({"source_app": "Synthetic QA scale", "weight_kg": 80,
                           "summary": "Synthetic QA report fixture; not a real extracted measurement."})
    if text.startswith("Create one reviewable weekly strength and fitness plan."):
        prefix = "This plan's inputs override profile training goal and availability: "
        settings = next(line.removeprefix(prefix) for line in reversed(text.splitlines()) if line.startswith(prefix))
        from lib.training_plan import time_example, weekly_priorities
        preferences = json.loads(settings)
        count = preferences["days_per_week"]
        minutes = preferences.get("target_minutes", preferences["minutes_per_session"])
        bodybuilding = preferences["goal"] == "muscle_gain" and count >= 3
        bounded = preferences.get("minimum_minutes") == 60 and preferences["minutes_per_session"] == 80
        size, sets, rest, _ = time_example(min(minutes, 40) if bodybuilding else minutes)
        if bounded:
            size = 6
        def fixture_reps(day, index):
            # All targets stay within the estimator's 30-second minimum.
            if preferences["goal"] != "muscle_gain":
                return 10
            return (5 + day // 3, 8 + day % 3, 10)[index % 3]
        spanish = text.endswith("in Spanish.")
        focus_prefix = "Optional focus and notes: "
        focus_line = next((line.removeprefix(focus_prefix) for line in text.splitlines() if line.startswith(focus_prefix)), '[""]')
        focus = json.loads(focus_line)[0]
        priorities = weekly_priorities(focus)
        primary = ["Side Lateral Raise" if area == "shoulders" else _routine_fixture_exercise(area)
                   for area in priorities]
        pool = [*(primary or [_routine_fixture_exercise(focus)]), "Bodyweight Squat", "Seated Cable Row",
                "Pushups", "Glute Bridge", "Reverse Lunge", "Calf Raise", "Dumbbell Curl",
                "Step Up", "Side Lunge", "Wall Pushup", "Cable Crossover"]
        # Synthetic weeks must also respect consecutive-day recovery.
        movements = list(dict.fromkeys(pool))[:size]
        alternate = [name for name in [
            "Goblet Squat", "Bent Over Barbell Row", "Machine Bench Press", "Dumbbell Shoulder Press",
            "Romanian Deadlift", "Face Pull", "Triceps Pushdown", "Leg Extensions", "Dumbbell Shrug",
            "Seated Machine Row", "External Rotation with Cable", "Lying Leg Curls"] if name not in movements][:size]
        last = ["Leg Press", "Lat Pulldown", "Dumbbell Floor Press", "Hip Thrust", "Thigh Abductor",
                "Seated Leg Curl", "Arnold Dumbbell Press", "Hammer Curls", "Cable Rear Delt Fly", "Wrist Curl"][:size]
        def day_movements(day):
            if bodybuilding and count in (3, 5, 6) and priorities == ("chest", "shoulders"):
                push = [*primary, "Incline Dumbbell Press", "Dumbbell Shoulder Press", "Triceps Pushdown", "Cable Crunch"]
                pull = ["Seated Cable Row", "Lat Pulldown", "Face Pull", "Barbell Curl", "Dumbbell Shrug", "Reverse Fly"]
                legs = ["Goblet Squat", "Romanian Deadlift", "Leg Press", "Leg Curl", "Calf Raise", "Hip Thrust"]
                upper = [*primary, *pull[:2], "Incline Dumbbell Press", "Barbell Curl"]
                full = [*primary, pull[0], legs[0], legs[3], "Cable Crunch"]
                other = [legs[1], pull[1], push[2], legs[2], pull[3], legs[4]]
                split = {3: [full, other, full], 5: [upper, legs, push, pull, legs], 6: [push, pull, legs] * 2}
                return split[count][day - 1][:size]
            if day == 7:
                return last
            group = movements if day % 2 else alternate
            return [*group[:-1], "Cable Crunch"] if day in (1, 4) and size >= 6 else group
        def fixture_exercise(name, day, i):
            if not bounded:
                return {"name": name, "sets": sets, "reps": fixture_reps(day, i), "weight_kg": 0, "rest_sec": rest}
            from lib.exercise_focus import exercise_focus
            compound = exercise_focus({"name": name}).pattern in {
                "vertical pull", "horizontal pull", "vertical press", "horizontal press", "incline press",
                "knee-dominant compound", "hip hinge", "hip extension"}
            return {"name": name, "sets": 4 if i < 2 else 3, "weight_kg": None,
                    "reps": 6 + (day + i) % 5 if compound else 15 + (day + i) % 4,
                    "rest_sec": (225 if i < 2 else 195) if compound else 120}

        return json.dumps({"name": "Plan de prueba" if spanish else "Synthetic training plan",
                           "days": [{"name": f"{'Día' if spanish else 'Day'} {day}",
                                     "exercises": [fixture_exercise(name, day, i)
                                                   for i, name in enumerate(day_movements(day))]}
                                    for day in range(1, count + 1)]})
    if "Design ONE workout" in text:
        focus = text.partition("Requested focus: ")[2].partition("\n")[0]
        return json.dumps({"name": "Synthetic QA workout", "description": "Synthetic QA fixture.",
                           "exercises": [{"name": _routine_fixture_exercise(focus), "sets": 2, "reps": 8,
                                          "weight_kg": 0, "rest_sec": 30}]})
    if text.startswith(("Suggest ONE exercise substitution", "Suggest up to 2 distinct exercise substitutions",
                        "Suggest up to 3 distinct exercise substitutions")):
        from lib.exercise_focus import exercise_focus
        from lib.exercise_substitution import validate_substitution_request, validate_substitution_candidate
        try:
            request, _ = json.JSONDecoder().raw_decode(text.split("Original exercise and requested reason:", 1)[1].lstrip())
            request = validate_substitution_request(request)
            source = request["exercise"]
            alternatives = []
            focus = exercise_focus(source)
            names = {
                "upper chest": ("Incline Dumbbell Bench Press", "Incline Machine Chest Press", "Low-to-High Cable Fly"),
                "lower chest": ("Decline Dumbbell Bench Press", "Decline Barbell Bench Press"),
                "chest": ("Dumbbell Bench Press", "Push-Up", "Dumbbell Floor Press"),
                "shoulders": ("Dumbbell Shoulder Press", "Arnold Press"),
                "back": ("Seated Cable Row", "Dumbbell Row", "Lat Pulldown"),
                "hamstrings": ("Romanian Deadlift", "Leg Curl"),
                "glutes": ("Hip Thrust", "Glute Bridge"),
                "biceps": ("Hammer Curl", "Dumbbell Curl"),
                "triceps": ("Cable Pushdown", "Triceps Extension"),
            }.get(focus.region or focus.muscle, ("Reverse Lunge", "Bodyweight Squat", "Step-Up", "Split Squat"))
            for name in names:
                try:
                    fixture = validate_substitution_candidate({
                        "substitution": {"name": name, "sets": source["sets"], "reps": source["reps"],
                                         "weight_kg": 0, "rest_sec": source["rest_sec"],
                                         "notes": "Synthetic QA fixture; choose a comfortable starting load."},
                        "reason": "Synthetic QA exercise alternative; no real coaching assessment was performed.",
                    }, source)
                except ValueError:
                    continue
                alternatives.append(fixture)
                if len(alternatives) == request["count"]:
                    break
            if request["count"] > 1:
                return json.dumps({"alternatives": alternatives})
            return json.dumps(alternatives[0] if alternatives else {"substitution": None})
        except (ValueError, IndexError, TypeError):
            pass
        return json.dumps({"substitution": None})
    if "planning TODAY's session" in text:
        routine = []
        try:
            routine, _ = json.JSONDecoder().raw_decode(text.split("Routine template:", 1)[1].lstrip())
        except (ValueError, IndexError):
            pass
        return json.dumps({"insight": "Synthetic QA session plan; original targets retained.",
                           "exercises": [{"name": item.get("name"), "sets": item.get("sets", 2), "reps": item.get("reps", 8),
                                          "weight_kg": item.get("weight_kg", 0), "change": "hold", "note": "Synthetic QA fixture"} for item in routine]})
    if "writing their weekly report" in text:
        return json.dumps({"headline": "Synthetic QA weekly review", "summary": "Synthetic QA narrative; see calculated statistics.",
                           "wins": [], "focus_next_week": ["Keep tracking your training."]})
    if "Analyse this photo of a meal" in text:
        return json.dumps({"name": "Synthetic QA meal", "items": [{"name": "Synthetic QA item", "portion": "fixture", "calories": 100}],
                           "total_calories": 100, "confidence": "low"})
    if "Extract ALL meal plan data" in text:
        return json.dumps({"plan_name": "Synthetic QA meal plan", "dietary_type": "maintenance", "meals": [],
                           "summary": "Synthetic QA fixture; no real nutrition extraction."})
    return "Synthetic QA coach response. Keep recording your training and measurements to review progress."


def respond(inputs, *, task="general", schema=None, schema_name="coach_output", max_output_tokens=None, deadline=None):
    if deadline is not None:
        _remaining_timeout(deadline, 300)
    if mock_enabled():
        if schema is not None:
            raise https_fn.HttpsError(https_fn.FunctionsErrorCode.FAILED_PRECONDITION,
                                     "This structured AI operation needs an explicit synthetic fixture.")
        return _mock_response(inputs)
    # Central gate covers all callables, graph nodes and automatic workers.
    # Rejected requests never initialize WIF or contact the model provider.
    uid = _AI_USER.get()
    if not consume_manual_chat_permit(uid, task):
        enforce_qa_ai_lease(uid, task)
    if not uid:
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.FAILED_PRECONDITION,
                                  "The AI request has no authenticated account.")
    model = _param(OPENAI_ANALYSIS_MODEL if task in {"extraction", "progress"} else OPENAI_GENERAL_MODEL)
    provider_budget.cost_ceiling(model, 0, 0)
    args = {"model": model, "input": inputs, "store": False,
            "service_tier": "default",
            "max_output_tokens": max_output_tokens or (6000 if task == "extraction" else 2500)}
    if schema is not None:
        args["text"] = {"format": {"type": "json_schema", "name": schema_name,
                                   "schema": schema, "strict": True}}
    reservation = None
    charge = 0  # Release a reservation if we run out of time before submitting.
    try:
        responses = get_client().responses
        count_args = {key: args[key] for key in ("model", "input", "text") if key in args}
        if deadline is not None:
            count_args["timeout"] = _remaining_timeout(deadline, 20)
        counted = responses.input_tokens.count(**count_args).input_tokens
        # Allow for provider-side framing that is only visible in final usage.
        maximum = provider_budget.cost_ceiling(model, counted + 512, args["max_output_tokens"])
        if deadline is not None:
            _remaining_timeout(deadline, 300)
        reservation = provider_budget.reserve(uid, maximum)
        if deadline is not None:
            # A slow reservation can consume the last seconds of a shared plan deadline.
            args["timeout"] = _remaining_timeout(deadline, 300)
        charge = None  # Once submitted, conservatively account for an unknown result.
        response = responses.create(**args)
        usage = getattr(response, "usage", None)
        if usage is not None:
            charge = provider_budget.cost_ceiling(model, usage.input_tokens, usage.output_tokens)
    except https_fn.HttpsError:
        if reservation:
            _record_ai(False)
        raise
    except Exception as error:
        _record_ai(False)
        status = getattr(error, "status_code", None)
        code = (https_fn.FunctionsErrorCode.RESOURCE_EXHAUSTED if status == 429 else
                https_fn.FunctionsErrorCode.FAILED_PRECONDITION if status in {401, 403, 404} else
                https_fn.FunctionsErrorCode.UNAVAILABLE)
        message = ("OpenAI quota is unavailable. Try again later." if status == 429 else
                   "OpenAI workload identity or configured model is unavailable. Check server configuration."
                   if status in {401, 403, 404} else "The AI service is temporarily unavailable. Please retry.")
        raise https_fn.HttpsError(code, message) from error
    finally:
        if reservation:
            provider_budget.settle(reservation, charge)
    if getattr(response, "status", "completed") != "completed":
        _record_ai(False)
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.UNAVAILABLE,
                                 "The AI response was incomplete. Try a smaller document or retry.")
    output = getattr(response, "output_text", "")
    if not output:
        _record_ai(False)
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.INVALID_ARGUMENT,
                                 "The AI could not process this content. Try clearer input.")
    if schema is not None:
        try:
            parsed = json.loads(output)
        except (json.JSONDecodeError, TypeError) as error:
            _record_ai(False)
            raise https_fn.HttpsError(https_fn.FunctionsErrorCode.UNAVAILABLE,
                                     "The AI returned an invalid response. Please retry.") from error
        _record_ai(True)
        return parsed
    _record_ai(True)
    return output


def _remaining_timeout(deadline, limit):
    remaining = deadline - monotonic()
    if remaining < 10:
        raise https_fn.HttpsError(https_fn.FunctionsErrorCode.DEADLINE_EXCEEDED,
                                  "The generation time limit was reached.")
    return min(limit, remaining)


class ResponsesChatAdapter:
    """Small LangGraph bridge; no LangChain provider SDK is required."""

    def __init__(self, task="general", *, max_output_tokens=None, deadline=None):
        self.task = task
        self.max_output_tokens = max_output_tokens
        self.deadline = deadline

    def invoke(self, messages):
        return AIMessage(content=respond(_messages(messages), task=self.task, max_output_tokens=self.max_output_tokens,
                                         deadline=self.deadline))

    def invoke_structured(self, messages, schema, schema_name):
        if mock_enabled():
            return {"reply": self.invoke(messages).content, "memory_updates": []}
        return respond(_messages(messages), task=self.task, schema=schema, schema_name=schema_name)


def make_llm(task="general", *, max_output_tokens=None, deadline=None):
    return ResponsesChatAdapter(task, max_output_tokens=max_output_tokens, deadline=deadline)
