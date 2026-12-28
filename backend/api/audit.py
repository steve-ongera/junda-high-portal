"""
System-wide audit trail: who did what, to which record, when, and from where.

Two layers, so nothing slips through:
  1. Model signals record every create / update / delete, with old and new values.
  2. The middleware records any other change request (bulk actions, refused or
     failed attempts) that layer 1 did not see.

Enable by adding "api.audit.AuditMiddleware" to MIDDLEWARE in settings.py.
"""
import json
import logging
import re
import uuid
from contextvars import ContextVar

from django.db import transaction
from django.db.models.signals import post_delete, post_save, pre_save

from . import models, utils

logger = logging.getLogger(__name__)

_context = ContextVar("audit_context", default=None)

SENSITIVE = re.compile(r"password|passwd|token|otp|secret|hash|refresh|access|(^|_)pin($|_)", re.I)
IGNORED_FIELDS = {"last_login", "updated_at"}
# logins are recorded from LoginAttemptLog; token refreshes are just noise
SKIP_PATHS = re.compile(r"(login|verify-otp|refresh)/?$")
CHANGE_METHODS = {"POST", "PUT", "PATCH", "DELETE"}
MAX_TEXT = 300
MAX_BODY = 100_000


# ---------------------------------------------------------------- who / where
def parse_user_agent(ua: str):
    """(device type, browser, operating system) from the User-Agent header."""
    ua = ua or ""
    if not ua:
        return "Unknown", "Unknown", "Unknown"

    if re.search(r"iPad|Tablet|Android(?!.*Mobile)", ua):
        device = "Tablet"
    elif re.search(r"Mobi|iPhone|Android", ua):
        device = "Mobile"
    elif re.search(r"Windows|Macintosh|Linux|CrOS", ua):
        device = "Desktop"
    else:
        device = "Other"  # scripts, Postman, bots

    browser = "Unknown"
    for name, pattern in (
        ("Edge", r"Edg(?:e|A|iOS)?/(\d+)"), ("Opera", r"(?:OPR|Opera)/(\d+)"),
        ("Samsung Internet", r"SamsungBrowser/(\d+)"), ("Firefox", r"(?:Firefox|FxiOS)/(\d+)"),
        ("Chrome", r"(?:Chrome|CriOS)/(\d+)"), ("Safari", r"Version/(\d+).*Safari"),
        ("Postman", r"PostmanRuntime/(\d+)"), ("curl", r"curl/(\d+)"), ("Python", r"python-\w+/(\d+)"),
    ):
        match = re.search(pattern, ua)
        if match:
            browser = f"{name} {match.group(1)}"
            break

    system = "Unknown"
    for name, pattern in (
        ("Android", r"Android"), ("iOS", r"iPhone|iPad|iPod"), ("Windows", r"Windows"),
        ("macOS", r"Macintosh"), ("ChromeOS", r"CrOS"), ("Linux", r"Linux"),
    ):
        if re.search(pattern, ua):
            system = name
            break
    return device, browser, system


def _request_details(request):
    ua = request.META.get("HTTP_USER_AGENT", "")
    device, browser, system = parse_user_agent(ua)
    try:
        ip = utils.get_client_ip(request) or None
    except Exception:
        ip = request.META.get("REMOTE_ADDR") or None
    return {
        "ip_address": ip, "device_type": device, "browser": browser, "os_name": system,
        "user_agent": ua[:MAX_TEXT], "method": request.method, "path": request.path[:MAX_TEXT],
    }


def _actor(user):
    if not user or not getattr(user, "is_authenticated", False):
        return {"user": None, "user_name": "", "user_role": ""}
    return {
        "user": user,
        "user_name": (user.get_full_name() or user.get_username())[:150],
        "user_role": getattr(user, "role", "") or "",
    }


def write(action, user=None, **fields):
    """Saves one entry. A logging problem must never break the action itself."""
    ctx = _context.get()
    if ctx is None:
        return
    try:
        request = ctx["request"]
        actor = _actor(user or getattr(request, "user", None))
        actor.update({k: fields.pop(k) for k in ("user_name",) if k in fields})
        with transaction.atomic():
            models.AuditLog.objects.create(
                action=action, request_id=ctx["id"], **actor, **_request_details(request), **fields
            )
    except Exception:
        logger.exception("Could not write the audit log")


# ---------------------------------------------------------------- record changes
def _clean(name, value):
    if value in (None, ""):
        return value
    if SENSITIVE.search(name):
        return "[hidden]"
    if isinstance(value, (bool, int, float)):
        return value
    text = json.dumps(value, default=str) if isinstance(value, (dict, list)) else str(value)
    return text if len(text) <= MAX_TEXT else text[:MAX_TEXT] + "..."


def _readable(field, value):
    """Shows the related record's name instead of its raw id."""
    if field.is_relation and value is not None:
        try:
            related = field.related_model._default_manager.filter(pk=value).first()
            if related is not None:
                return _label(related)
        except Exception:
            pass
    return value


def _label(instance):
    name = instance.__class__.__name__
    if "Token" in name:  # its text form could contain the token itself
        return f"{name} #{instance.pk}"
    try:
        return str(instance)[:200]
    except Exception:
        return f"{name} #{instance.pk}"


def _watched(sender):
    return (
        _context.get() is not None
        and sender._meta.app_label == models.AuditLog._meta.app_label
        and sender is not models.AuditLog
    )


def _snapshot(instance, deleted=False):
    changes = {}
    for f in instance._meta.concrete_fields:
        value = getattr(instance, f.attname, None)
        if f.primary_key or f.name in IGNORED_FIELDS or value in (None, ""):
            continue
        shown = _clean(f.name, _readable(f, value))
        changes[f.name] = [shown, None] if deleted else [None, shown]
    return changes


def _before_save(sender, instance, raw=False, **kwargs):
    if raw or not _watched(sender) or instance._state.adding:
        return
    try:
        instance._audit_old = sender._default_manager.filter(pk=instance.pk).values().first()
    except Exception:
        instance._audit_old = None


def _log_login(attempt):
    result = attempt.result
    if result in ("SUCCESS", "OTP_SUCCESS"):
        action = "LOGIN"
    elif result == "OTP_SENT":
        action = "ACTION"
    else:
        action = "LOGIN_FAILED"
    write(
        action, user=attempt.user if action == "LOGIN" else None,
        user_name=(attempt.user.get_full_name() if attempt.user else "") or attempt.username_attempted,
        model_name="Login", object_id=str(attempt.user_id or ""),
        object_repr=f"{attempt.username_attempted}: {attempt.get_result_display()}",
    )


def _after_save(sender, instance, created, raw=False, update_fields=None, **kwargs):
    if raw or not _watched(sender):
        return
    if sender is models.LoginAttemptLog:
        if created:
            _log_login(instance)
        return
    try:
        old = instance.__dict__.pop("_audit_old", None)
        if created:
            action, changes = "CREATE", _snapshot(instance)
        else:
            if old is None:
                return
            action, changes = "UPDATE", {}
            for f in instance._meta.concrete_fields:
                if f.name in IGNORED_FIELDS:
                    continue
                if update_fields is not None and f.name not in update_fields and f.attname not in update_fields:
                    continue
                before = old.get(f.attname)
                try:
                    after = f.to_python(getattr(instance, f.attname))
                except Exception:
                    after = getattr(instance, f.attname)
                if str(before) == str(after):
                    continue
                changes[f.name] = [_clean(f.name, _readable(f, before)), _clean(f.name, _readable(f, after))]
            if not changes:
                return
        write(action, model_name=str(sender._meta.verbose_name).title(), object_id=str(instance.pk),
              object_repr=_label(instance), changes=changes)
    except Exception:
        logger.exception("Could not record a change for the audit log")


def _after_delete(sender, instance, **kwargs):
    if not _watched(sender):
        return
    try:
        write("DELETE", model_name=str(sender._meta.verbose_name).title(), object_id=str(instance.pk),
              object_repr=_label(instance), changes=_snapshot(instance, deleted=True))
    except Exception:
        logger.exception("Could not record a deletion for the audit log")


pre_save.connect(_before_save, dispatch_uid="audit_pre_save")
post_save.connect(_after_save, dispatch_uid="audit_post_save")
post_delete.connect(_after_delete, dispatch_uid="audit_post_delete")


# ---------------------------------------------------------------- requests
def _sent_data(request):
    """What was sent with the request, with passwords and codes hidden."""
    try:
        if request.content_type != "application/json" or int(request.META.get("CONTENT_LENGTH") or 0) > MAX_BODY:
            return {}
        data = json.loads(request.body or b"{}")
        if not isinstance(data, dict):
            data = {"items": data}

        def scrub(name, value):
            if SENSITIVE.search(name):
                return "[hidden]"
            if isinstance(value, dict):
                return {k: scrub(k, v) for k, v in value.items()}
            if isinstance(value, list):
                return [scrub(name, v) for v in value[:50]]
            return value

        return {k: [None, _clean(k, scrub(k, v))] for k, v in data.items()}
    except Exception:
        return {}


class AuditMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        token = _context.set({"request": request, "id": uuid.uuid4()})
        try:
            changing = request.method in CHANGE_METHODS and not SKIP_PATHS.search(request.path)
            sent = _sent_data(request) if changing else {}  # read before the view consumes it
            response = self.get_response(request)
            if changing:
                self._record(request, response, sent)
            return response
        finally:
            _context.reset(token)

    def _record(self, request, response, sent):
        status = response.status_code
        # an expired session gets a 401 and is retried by the app; that is not an incident
        if status == 401 and request.META.get("HTTP_AUTHORIZATION"):
            return
        if status < 400 and models.AuditLog.objects.filter(request_id=_context.get()["id"]).exists():
            return
        view = getattr(getattr(request, "resolver_match", None), "func", None)
        model = getattr(getattr(getattr(view, "cls", None), "queryset", None), "model", None)
        action = "ACTION" if status < 400 else "DENIED" if status in (401, 403) else "FAILED"
        parts = [p for p in request.path.split("/") if p and p not in ("api", "v1")]
        write(action, status_code=status, changes=sent,
              model_name=str(model._meta.verbose_name).title() if model
              else (parts[0] if parts else "").replace("-", " ").replace("_", " ").title(),
              object_repr=f"{request.method} {'/'.join(parts)}"[:200])
