"""
Service layer - business rules live here, NOT in views/serializers.
Views should stay thin: parse request -> call a service -> return response.
"""
from __future__ import annotations
import base64
import calendar
import io
import random
import time
from collections import defaultdict, namedtuple
from datetime import timedelta
from decimal import Decimal
from itertools import cycle
from decimal import Decimal, InvalidOperation, ROUND_FLOOR, ROUND_HALF_UP
from datetime import date


import qrcode
import requests
from django.conf import settings
from django.core import signing
from django.core.mail import EmailMultiAlternatives, send_mail
from django.core.signing import BadSignature, SignatureExpired, TimestampSigner
from django.db import transaction
from django.db.models import Avg, Count, F, Q, Sum
from django.utils import timezone
from django.utils.crypto import get_random_string
from rest_framework_simplejwt.tokens import RefreshToken
from django.db.models.functions import Length

from . import models, payment_methods, serializers, utils

_signer = TimestampSigner(salt="2fa-login-challenge")






# ---------------------------------------------------------------------------
# ADMISSION NUMBERS
# ---------------------------------------------------------------------------
def generate_admission_no(year: int) -> str:
    """
    Generates a sequential admission number, e.g. 2673, 2674, 2675.

    Admission numbers are independent of User.id (UUID) and are
    sequential across all years.

    The `year` argument is retained for backwards compatibility
    but does not affect the sequence.

    Format:
        Plain sequential number (no "ADM" prefix, no zero-padding)
    """

    last = (
        models.StudentProfile.objects
        .filter(admission_no__regex=r"^\d+$")
        .order_by("-admission_no")
        .first()
    )

    next_seq = 1

    if last:
        try:
            next_seq = int(last.admission_no) + 1
        except (ValueError, TypeError):
            pass

    return str(next_seq)


# ---------------------------------------------------------------------------
# SELF-SERVICE PROFILE UPDATES
# ---------------------------------------------------------------------------
def update_profile(user: models.User, data: dict) -> models.User:
    """
    Applies a self-service profile edit. Only ever touches:
      - User: email, phone_number, national_id
      - StudentProfile (if the user is a student): gender, date_of_birth
    Never touches username, role, admission_no, or names - those stay
    admin-controlled so identity/records can't be self-edited.
    """
    user_fields = [f for f in ("email", "phone_number", "national_id") if f in data]
    if user_fields:
        for field in user_fields:
            setattr(user, field, data[field])
        user.save(update_fields=user_fields)

    student_profile = getattr(user, "student_profile", None)
    if student_profile:
        student_fields = [f for f in ("gender", "date_of_birth") if f in data]
        if student_fields:
            for field in student_fields:
                setattr(student_profile, field, data[field])
            student_profile.save(update_fields=student_fields)

    return user


# ---------------------------------------------------------------------------
# AUTH / LOGIN - tokens, lockout, OTP (2FA), password reset
# ---------------------------------------------------------------------------
def issue_tokens_for_user(user):
    refresh = RefreshToken.for_user(user)
    refresh["role"] = user.role
    return {
        "access": str(refresh.access_token),
        "refresh": str(refresh),
        "user": serializers.UserSerializer(user).data,
    }


def make_challenge_token(user):
    return _signer.sign(str(user.id))


def read_challenge_token(token):
    """Returns the user id (a UUID string), or None if the token is missing/expired/tampered."""
    try:
        return _signer.unsign(token, max_age=settings.OTP_EXPIRY_MINUTES * 60)
    except (BadSignature, SignatureExpired):
        return None


def validate_login_username(username):
    """Blocks the "giant garbage string" case before it ever touches the database."""
    if not username or len(username) > utils.USERNAME_MAX_LENGTH or not utils.USERNAME_PATTERN.match(username):
        raise ValueError("Invalid username format.")
    return username


def register_failed_login(user, ip_address, result):
    """Logs a failed attempt and locks the account at the limit. Returns True if it just locked."""
    models.LoginAttemptLog.objects.create(
        username_attempted=user.username, user=user, ip_address=ip_address, result=result
    )

    # An expired lock starts a fresh count
    if user.locked_until and user.locked_until <= timezone.now():
        user.failed_login_attempts = 0
        user.locked_until = None

    user.failed_login_attempts += 1
    user.last_failed_login_at = timezone.now()
    locked_now = False

    if user.failed_login_attempts >= settings.ACCOUNT_LOCKOUT_MAX_ATTEMPTS:
        user.locked_until = timezone.now() + timedelta(minutes=settings.ACCOUNT_LOCKOUT_DURATION_MINUTES)
        locked_now = True

    user.save(update_fields=["failed_login_attempts", "last_failed_login_at", "locked_until"])

    if locked_now:
        models.LoginAttemptLog.objects.create(
            username_attempted=user.username, user=user, ip_address=ip_address,
            result=models.LoginAttemptLog.Result.ACCOUNT_LOCKED,
        )
        notify_admins_account_locked(user)
    elif user.failed_login_attempts == settings.ACCOUNT_LOCKOUT_MAX_ATTEMPTS - 1:
        notify_admins_suspicious_activity(user)

    return locked_now


def reset_failed_logins(user):
    if user.failed_login_attempts or user.locked_until:
        user.failed_login_attempts = 0
        user.locked_until = None
        user.save(update_fields=["failed_login_attempts", "locked_until"])


def unlock_user(user):
    user.failed_login_attempts = 0
    user.locked_until = None
    user.save(update_fields=["failed_login_attempts", "locked_until"])


def generate_and_send_otp(user):
    code = f"{random.randint(0, 999999):06d}"
    user.otp_code = code
    user.otp_expires_at = timezone.now() + timedelta(minutes=settings.OTP_EXPIRY_MINUTES)
    user.save(update_fields=["otp_code", "otp_expires_at"])

    if settings.DEBUG:
        # Dev convenience only - never do this in production.
        print(f"[DEV OTP] {user.username} -> {code}")
    else:
        _dispatch_otp(user, code)

    models.LoginAttemptLog.objects.create(
        username_attempted=user.username, user=user, result=models.LoginAttemptLog.Result.OTP_SENT
    )
    return code


def _dispatch_otp(user, code):
    """Sends the 2FA code by email. SMS gateway can be plugged in for users with no email."""
    if not user.email:
        # else: plug in your SMS gateway (Africa's Talking / Twilio) using user.phone_number
        return

    minutes = settings.OTP_EXPIRY_MINUTES
    name = user.first_name or user.username

    subject = "Your Junda High School login code"
    text = (
        f"Hello {name},\n\n"
        f"Your verification code is {code}.\n"
        f"It expires in {minutes} minutes.\n\n"
        f"If you did not try to log in, please ignore this email "
        f"and contact the school IT office.\n\n"
        f"Junda High School"
    )
    html = (
        f"<p>Hello {name},</p>"
        f"<p>Your verification code is <strong>{code}</strong>.<br>"
        f"It expires in {minutes} minutes.</p>"
        f"<p>If you did not try to log in, please ignore this email "
        f"and contact the school IT office.</p>"
        f"<p>Junda High School</p>"
    )

    msg = EmailMultiAlternatives(
        subject=subject,
        body=text,
        from_email=None,                                  # uses DEFAULT_FROM_EMAIL
        to=[user.email],
        reply_to=["info@jundahighschool.com"],            # change to a mailbox you really monitor
        headers={"Auto-Submitted": "auto-generated"},
    )
    msg.attach_alternative(html, "text/html")
    msg.send(fail_silently=False)



def verify_otp(user, submitted_code, ip_address):
    submitted_code = (submitted_code or "").strip()

    if not user.otp_code or not user.otp_expires_at or timezone.now() > user.otp_expires_at:
        register_failed_login(user, ip_address, models.LoginAttemptLog.Result.OTP_FAILED)
        return False
    if submitted_code != user.otp_code.strip():
        register_failed_login(user, ip_address, models.LoginAttemptLog.Result.OTP_FAILED)
        return False

    user.otp_code = None
    user.otp_expires_at = None
    user.save(update_fields=["otp_code", "otp_expires_at"])
    models.LoginAttemptLog.objects.create(
        username_attempted=user.username, user=user, ip_address=ip_address,
        result=models.LoginAttemptLog.Result.OTP_SUCCESS,
    )
    return True


def _notify_admins(subject, body):
    """Reuses the existing Communication/notification system to alert every active Admin."""
    admin_ids = models.User.objects.filter(role=models.User.Role.ADMIN, is_active_staff=True)
    if not admin_ids.exists():
        return
    comm = models.Communication.objects.create(
        sender=None,
        subject=subject,
        body=body,
        category=models.Communication.Category.GENERAL,
        audience_type=models.Communication.AudienceType.ROLE,
        target_roles=[models.User.Role.ADMIN],
        include_students=False,
        include_guardians=False,
        send_in_app=True,
        send_sms=False,
        send_email=False,
    )
    send_communication(comm)  # existing function - resolves audience + dispatches


def notify_admins_suspicious_activity(user):
    _notify_admins(
        subject=f"Repeated failed login: {user.get_full_name() or user.username}",
        body=(
            f"{user.username} ({user.get_role_display()}) has {user.failed_login_attempts} failed login "
            f"attempt(s) at {timezone.now():%Y-%m-%d %H:%M}. One more failure will lock this account."
        ),
    )


def notify_admins_account_locked(user):
    _notify_admins(
        subject=f"Account locked: {user.get_full_name() or user.username}",
        body=(
            f"{user.username} ({user.get_role_display()}) was locked after "
            f"{user.failed_login_attempts} failed login attempts. Unlock it from User Accounts "
            f"if this was the legitimate user."
        ),
    )


# ---------------------------------------------------------------------------
# PASSWORD MANAGEMENT (students)
# ---------------------------------------------------------------------------
def reset_student_password(student: models.StudentProfile, new_password: str = None) -> str:
    """
    Resets a student's login password.

    If new_password is omitted/blank, resets back to the same simple
    default used on admission - "password123" (see
    StudentEnrollSerializer.create()). This makes the same function double
    as a plain "forgot password" reset with no extra endpoint needed.

    Returns the password that was actually set, so the caller (the admin
    UI) can display it once for the admin to share with the student.
    """
    password = new_password or "password123"
    student.user.set_password(password)
    student.user.save(update_fields=["password"])
    return password


def generate_password_reset_token(student_user):
    token = get_random_string(48)
    student_user.password_reset_token = token
    student_user.password_reset_expires_at = timezone.now() + timedelta(
        minutes=settings.PASSWORD_RESET_TOKEN_EXPIRY_MINUTES
    )
    student_user.save(update_fields=["password_reset_token", "password_reset_expires_at"])
    return token


def send_password_reset_link(student_user, token):
    link = f"{settings.FRONTEND_URL}/reset-password/{token}"
    if settings.DEBUG:
        print(f"[DEV RESET LINK] {student_user.username} -> {link}")
        return
    guardian_link = models.ParentStudentLink.objects.filter(
        student__user=student_user
    ).select_related("parent__user").first()
    recipient_email = student_user.email or (guardian_link.parent.user.email if guardian_link else None)
    if recipient_email:
        send_mail(
            subject="Password reset request",
            message=f"A password reset was requested for admission number "
                     f"{student_user.student_profile.admission_no}. "
                     f"Use this link within {settings.PASSWORD_RESET_TOKEN_EXPIRY_MINUTES} minutes: {link}\n\n"
                     f"If you didn't request this, ignore this message.",
            from_email=None,
            recipient_list=[recipient_email],
        )


# ---------------------------------------------------------------------------
# SUBJECT SELECTION VALIDATION
# ---------------------------------------------------------------------------
def validate_subject_selection(
    grade_level: models.GradeLevel,
    subject_ids: list[int],
    pathway_id: int | None = None,
    track_id: int | None = None,
):
    grade_subjects = models.GradeSubject.objects.filter(grade_level=grade_level).select_related("subject")
    compulsory_ids = {gs.subject_id for gs in grade_subjects if gs.is_compulsory}
    optional_ids = {gs.subject_id for gs in grade_subjects if not gs.is_compulsory}
    valid_ids = compulsory_ids | optional_ids

    chosen = set(subject_ids)
    invalid = chosen - valid_ids
    if invalid:
        raise ValueError(f"Subjects not offered at {grade_level}: {invalid}")

    missing_compulsory = compulsory_ids - chosen
    if missing_compulsory:
        raise ValueError(f"Missing compulsory subjects: {missing_compulsory}")

    chosen_optional = chosen & optional_ids
    rule = getattr(grade_level, "selection_rule", None)

    # ---- CBC single-pathway check ----
    if rule and rule.requires_pathway:
        if not pathway_id:
            raise ValueError("Please choose a pathway (STEM / Social Sciences / Arts & Sports Science) first.")
        pathway = models.Pathway.objects.filter(pk=pathway_id, is_active=True).first()
        if not pathway:
            raise ValueError("Invalid or inactive pathway selected.")
        mismatched = models.Subject.objects.filter(id__in=chosen_optional).exclude(
            Q(pathway=pathway) | Q(pathway__isnull=True)
        )
        if mismatched.exists():
            raise ValueError(f"All optional subjects must belong to the {pathway.name} pathway you selected.")

    # ---- 8-4-4 group/track check ----
    if models.SelectionTrack.objects.filter(grade_level=grade_level, is_active=True).exists():
        if not track_id:
            raise ValueError("Please choose an elective track first (e.g. Technical + Humanities, or Triple Science).")
        track = models.SelectionTrack.objects.filter(
            pk=track_id, grade_level=grade_level, is_active=True
        ).prefetch_related("group_rules__group").first()
        if not track:
            raise ValueError("Invalid track for this grade.")

        allowed_group_ids = {r.group_id for r in track.group_rules.all()}
        chosen_subjects = models.Subject.objects.filter(id__in=chosen_optional).select_related("elective_group")

        # Any optional subject with a group must belong to a group this track allows.
        stray = [
            s.name for s in chosen_subjects
            if s.elective_group_id and s.elective_group_id not in allowed_group_ids
        ]
        if stray:
            raise ValueError(f"These subjects don't belong to the '{track.name}' track: {', '.join(stray)}")

        for tgr in track.group_rules.all():
            count = sum(1 for s in chosen_subjects if s.elective_group_id == tgr.group_id)
            if count < tgr.min_choose:
                raise ValueError(f"Choose at least {tgr.min_choose} {tgr.group.name} subject(s).")
            if count > tgr.max_choose:
                raise ValueError(f"Choose at most {tgr.max_choose} {tgr.group.name} subject(s).")

    if rule:
        if len(chosen_optional) < rule.min_optional_subjects:
            raise ValueError(f"Must select at least {rule.min_optional_subjects} optional subject(s).")
        if len(chosen_optional) > rule.max_optional_subjects:
            raise ValueError(f"May select at most {rule.max_optional_subjects} optional subject(s).")
        total = len(chosen)
        if not (rule.min_total_subjects <= total <= rule.max_total_subjects):
            raise ValueError(f"Total subjects must be between {rule.min_total_subjects} and {rule.max_total_subjects}.")

    return models.Subject.objects.filter(id__in=chosen)


@transaction.atomic
def set_student_subjects(enrollment, subject_ids, pathway_id=None, track_id=None, allow_relock=False):
    """
    allow_relock=True bypasses the lock - reserved for Admin/Teacher calls.
    A regular student self-service call must leave this False: once a
    student has submitted their subject selection, subjects_locked_at is
    set and every subsequent student-initiated call is rejected until an
    admin clears it via EnrollmentViewSet.unlock_subjects.
    """
    if enrollment.subjects_locked_at and not allow_relock:
        raise ValueError(
            "Your subject selection has already been submitted and locked. "
            "Contact the school office if you need to make changes."
        )

    subjects = validate_subject_selection(enrollment.classroom.grade_level, subject_ids, pathway_id, track_id)
    models.StudentSubjectSelection.objects.filter(enrollment=enrollment).delete()
    models.StudentSubjectSelection.objects.bulk_create(
        [models.StudentSubjectSelection(enrollment=enrollment, subject=s) for s in subjects]
    )

    update_fields = []
    if pathway_id:
        enrollment.pathway_id = pathway_id
        update_fields.append("pathway")
    if track_id:
        enrollment.selection_track_id = track_id
        update_fields.append("selection_track")
    if not enrollment.subjects_locked_at:
        enrollment.subjects_locked_at = timezone.now()
        update_fields.append("subjects_locked_at")
    if update_fields:
        enrollment.save(update_fields=update_fields)

    return subjects


# ---------------------------------------------------------------------------
# GRADING (with fallback to a standard high-school scale)
# ---------------------------------------------------------------------------
GradeResult = namedtuple("GradeResult", ["grade_letter", "points", "remark"])

# Standard KCSE-style 12-point scale — used ONLY when the school hasn't
# configured a GradingScale for this curriculum/subject yet, so a report
# card never shows a blank grade just because Grading Scales isn't set up.
_DEFAULT_GRADING_SCALE = [
    (80, 100,   "A",  12, "Excellent"),
    (75, 79.99, "A-", 11, "Very Good"),
    (70, 74.99, "B+", 10, "Very Good"),
    (65, 69.99, "B",  9,  "Good"),
    (60, 64.99, "B-", 8,  "Good"),
    (55, 59.99, "C+", 7,  "Average"),
    (50, 54.99, "C",  6,  "Average"),
    (45, 49.99, "C-", 5,  "Below Average"),
    (40, 44.99, "D+", 4,  "Below Average"),
    (35, 39.99, "D",  3,  "Weak"),
    (30, 34.99, "D-", 2,  "Weak"),
    (0,  29.99, "E",  1,  "Needs Improvement"),
]


def round_mark(value) -> float:
    """
    School rounding rule for a mark / mean (used everywhere marks are shown or graded,
    so the admin report card, the student portal and the verification QR always agree):

      1. round to 1 decimal place (74.44 -> 74.4)
      2. if the decimal part is .5 or more, go UP to the next whole number
         (74.5 -> 75.0, 74.7 -> 75.0, 79.96 -> 80.0)

    So 74.4 stays 74.4, but 74.5 becomes 75.0.
    """
    d = Decimal(str(value)).quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    whole = d.to_integral_value(rounding=ROUND_FLOOR)
    if d - whole >= Decimal("0.5"):
        d = whole + 1
    return float(d)


# CBC: four performance levels up to Grade 6, eight from Grade 7 (KNEC junior school scale)
_CBC_4_LEVELS = [
    (75, 100,   "EE", 4, "Exceeding Expectation"),
    (50, 74.99, "ME", 3, "Meeting Expectation"),
    (25, 49.99, "AE", 2, "Approaching Expectation"),
    (0,  24.99, "BE", 1, "Below Expectation"),
]
_CBC_8_LEVELS = [
    (90, 100,   "EE1", 8, "Exceeding Expectation"),
    (75, 89.99, "EE2", 7, "Exceeding Expectation"),
    (58, 74.99, "ME1", 6, "Meeting Expectation"),
    (41, 57.99, "ME2", 5, "Meeting Expectation"),
    (31, 40.99, "AE1", 4, "Approaching Expectation"),
    (21, 30.99, "AE2", 3, "Approaching Expectation"),
    (11, 20.99, "BE1", 2, "Below Expectation"),
    (0,  10.99, "BE2", 1, "Below Expectation"),
]


def cbc_default_bands(grade_level):
    senior = grade_level is not None and grade_level.education_level in ("JSS", "SSS")
    return _CBC_8_LEVELS if senior else _CBC_4_LEVELS


def default_grade_for_percentage(percentage) -> GradeResult:
    pct = float(percentage)
    for lo, hi, letter, points, remark in _DEFAULT_GRADING_SCALE:
        if lo <= pct <= hi:
            return GradeResult(letter, Decimal(points), remark)
    return GradeResult("E", Decimal(1), "Needs Improvement")


# ===========================================================================
# BLOCK A - custom scheme resolution
# ===========================================================================
_GRADING_CACHE = {}
_GRADING_CACHE_TTL = 30  # seconds; also cleared immediately on publish (same process)


def clear_grading_cache():
    _GRADING_CACHE.clear()


def _cached(key, loader):
    hit = _GRADING_CACHE.get(key)
    now = time.monotonic()
    if hit and now - hit[0] < _GRADING_CACHE_TTL:
        return hit[1]
    value = loader()
    _GRADING_CACHE[key] = (now, value)
    return value


def find_grading_scheme(curriculum_type, grade_level, subject, term):
    """
    Most specific PUBLISHED scheme in force for `term`, as (scheme, bands) or None.
    "In force" = effective_from_term started on/before this term; the newest
    effective term wins, then the highest version.
    Specificity: class+subject > class > subject > curriculum default.
    """

    def load():
        scopes = []
        if grade_level and subject:
            scopes.append({"grade_level": grade_level, "subject": subject})
        if grade_level:
            scopes.append({"grade_level": grade_level, "subject__isnull": True})
        if subject:
            scopes.append({"grade_level__isnull": True, "subject": subject})
        scopes.append({"grade_level__isnull": True, "subject__isnull": True})

        for scope in scopes:
            scheme = (
                models.GradingScheme.objects.filter(
                    curriculum_type=curriculum_type,
                    status=models.GradingScheme.Status.PUBLISHED,
                    effective_from_term__start_date__lte=term.start_date,
                    **scope,
                )
                .order_by("-effective_from_term__start_date", "-version")
                .first()
            )
            if scheme:
                return scheme, list(scheme.bands.order_by("-min_percentage"))
        return None

    key = (
        "scheme", curriculum_type,
        grade_level.id if grade_level else None, subject.id if subject else None, term.id,
    )
    return _cached(key, load)


def grade_from_custom_scheme(curriculum_type, percentage, subject=None, grade_level=None, term=None):
    """GradeResult from an Exam-Officer scheme, or None if none applies (-> legacy behaviour)."""
    term = term or _cached(("current_term",), lambda: models.Term.objects.filter(is_current=True).first())
    if term is None:
        return None
    found = find_grading_scheme(curriculum_type, grade_level, subject, term)
    if not found:
        return None
    _scheme, bands = found
    pct = Decimal(str(percentage))
    for band in bands:                       # sorted high -> low; first band the score reaches
        if pct >= band.min_percentage:
            return GradeResult(band.grade_letter, band.points, band.remark)
    return None


# ===========================================================================
# BLOCK B - replacement grade_for_percentage
# ===========================================================================
def grade_for_percentage(
    curriculum_type: str,
    percentage: Decimal,
    subject: models.Subject = None,
    grade_level: models.GradeLevel = None,
    term: models.Term = None,
):
    """
    Order of precedence:
      1. Exam Officer GradingScheme in force for `term` (new)
      2. school's legacy GradingScale            (unchanged)
      3. standard KCSE-style scale               (unchanged)
    `term` = the term of the exam being graded. Omit it only for "right now" views.
    """
    custom = grade_from_custom_scheme(curriculum_type, percentage, subject, grade_level, term)
    if custom:
        return custom

    qs = models.GradingScale.objects.filter(
        curriculum_type=curriculum_type,
        min_percentage__lte=percentage,
        max_percentage__gte=percentage,
    )
    specific = qs.filter(subject=subject).first() if subject else None
    scale = specific or qs.filter(subject__isnull=True).first()
    if scale:
        return scale
    if curriculum_type == models.CurriculumType.CBC:
        for lo, _hi, letter, points, remark in cbc_default_bands(grade_level):
            if float(percentage) >= lo:
                return GradeResult(letter, Decimal(points), remark)
    return default_grade_for_percentage(percentage)


def _band_dict(min_p, max_p, letter, points, remark):
    return {
        "min": float(min_p), "max": float(max_p), "grade": letter,
        "points": float(points), "remark": remark or "",
    }


def get_grading_scale_info(curriculum_type, grade_level, term, subjects=None):
    """
    The grading scale that was ACTUALLY used for `term`, so it can be printed
    on report cards / result sheets. Same precedence as grade_for_percentage:
    custom scheme -> legacy GradingScale -> built-in default.
    `subject_scales` lists only subjects that use a DIFFERENT scheme.
    """
    overall = find_grading_scheme(curriculum_type, grade_level, None, term)

    if overall:
        scheme, bands = overall
        info = {
            "source": "custom",
            "name": scheme.name,
            "version": scheme.version,
            "effective_from": str(scheme.effective_from_term),
            "bands": [
                _band_dict(b.min_percentage, b.max_percentage, b.grade_letter, b.points, b.remark)
                for b in bands
            ],
        }
    else:
        legacy = models.GradingScale.objects.filter(
            curriculum_type=curriculum_type, subject__isnull=True
        ).order_by("-min_percentage")
        if legacy.exists():
            info = {
                "source": "legacy", "name": "School grading scale", "version": None,
                "effective_from": None,
                "bands": [
                    _band_dict(g.min_percentage, g.max_percentage, g.grade_letter, g.points, g.remark)
                    for g in legacy
                ],
            }
        else:
            rows = (cbc_default_bands(grade_level) if curriculum_type == models.CurriculumType.CBC
                    else _DEFAULT_GRADING_SCALE)
            info = {
                "source": "default", "name": "Standard scale", "version": None,
                "effective_from": None,
                "bands": [_band_dict(lo, hi, l, p, r) for lo, hi, l, p, r in rows],
            }

    extras = []
    for subject in subjects or []:
        found = find_grading_scheme(curriculum_type, grade_level, subject, term)
        if found and (not overall or found[0].id != overall[0].id):
            scheme, bands = found
            extras.append({
                "subject": subject.name,
                "name": scheme.name,
                "version": scheme.version,
                "bands": [
                    _band_dict(b.min_percentage, b.max_percentage, b.grade_letter, b.points, b.remark)
                    for b in bands
                ],
            })
    info["subject_scales"] = extras
    return info


# ---------------------------------------------------------------------------
# REPORT CARD QR VERIFICATION (stateless — signed token, no DB row needed)
# ---------------------------------------------------------------------------
REPORT_CARD_TOKEN_SALT = "report-card-verify-v1"


def generate_report_card_token(enrollment_id: int, term_id: int, exam_id: int = None) -> str:
    return signing.dumps(
        {"enrollment_id": enrollment_id, "term_id": term_id, "exam_id": exam_id},
        salt=REPORT_CARD_TOKEN_SALT,
    )


def read_report_card_token(token: str):
    try:
        return signing.loads(token, salt=REPORT_CARD_TOKEN_SALT)
    except signing.BadSignature:
        return None


def generate_report_card_qr_base64(token: str) -> str:
    verify_url = f"{settings.FRONTEND_URL}/verify-report-card/{token}"
    img = qrcode.make(verify_url)
    buffer = io.BytesIO()
    img.save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode()


def get_report_card_verification(token: str) -> dict:
    """
    Recomputes the student's result LIVE - never trusts a stored snapshot -
    so if a mark is corrected after printing, an old report card's QR will
    show the discrepancy instead of falsely confirming stale figures.
    Deliberately excludes fee data - this endpoint is public.

    Two shapes, decided by the token:
      - token carries an exam_id  -> figures for THAT exam only, computed by
        get_student_exam_summary() so they match the printed report card
        exactly (total marks, average, points, grade, class/grade position).
      - token has no exam_id      -> the combined-term view (every exam in
        the term), with the END-OF-TERM ranking position as before.
    """
    payload = read_report_card_token(token)
    if not payload:
        return {"valid": False, "detail": "This QR code is invalid or has been tampered with."}

    enrollment = models.Enrollment.objects.select_related(
        "student__user", "classroom__grade_level", "classroom__stream", "classroom__academic_year"
    ).filter(pk=payload["enrollment_id"]).first()
    term = models.Term.objects.filter(pk=payload["term_id"]).first()
    if not enrollment or not term:
        return {"valid": False, "detail": "This report card no longer exists."}

    exam = None
    if payload.get("exam_id"):
        exam = models.Exam.objects.filter(pk=payload["exam_id"]).first()
        if not exam:
            # Don't silently fall back to a combined-term view for an
            # exam-specific report card whose exam has been deleted.
            return {"valid": False, "detail": "This report card no longer exists."}

    classroom = enrollment.classroom

    identity = {
        "valid": True,
        "student_name": enrollment.student.user.get_full_name(),
        "admission_no": enrollment.student.admission_no,
        "classroom": str(classroom),
        "academic_year": classroom.academic_year.year,
        "term": str(term),
        "exam": exam.name if exam else "All Exams (Combined)",
    }

    # ---------------------------------------------------------------
    # Exam-specific report card: same numbers the student's PDF shows
    # ---------------------------------------------------------------
    if exam:
        summary = get_student_exam_summary(enrollment, exam)
        return {
            **identity,
            "average_marks": summary["average"],
            "overall_grade": summary["overall_grade"],
            "total_marks": summary["total_marks"],
            "total_max": summary["total_max"],
            "total_points": summary["total_points"],
            "average_points": summary["average_points"],
            "class_position": summary["class_position"],
            "class_size": summary["class_size"],
            "grade_position": summary["grade_position"],
            "grade_size": summary["grade_size"],
        }

    # ---------------------------------------------------------------
    # Combined-term report card (no exam_id in the token)
    # ---------------------------------------------------------------
    def result_filter(**extra):
        return models.ExamResult.objects.filter(
            is_absent=False, marks_obtained__isnull=False, max_marks__gt=0,
            exam__term=term, **extra
        )

    offered_subject_ids = set(
        models.Subject.objects.filter(grade_subjects__grade_level=classroom.grade_level).values_list("id", flat=True)
    )
    scored_subject_ids = set(result_filter(enrollment=enrollment).values_list("subject_id", flat=True))
    subjects = models.Subject.objects.filter(id__in=(offered_subject_ids | scored_subject_ids))

    pct_values, points_values = [], []
    for subject in subjects:
        qs = result_filter(enrollment=enrollment, subject=subject)
        if qs.exists():
            total_pct = sum(float(r.marks_obtained) / float(r.max_marks) * 100 for r in qs)
            avg_pct = round_mark(total_pct / qs.count())
            grade = grade_for_percentage(
                classroom.grade_level.curriculum_type, Decimal(str(avg_pct)), subject,
                grade_level=classroom.grade_level, term=term,
            )
            pct_values.append(avg_pct)
            points_values.append(float(grade.points))

    has_marks = bool(pct_values)
    best7 = None
    if has_marks and uses_best7(classroom.grade_level):
        sat = {}
        for subject in subjects:
            qs = result_filter(enrollment=enrollment, subject=subject)
            if qs.exists():
                sat[subject.id] = round_mark(
                    sum(float(r.marks_obtained) / float(r.max_marks) * 100 for r in qs) / qs.count()
                )
        best7 = score_best7(classroom.grade_level, term, sat, {s.id: s for s in subjects}, {})
    # CHANGED: divide by the subjects the student is EXPECTED to take, not
    # just the ones that have marks (matches the Rankings page).
    expected = (
        get_expected_subject_counts(classroom.grade_level, [enrollment.id])(
            enrollment.id, len(pct_values)
        ) if has_marks else 0
    )
    average = round_mark(sum(pct_values) / expected) if has_marks else None
    overall_grade = (
        grade_for_percentage(
            classroom.grade_level.curriculum_type, Decimal(str(average)),
            grade_level=classroom.grade_level, term=term,
        ) if has_marks else None
    )
    ranking = models.TermPositionRanking.objects.filter(
        enrollment=enrollment, term=term, checkpoint=models.TermPositionRanking.Checkpoint.ENDTERM
    ).first()

    result = {
        **identity,
        "average_marks": average,
        "overall_grade": overall_grade.grade_letter if overall_grade else None,
        "total_marks": None,
        "total_max": None,
        "total_points": round(sum(points_values), 1) if points_values else None,
        # CHANGED: points averaged over expected subjects too.
        "average_points": round(sum(points_values) / expected, 2) if points_values else None,
        "class_position": ranking.class_position if ranking else None,
        "class_size": None,
        "grade_position": ranking.grade_position if ranking else None,
        "grade_size": None,
    }
    if best7:
        result.update(
            average_marks=best7["average"], overall_grade=best7["grade"],
            total_points=best7["points"], average_points=best7["average_points"],
        )
    return result


# ---------------------------------------------------------------------------
# KCSE BEST-7 (8-4-4 classes)
# Counts Mathematics, the best language and the five best other subjects
# (only one religious subject). Students are ranked by total points, then
# total marks. CBC classes are not affected.
# ---------------------------------------------------------------------------
_KCSE_LETTERS = ["E", "D-", "D", "D+", "C-", "C", "C+", "B-", "B", "B+", "A-", "A"]


def uses_best7(grade_level) -> bool:
    return grade_level.curriculum_type == models.CurriculumType.LEGACY_844


def _subject_slot(name: str) -> str:
    words = (name or "").upper().replace(".", "")
    if "MATH" in words:
        return "maths"
    if any(k in words for k in ("ENGLISH", "KISWAHILI", "SIGN LANGUAGE")) or words.strip() == "KSL":
        return "language"
    if words.strip() in ("CRE", "IRE", "HRE") or any(k in words for k in ("RELIGIOUS", "CHRISTIAN", "ISLAMIC", "HINDU")):
        return "religion"
    return "other"


def score_best7(grade_level, term, subject_pcts: dict, subjects_by_id: dict, cache: dict) -> dict:
    """
    subject_pcts: {subject_id: rounded percentage} for the subjects sat.
    cache: any dict shared across students, to avoid repeating grade lookups.
    """
    slots = {"maths": [], "language": [], "religion": [], "other": []}
    for subject_id, pct in subject_pcts.items():
        subject = subjects_by_id.get(subject_id)
        if (subject_id, pct) not in cache:
            cache[(subject_id, pct)] = float(grade_for_percentage(
                grade_level.curriculum_type, Decimal(str(pct)), subject,
                grade_level=grade_level, term=term,
            ).points)
        slot = _subject_slot(subject.name if subject else "")
        slots[slot].append((cache[(subject_id, pct)], pct, subject_id))
    for entries in slots.values():
        entries.sort(reverse=True)

    # a second language competes with the other subjects; a second religion never counts
    others = sorted(slots["other"] + slots["language"][1:] + slots["religion"][:1], reverse=True)
    counted = slots["maths"][:1] + slots["language"][:1] + others[:5]

    points = sum(c[0] for c in counted)
    marks = round(sum(c[1] for c in counted), 1)
    mean_grade_points = min(12, max(1, int(points / 7 + 0.5)))
    return {
        "points": round(points, 1),
        "marks": marks,
        "average": round_mark(marks / 7),
        "average_points": round(points / 7, 2),
        "grade": _KCSE_LETTERS[mean_grade_points - 1],
        "counted_ids": {c[2] for c in counted},
        "key": (round(points, 1), marks),
    }


# ---------------------------------------------------------------------------
# RANKING
# ---------------------------------------------------------------------------
def rank_classroom(term: models.Term, classroom: models.ClassRoom, checkpoint: str):
    """
    Computes and stores TermPositionRanking for every student in a classroom.

    checkpoint = "MIDTERM"  -> combine exams flagged counts_towards_midterm_rank
    checkpoint = "ENDTERM"  -> combine exams flagged counts_towards_endterm_rank

    Weighted average per student = sum(marks * exam_weight) / sum(max_marks * exam_weight)
    across all subjects and all included exams, expressed back out of 100,
    then scaled by subjects sat / subjects expected (the same rule as the
    report card), so sitting only a few subjects cannot put a student on top.
    """
    flag = "counts_towards_midterm_rank" if checkpoint == "MIDTERM" else "counts_towards_endterm_rank"
    exams = models.Exam.objects.filter(
        term=term, grade_level=classroom.grade_level, **{f"exam_type__{flag}": True}
    ).select_related("exam_type")

    enrollments = models.Enrollment.objects.filter(classroom=classroom, academic_year=term.academic_year)

    expected_for = get_expected_subject_counts(classroom.grade_level, [e.id for e in enrollments])

    best7 = uses_best7(classroom.grade_level)
    subjects_by_id, cache = {s.id: s for s in models.Subject.objects.all()}, {}

    scored = []
    for enrollment in enrollments:
        sat_subjects = set()
        by_subject = defaultdict(lambda: [Decimal("0"), Decimal("0")])
        weighted_sum = Decimal("0")
        weighted_max = Decimal("0")
        for exam in exams:
            weight = exam.exam_type.weight
            results = models.ExamResult.objects.filter(
                exam=exam, enrollment=enrollment, is_absent=False, marks_obtained__isnull=False
            )
            for r in results:
                weighted_sum += r.marks_obtained * weight
                weighted_max += r.max_marks * weight
                sat_subjects.add(r.subject_id)
                by_subject[r.subject_id][0] += r.marks_obtained * weight
                by_subject[r.subject_id][1] += r.max_marks * weight

        average = float(weighted_sum / weighted_max * 100) if weighted_max else 0
        if sat_subjects:
            average *= len(sat_subjects) / expected_for(enrollment.id, len(sat_subjects))
        row = {"enrollment": enrollment, "total": weighted_sum, "average": round(average, 2)}
        row["key"] = (row["average"],)
        if best7:
            pcts = {sid: round_mark(float(m / mx * 100)) for sid, (m, mx) in by_subject.items() if mx}
            b = score_best7(classroom.grade_level, term, pcts, subjects_by_id, cache)
            row.update(total=Decimal(str(b["marks"])), average=b["average"], key=b["key"])
        scored.append(row)

    # Class position: rank by average, descending, ties share a rank (1,2,2,4 style).
    scored.sort(key=lambda x: x["key"], reverse=True)
    with transaction.atomic():
        prev_key, rank = None, 0
        for idx, row in enumerate(scored, start=1):
            if row["key"] != prev_key:
                rank = idx
            prev_key = row["key"]
            models.TermPositionRanking.objects.update_or_create(
                term=term, enrollment=row["enrollment"], checkpoint=checkpoint,
                defaults={
                    "total_marks": row["total"],
                    "average_marks": row["average"],
                    "class_position": rank,
                },
            )
    return scored


def rank_grade(term: models.Term, grade_level: models.GradeLevel, checkpoint: str):
    """Ranks a student across ALL streams of a grade (e.g. Grade 9 Red + Blue + Green combined)."""
    classrooms = models.ClassRoom.objects.filter(grade_level=grade_level, academic_year=term.academic_year)
    all_scores = []
    for classroom in classrooms:
        all_scores += rank_classroom(term, classroom, checkpoint)

    all_scores.sort(key=lambda x: x["key"], reverse=True)
    prev_key, rank = None, 0
    for idx, row in enumerate(all_scores, start=1):
        if row["key"] != prev_key:
            rank = idx
        prev_key = row["key"]
        models.TermPositionRanking.objects.filter(
            term=term, enrollment=row["enrollment"], checkpoint=checkpoint
        ).update(grade_position=rank)
    return all_scores


# ---------------------------------------------------------------------------
# PER-EXAM STUDENT SUMMARY (total marks, points, overall grade, position)
# ---------------------------------------------------------------------------
RANKABLE_ENROLLMENT_STATUSES = (
    models.Enrollment.Status.ACTIVE,
    models.Enrollment.Status.PROMOTED,
    models.Enrollment.Status.GRADUATED,
    models.Enrollment.Status.REPEATED,
)


def _competition_ranks(averages: dict) -> dict:
    """{key: average} -> {key: rank}. Ties share a rank (1, 2, 2, 4)."""
    ranks, prev, rank = {}, None, 0
    for idx, (key, avg) in enumerate(sorted(averages.items(), key=lambda kv: kv[1], reverse=True), start=1):
        if avg != prev:
            rank = idx
        prev = avg
        ranks[key] = rank
    return ranks


# A student is always ranked over AT LEAST this many subjects, so someone who
# sat only 1-4 subjects can never top the class or the grade. Used by every
# ranking/average in the system (class results, grade results, exam summary /
# report card, QR verification) because they all go through
# get_expected_subject_counts().
MIN_RANKING_SUBJECTS = 7


def get_expected_subject_counts(grade_level, enrollment_ids):
    """
    Returns a function expected(enrollment_id, scored_count) -> int: how many
    subjects this student should be ranked over.

        expected = max(
            subjects the student registered for (StudentSubjectSelection),
            compulsory subjects at this grade (everyone must take these),
            subjects that actually have marks (never divide by less than that),
            MIN_RANKING_SUBJECTS (nobody is ranked over fewer than this),
        )

    This is what stops a student with a single mark from topping the class:
    their total is divided by the full number of subjects they should have
    sat, not just the ones that happen to have marks.
    """
    selected = dict(
        models.StudentSubjectSelection.objects
        .filter(enrollment_id__in=list(enrollment_ids))
        .values("enrollment_id")
        .annotate(c=Count("id"))
        .values_list("enrollment_id", "c")
    )
    compulsory = models.GradeSubject.objects.filter(
        grade_level=grade_level, is_compulsory=True
    ).count()
    # CBC levels have as few as 5 learning areas, so the minimum is 8-4-4 only
    floor = MIN_RANKING_SUBJECTS if grade_level.curriculum_type == models.CurriculumType.LEGACY_844 else 1

    def expected(enrollment_id, scored_count):
        return max(
            selected.get(enrollment_id, 0),
            compulsory,
            scored_count,
            floor,
        )

    return expected


def get_student_exam_summary(enrollment: models.Enrollment, exam: models.Exam) -> dict:
    """
    Everything the report card needs for ONE student in ONE exam:
    total marks, average, total points (8-4-4), overall grade, class
    position and grade-wide position.

    Subject % = sum(marks) / sum(max) across that subject's papers (same
    as the student results page).

    Overall average = sum of subject %s divided by the number of subjects
    the student is EXPECTED to take (get_expected_subject_counts), not just
    the subjects that have marks - so it always matches the Rankings page.
    Ties share a rank; students with no marks for the exam are not ranked.
    """
    classroom = enrollment.classroom
    grade_level = classroom.grade_level
    curriculum_type = grade_level.curriculum_type
    is_844 = curriculum_type == models.CurriculumType.LEGACY_844
    term = exam.term  # grade with the scale in force for THIS exam's term

    # Everyone in the same grade (all streams) for that academic year.
    classroom_by_enrollment = dict(
        models.Enrollment.objects.filter(
            classroom__grade_level=grade_level,
            classroom__academic_year=classroom.academic_year,
            status__in=RANKABLE_ENROLLMENT_STATUSES,
        ).values_list("id", "classroom_id")
    )

    # NEW: expected subject count per student across the whole grade.
    expected_for = get_expected_subject_counts(
        grade_level, list(classroom_by_enrollment.keys() | {enrollment.id})
    )

    rows = models.ExamResult.objects.filter(
        exam=exam,
        enrollment_id__in=list(classroom_by_enrollment.keys() | {enrollment.id}),
        is_absent=False,
        marks_obtained__isnull=False,
        max_marks__gt=0,
    ).values("enrollment_id", "subject_id", "marks_obtained", "max_marks")

    # enrollment_id -> subject_id -> [marks, max]
    per_subject = defaultdict(lambda: defaultdict(lambda: [Decimal("0"), Decimal("0")]))
    for r in rows:
        cell = per_subject[r["enrollment_id"]][r["subject_id"]]
        cell[0] += r["marks_obtained"]
        cell[1] += r["max_marks"]

    def subject_pct(cell):
        return float(cell[0] / cell[1] * 100)

    # CHANGED: divide by expected subjects, not by subjects-with-marks.
    averages = {}
    for eid, subjects in per_subject.items():
        pcts = [subject_pct(c) for c in subjects.values()]
        averages[eid] = round(sum(pcts) / expected_for(eid, len(pcts)), 2)

    mine = per_subject.get(enrollment.id)
    if not mine:
        return {
            "exam_id": exam.id, "enrollment_id": enrollment.id, "has_marks": False,
            "total_marks": None, "total_max": None, "average": None,
            "total_points": None, "average_points": None,
            "overall_grade": None, "overall_remark": None,
            "class_position": None, "class_size": 0,
            "grade_position": None, "grade_size": 0,
            "subjects_scored": 0,
            "subjects_expected": expected_for(enrollment.id, 0),
            "subjects": [],
        }

    subjects_by_id = models.Subject.objects.in_bulk(list(mine.keys()))
    points = []
    subject_rows = []
    for subject_id, cell in mine.items():
        pct = Decimal(str(round_mark(subject_pct(cell))))
        grade = grade_for_percentage(
            curriculum_type, pct, subjects_by_id.get(subject_id),
            grade_level=grade_level, term=term,
        )
        points.append(float(grade.points))
        subj = subjects_by_id.get(subject_id)
        subject_rows.append({
            "subject_id": subject_id,
            "subject_name": subj.name if subj else str(subject_id),
            "marks": float(cell[0]),
            "max": float(cell[1]),
            "percentage": float(pct),
            "grade": grade.grade_letter,
            "points": float(grade.points),
            "remark": grade.remark or "",
        })
    subject_rows.sort(key=lambda r: r["subject_name"])

    # CHANGED: displayed mean = sum of the (rounded) subject marks divided by
    # the EXPECTED subject count, then rounded the same way.
    my_expected = expected_for(enrollment.id, len(subject_rows))
    average = round_mark(sum(r["percentage"] for r in subject_rows) / my_expected)
    overall = grade_for_percentage(
        curriculum_type, Decimal(str(average)), grade_level=grade_level, term=term
    )

    best7 = uses_best7(grade_level)
    if best7:
        all_subjects = {s.id: s for s in models.Subject.objects.all()}
        cache = {}
        scores = {
            eid: score_best7(grade_level, term,
                             {sid: round_mark(subject_pct(c)) for sid, c in cells.items()},
                             all_subjects, cache)
            for eid, cells in per_subject.items()
        }
        averages = {eid: b["key"] for eid, b in scores.items()}

    grade_ranks = _competition_ranks({e: a for e, a in averages.items() if e in classroom_by_enrollment})

    # CLASS position uses the same figure the admin ranking uses
    # (ClassRoomViewSet.results): each subject % rounded with round_mark,
    # summed, divided by the EXPECTED subject count, rounded again.
    def displayed_average(eid, subject_cells):
        pcts = [round_mark(subject_pct(c)) for c in subject_cells.values()]
        return round_mark(sum(pcts) / expected_for(eid, len(pcts)))

    class_ranks = _competition_ranks({
        e: scores[e]["key"] if best7 else displayed_average(e, per_subject[e])
        for e in per_subject
        if classroom_by_enrollment.get(e) == classroom.id
    })

    result = {
        "exam_id": exam.id,
        "enrollment_id": enrollment.id,
        "has_marks": True,
        "total_marks": float(sum(c[0] for c in mine.values())),
        "total_max": float(sum(c[1] for c in mine.values())),
        "average": average,
        "total_points": round(sum(points), 1) if is_844 else None,
        # CHANGED: points averaged over expected subjects too.
        "average_points": round(sum(points) / my_expected, 2) if is_844 else None,
        "overall_grade": overall.grade_letter,
        "overall_remark": overall.remark,
        "class_position": class_ranks.get(enrollment.id),
        "class_size": len(class_ranks),
        "grade_position": grade_ranks.get(enrollment.id),
        "grade_size": len(grade_ranks),
        "subjects_scored": len(subject_rows),     # NEW
        "subjects_expected": my_expected,         # NEW
        "subjects": subject_rows,
    }
    if best7:
        b = scores[enrollment.id]
        for r in subject_rows:
            r["counted"] = r["subject_id"] in b["counted_ids"]
        result.update(
            total_marks=b["marks"], total_max=700.0, average=b["average"],
            total_points=b["points"], average_points=b["average_points"],
            overall_grade=b["grade"],
        )
    return result


# ---------------------------------------------------------------------------
# PROMOTION
# ---------------------------------------------------------------------------
@transaction.atomic
def promote_student(enrollment: models.Enrollment, target_classroom: models.ClassRoom, force: bool = False):
    """
    Creates a new Enrollment for the next academic year, linked back to the
    old one via promoted_from. The OLD enrollment (and every ExamResult /
    Invoice FK'd to it) is left completely untouched.
    """
    rule = getattr(enrollment.classroom.grade_level, "promotion_rule", None)
    if rule and not force:
        ranking = models.TermPositionRanking.objects.filter(
            enrollment=enrollment, checkpoint="ENDTERM"
        ).order_by("-term__term_number").first()
        if not ranking or ranking.average_marks < rule.minimum_average_percentage:
            raise ValueError(
                "Student does not meet the minimum average "
                f"({rule.minimum_average_percentage}%) required for promotion. "
                "Pass force=True to override."
            )

    enrollment.status = models.Enrollment.Status.PROMOTED
    enrollment.save(update_fields=["status"])

    new_enrollment = models.Enrollment.objects.create(
        student=enrollment.student,
        classroom=target_classroom,
        academic_year=target_classroom.academic_year,
        status=models.Enrollment.Status.ACTIVE,
        promoted_from=enrollment,
    )
    return new_enrollment


def bulk_promote_classroom(classroom: models.ClassRoom, target_classroom: models.ClassRoom, force: bool = False):
    results = {"promoted": [], "failed": []}
    for enrollment in classroom.enrollments.filter(status=models.Enrollment.Status.ACTIVE):
        try:
            new_e = promote_student(enrollment, target_classroom, force=force)
            results["promoted"].append(new_e.id)
        except ValueError as exc:
            results["failed"].append({"student": enrollment.student.admission_no, "reason": str(exc)})
    return results


def resolve_next_classroom_target(source_classroom: models.ClassRoom) -> dict:
    """
    Dry-run resolution of where `source_classroom` promotes TO: same
    stream, grade_level.next_grade, and the AcademicYear whose year is
    source_classroom.academic_year.year + 1. Curriculum-agnostic - this
    walks the SAME next_grade chain whether the grade is CBC (Grade 9 ->
    Grade 10 -> ...) or legacy 8-4-4 (Form 1 -> Form 2 -> Form 3 -> Form 4).
    Does NOT create anything - used by the preview endpoint.
    """
    grade_level = source_classroom.grade_level
    next_grade = grade_level.next_grade
    if next_grade is None:
        return {"graduating": True}

    if next_grade.curriculum_type != grade_level.curriculum_type:
        raise ValueError(
            f"{grade_level}'s next grade is set to {next_grade}, which is a different "
            f"curriculum ({next_grade.get_curriculum_type_display()} vs "
            f"{grade_level.get_curriculum_type_display()}). Fix the 'next grade' link on "
            "Grade Levels before promoting this class."
        )

    target_year_value = source_classroom.academic_year.year + 1
    target_academic_year = models.AcademicYear.objects.filter(year=target_year_value).first()
    if not target_academic_year:
        raise ValueError(
            f"Academic year {target_year_value} hasn't been set up yet. "
            "Create it under Academic Calendar before promoting this class."
        )

    existing_classroom = models.ClassRoom.objects.filter(
        grade_level=next_grade, stream=source_classroom.stream, academic_year=target_academic_year,
    ).first()

    return {
        "graduating": False,
        "grade_level": next_grade,
        "stream": source_classroom.stream,
        "academic_year": target_academic_year,
        "existing_classroom": existing_classroom,
    }


def get_or_create_next_classroom(source_classroom: models.ClassRoom) -> models.ClassRoom:
    """Same resolution as above, but creates the target ClassRoom if it doesn't exist yet."""
    info = resolve_next_classroom_target(source_classroom)
    if info["graduating"]:
        raise ValueError("This grade has no next grade configured - it's a graduating class, not a promotion.")

    target_classroom, _ = models.ClassRoom.objects.get_or_create(
        grade_level=info["grade_level"], stream=info["stream"], academic_year=info["academic_year"],
    )
    return target_classroom


@transaction.atomic
def bulk_promote_classroom_auto(source_classroom: models.ClassRoom, force: bool = False, promoted_by=None) -> dict:
    """
    The guarded, auto-targeting entry point the UI calls. Refuses outright
    if this source_classroom already has a ClassroomPromotion record -
    that's the single source of truth for "already promoted", independent
    of how many ACTIVE enrollments happen to remain in it.
    """
    existing = models.ClassroomPromotion.objects.select_related("target_classroom").filter(
        source_classroom=source_classroom
    ).first()
    if existing:
        target_label = str(existing.target_classroom) if existing.target_classroom else "graduation"
        raise ValueError(
            f"This class has already been promoted (to {target_label}) on "
            f"{existing.promoted_at:%d %b %Y, %H:%M} by "
            f"{existing.promoted_by.get_full_name() if existing.promoted_by else 'an admin'}. "
            "Ask an administrator to clear that record first if this needs to be redone."
        )

    next_grade = source_classroom.grade_level.next_grade

    if next_grade is None:
        # Top of the ladder (Grade 12 / Form 4) - nowhere to promote TO,
        # so this bulk action graduates the class instead.
        active = source_classroom.enrollments.filter(status=models.Enrollment.Status.ACTIVE)
        count = active.count()
        active.update(status=models.Enrollment.Status.GRADUATED)
        models.ClassroomPromotion.objects.create(
            source_classroom=source_classroom, target_classroom=None,
            promoted_by=promoted_by, student_count=count,
        )
        return {"promoted": [], "failed": [], "graduated_count": count, "target_classroom": None}

    target_classroom = get_or_create_next_classroom(source_classroom)
    results = bulk_promote_classroom(source_classroom, target_classroom, force=force)  # existing function, unchanged

    models.ClassroomPromotion.objects.create(
        source_classroom=source_classroom,
        target_classroom=target_classroom,
        promoted_by=promoted_by,
        student_count=len(results["promoted"]),
    )
    results["target_classroom"] = str(target_classroom)
    results["target_classroom_id"] = target_classroom.id
    results["graduated_count"] = 0
    return results


# ---------------------------------------------------------------------------
# FEES - carry-forward ledger, STK push (with DEBUG bypass), receipts
# ---------------------------------------------------------------------------
def get_ledger_totals_bulk(student_ids):
    """
    THE single source of truth for student money. Every page (student
    portal, finance reports, receipts, clearance, fee reminders) must go
    through this so they all show the same number.

        balance = opening + charged - paid

      opening = brought_forward of the student's EARLIEST invoice
                (arrears from before the system had any invoice for them;
                 negative = credit). Later invoices' brought_forward is
                already just the previous invoice's balance rolled
                forward, so only the first one is genuine opening money.
      charged = sum(amount_due - brought_forward) over all invoices
                (each term's own fee, so nothing is double-counted)
      paid    = sum(amount_paid) over all invoices

    Returns {student_id: {"opening", "charged", "paid", "balance"}} as
    Decimals, in ONE query. Students with no invoices are absent.
    Positive balance = owes, negative = prepaid credit.
    """
    rows = (
        models.Invoice.objects.filter(enrollment__student_id__in=list(student_ids))
        .order_by(
            "enrollment__student_id",
            "fee_structure__term__academic_year__year",
            "fee_structure__term__term_number",
            "id",
        )
        .values("enrollment__student_id", "brought_forward", "amount_due", "amount_paid")
    )

    out = {}
    for r in rows:
        student_id = r["enrollment__student_id"]
        t = out.get(student_id)
        if t is None:
            # Rows are ordered oldest-first, so the first one per student
            # is their earliest invoice.
            t = out[student_id] = {
                "opening": r["brought_forward"],
                "charged": Decimal("0"),
                "paid": Decimal("0"),
            }
        t["charged"] += r["amount_due"] - r["brought_forward"]
        t["paid"] += r["amount_paid"]

    for t in out.values():
        t["balance"] = t["opening"] + t["charged"] - t["paid"]
    return out


def get_outstanding_balance(student: models.StudentProfile) -> Decimal:
    """
    Total fee balance for one student. Positive = owes, negative =
    prepaid credit. Uses get_ledger_totals_bulk so it always agrees with
    the finance reports and the invoice pages.
    """
    t = get_ledger_totals_bulk([student.id]).get(student.id)
    return t["balance"] if t else Decimal("0")


# A student who joins within this many weeks of opening day pays the full term fee.
FULL_FEE_WEEKS = 4


def admission_term_charge(full_amount: Decimal, term: "models.Term", admitted_on: date) -> Decimal:
    """
    Fair term fee for a new student.
      - joins in the first 4 weeks: full fee
      - joins later: the fee shrinks evenly, day by day, down to closing day
      - joins after the term has closed: nothing for that term
    """
    full_fee_days = FULL_FEE_WEEKS * 7
    if (admitted_on - term.start_date).days < full_fee_days:
        return full_amount
    if admitted_on > term.end_date:
        return Decimal("0")
    days_left = (term.end_date - admitted_on).days + 1
    chargeable_days = (term.end_date - term.start_date).days + 1 - full_fee_days
    charge = full_amount * days_left / max(chargeable_days, 1)
    return min(full_amount, charge.quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def admission_fee_quote(grade_level, admitted_on: date = None) -> dict:
    """What a student admitted to this grade on this date should pay for the current term."""
    admitted_on = admitted_on or timezone.localdate()
    term = models.Term.objects.filter(is_current=True).first()
    if not term:
        return {"amount": None, "detail": "No current term is set, so no fee will be billed yet."}
    structure = models.FeeStructure.objects.filter(grade_level=grade_level, term=term).first()
    if not structure:
        return {
            "amount": None,
            "detail": f"No fee structure for {grade_level.name} this term. Add it first, "
                      "otherwise the full fee is billed once you do.",
        }
    amount = admission_term_charge(structure.total_amount, term, admitted_on)
    if amount == structure.total_amount:
        detail = f"Full fee for {term}."
    elif amount == 0:
        detail = f"{term} had already closed on this date, so nothing is charged for it."
    else:
        days_left = (term.end_date - admitted_on).days + 1
        detail = f"Reduced from KES {structure.total_amount:,.0f}: {days_left} day(s) left in {term}."
    return {"amount": amount, "full_amount": structure.total_amount, "detail": detail}


def generate_invoice(enrollment: models.Enrollment, term: models.Term, custom_term_charge=None) -> models.Invoice:
    """
    Creates this term's invoice, automatically folding in whatever the
    student's running balance was from ALL previous terms:
      - Unpaid arrears (positive balance) get ADDED to this term's fee.
      - A credit/prepaid balance (negative, from an earlier overpayment)
        gets SUBTRACTED from this term's fee - "pushed to next term
        automatically when it's active", exactly as requested.
    Calling this twice for the same enrollment/fee_structure is safe - it
    just returns the existing invoice rather than recomputing brought_forward.

    custom_term_charge (optional): use this amount as the term's charge
    instead of the FeeStructure total. Used for a student admitted late in
    a term (e.g. admission fee + a pro-rated school fee = 8,500 instead of
    the full 15,200). Nothing extra is stored: the invoice's own
    amount_due - brought_forward already represents the term charge, and
    recalculate_student_invoice_chain() preserves it.
    """
    fee_structure = models.FeeStructure.objects.filter(
        grade_level=enrollment.classroom.grade_level, term=term
    ).first()
    if not fee_structure:
        raise ValueError("No fee structure defined for this grade/term yet.")

    existing = models.Invoice.objects.filter(enrollment=enrollment, fee_structure=fee_structure).first()
    if existing:
        return existing

    term_charge = (
        Decimal(str(custom_term_charge)) if custom_term_charge is not None
        else fee_structure.total_amount
    )

    brought_forward = get_outstanding_balance(enrollment.student)
    invoice = models.Invoice.objects.create(
        enrollment=enrollment,
        fee_structure=fee_structure,
        brought_forward=brought_forward,
        amount_due=term_charge + brought_forward,
    )
    return invoice


# The school's paper receipt book had reached 39846 when this system took over,
# so the first system receipt is RCT-39847. The generator always uses whichever
# is higher: this floor or (highest existing number + 1).
RECEIPT_PREFIX = "RCT-"
RECEIPT_NUMBER_START = 39847


def generate_receipt_no() -> str:
    """
    Sequential receipt numbers in the form RCT-39847, RCT-39848, ...

    Fee payments (Payment) and non-fee payments (MiscPayment: uniform,
    admission, holiday tuition, trips...) share ONE sequence, so the same
    receipt number is never issued twice across the two tables.

    Only receipts in the single-number format (RCT-<digits>) count toward
    the sequence. Old receipts like 'RCT-2026-00012' have a second hyphen,
    so they don't match and never affect the new numbers. Plain numeric
    receipts (e.g. '39847') created while testing are also counted, so the
    sequence never repeats a number.

    Ordering by (length, value) keeps "latest" correct when the numbers
    grow a digit (RCT-99999 -> RCT-100000).
    """
    highest = RECEIPT_NUMBER_START - 1

    for model in (models.Payment, models.MiscPayment):
        for pattern, offset in (
            (r"^RCT-[0-9]+$", len(RECEIPT_PREFIX)),
            (r"^[0-9]+$", 0),
        ):
            last = (
                model.objects.filter(receipt_no__regex=pattern)
                .annotate(_len=Length("receipt_no"))
                .order_by("-_len", "-receipt_no")
                .first()
            )
            if last:
                highest = max(highest, int(last.receipt_no[offset:]))

    return f"{RECEIPT_PREFIX}{highest + 1}"


def recalculate_student_invoice_chain(student: models.StudentProfile):
    """
    Walks every invoice for `student`, oldest term first, and recomputes
    brought_forward / amount_due from ACTUAL payments made so far -
    never trusting the stale snapshot Invoice.brought_forward normally
    holds.

    Two things are deliberately PRESERVED (both were silently destroyed
    by the old version):
      1. The OPENING balance: the earliest invoice's brought_forward is
         genuine arrears/credit from before the system existed, so the
         running balance starts from it instead of 0.
      2. Each invoice's own term charge (amount_due - brought_forward),
         instead of re-reading FeeStructure.total_amount, so per-student
         fee overrides (e.g. a mid-term joiner on a reduced fee) survive.

    Call this after EVERY payment - see record_payment().
    """
    invoices = list(
        models.Invoice.objects.filter(enrollment__student=student)
        .select_related("fee_structure")
        .order_by("fee_structure__term__academic_year__year", "fee_structure__term__term_number", "id")
    )

    running_balance = invoices[0].brought_forward if invoices else Decimal("0")  # opening balance
    changed_ids = []

    for invoice in invoices:
        own_charge = invoice.amount_due - invoice.brought_forward  # stored term charge (overrides survive)
        correct_brought_forward = running_balance
        correct_amount_due = own_charge + correct_brought_forward

        if invoice.brought_forward != correct_brought_forward or invoice.amount_due != correct_amount_due:
            invoice.brought_forward = correct_brought_forward
            invoice.amount_due = correct_amount_due
            invoice.save(update_fields=["brought_forward", "amount_due"])
            changed_ids.append(invoice.id)

        # What carries into the NEXT invoice: this invoice's own balance
        # (negative = this invoice is itself in credit).
        running_balance = correct_amount_due - invoice.amount_paid

    return changed_ids


def record_payment(invoice: models.Invoice, amount: Decimal, method: str, reference: str, recorded_by):
    """
    Records a payment against an invoice, then immediately recalculates
    that student's ENTIRE invoice chain so every later invoice's
    brought_forward/amount_due reflects what was just paid - regardless
    of which invoice (oldest or not) the payment landed on.
    """
    payment = models.Payment.objects.create(
        invoice=invoice, amount=amount, method=method, reference=reference,
        recorded_by=recorded_by, receipt_no=generate_receipt_no(),
    )
    invoice.amount_paid = invoice.payments.aggregate(total=Sum("amount"))["total"] or 0
    invoice.save(update_fields=["amount_paid"])

    recalculate_student_invoice_chain(invoice.enrollment.student)
    invoice.refresh_from_db()  # amount_due/brought_forward may have just changed above

    return payment


def _get_mpesa_access_token() -> str:
    response = requests.get(
        f"{settings.MPESA_BASE_URL}/oauth/v1/generate?grant_type=client_credentials",
        auth=(settings.MPESA_CONSUMER_KEY, settings.MPESA_CONSUMER_SECRET),
        timeout=30,
    )
    response.raise_for_status()
    return response.json()["access_token"]


def initiate_payment(invoice, phone_number, amount, initiated_by, general=False):
    if amount <= 0:
        raise ValueError("Payment amount must be greater than zero.")

    student = invoice.enrollment.student

    if settings.DEBUG:
        if general:
            payments = record_bulk_payment(
                student, amount, models.Payment.Method.MPESA,
                reference="DEBUG-BYPASS", recorded_by=initiated_by,
            )
        else:
            payments = [record_payment(
                invoice, amount, models.Payment.Method.MPESA,
                reference="DEBUG-BYPASS", recorded_by=initiated_by,
            )]
        return {"status": "COMPLETED", "payment": payments[-1], "payments": payments}

    # ---- production: real Safaricom Daraja STK Push ----
    access_token = _get_mpesa_access_token()
    timestamp = timezone.now().strftime("%Y%m%d%H%M%S")
    password = base64.b64encode(
        f"{settings.MPESA_SHORTCODE}{settings.MPESA_PASSKEY}{timestamp}".encode()
    ).decode()

    payload = {
        "BusinessShortCode": settings.MPESA_SHORTCODE,
        "Password": password,
        "Timestamp": timestamp,
        "TransactionType": "CustomerPayBillOnline",
        "Amount": int(amount),
        "PartyA": phone_number,
        "PartyB": settings.MPESA_SHORTCODE,
        "PhoneNumber": phone_number,
        "CallBackURL": settings.MPESA_CALLBACK_URL,
        "AccountReference": f"FEES-{student.admission_no}" if general else f"FEES-{invoice.id}",
        "TransactionDesc": f"School fees - {student.admission_no}",
    }
    response = requests.post(
        f"{settings.MPESA_BASE_URL}/mpesa/stkpush/v1/processrequest",
        json=payload,
        headers={"Authorization": f"Bearer {access_token}"},
        timeout=30,
    )
    data = response.json()

    stk_request = models.MpesaSTKPushRequest.objects.create(
        invoice=invoice,
        is_general=general,
        phone_number=phone_number,
        amount=amount,
        checkout_request_id=data.get("CheckoutRequestID"),
        merchant_request_id=data.get("MerchantRequestID", ""),
        status=models.MpesaSTKPushRequest.Status.PENDING,
        initiated_by=initiated_by,
    )
    return {"status": "PENDING", "stk_request": stk_request, "raw_response": data}


@transaction.atomic
def handle_mpesa_callback(payload: dict):
    """
    Processes Safaricom's STK push callback:
    { "Body": { "stkCallback": {
          "CheckoutRequestID": "...", "ResultCode": 0,
          "CallbackMetadata": { "Item": [{"Name": "Amount", ...}, {"Name": "MpesaReceiptNumber", ...}] }
    }}}
    ResultCode 0 = success; anything else = failed/cancelled by the user.
    """
    callback = payload.get("Body", {}).get("stkCallback", {})
    checkout_id = callback.get("CheckoutRequestID")
    result_code = callback.get("ResultCode")

    stk_request = models.MpesaSTKPushRequest.objects.filter(checkout_request_id=checkout_id).first()
    if not stk_request or stk_request.status != models.MpesaSTKPushRequest.Status.PENDING:
        return None

    if result_code == 0:
        items = {i.get("Name"): i.get("Value") for i in callback.get("CallbackMetadata", {}).get("Item", [])}
        mpesa_receipt = items.get("MpesaReceiptNumber", "")
        amount = Decimal(str(items.get("Amount", stk_request.amount)))
        Method = models.Payment.Method

        if stk_request.is_general:
            payments = record_bulk_payment(
                stk_request.invoice.enrollment.student, amount, Method.MPESA,
                reference=mpesa_receipt, recorded_by=stk_request.initiated_by,
            )
            payment = payments[-1]
        else:
            payment = record_payment(
                stk_request.invoice, amount, Method.MPESA,
                reference=mpesa_receipt, recorded_by=stk_request.initiated_by,
            )

        stk_request.status = models.MpesaSTKPushRequest.Status.COMPLETED
        stk_request.mpesa_receipt_number = mpesa_receipt
        stk_request.save(update_fields=["status", "mpesa_receipt_number"])
        return payment

    stk_request.status = models.MpesaSTKPushRequest.Status.FAILED
    stk_request.result_description = callback.get("ResultDesc", "")
    stk_request.save(update_fields=["status", "result_description"])
    return None


def generate_receipt_qr_base64(payment: models.Payment) -> str:
    """
    Encodes a QR code linking to the public receipt-verification page, so
    anyone (a bursar, an auditor, the parent themselves) can scan a printed
    receipt and confirm it's genuine without trusting the paper alone.
    """
    verify_url = f"{settings.FRONTEND_URL}/verify-receipt/{payment.receipt_no}"
    img = qrcode.make(verify_url)
    buffer = io.BytesIO()
    img.save(buffer, format="PNG")
    return base64.b64encode(buffer.getvalue()).decode()


def record_bulk_payment(student: models.StudentProfile, amount: Decimal, method: str, reference: str, recorded_by):
    """
    Pays a student's TOTAL outstanding balance in one call, applying it
    oldest-invoice-first. Re-queries the student's invoices after EVERY
    payment (rather than working off a list computed once up front)
    because record_payment() now recalculates the whole chain each time,
    which can shrink a later invoice's balance mid-loop.
    """
    if amount <= 0:
        raise ValueError("Payment amount must be greater than zero.")

    remaining = Decimal(amount)
    payments = []

    while remaining > 0:
        invoice = (
            models.Invoice.objects.filter(enrollment__student=student, amount_due__gt=F("amount_paid"))
            .select_related("fee_structure__term")
            .order_by("fee_structure__term__academic_year__year", "fee_structure__term__term_number")
            .first()
        )
        if not invoice:
            break  # every invoice is fully settled
        pay_amount = min(remaining, invoice.balance)
        payments.append(record_payment(invoice, pay_amount, method, reference, recorded_by))
        remaining -= pay_amount

    if remaining > 0:
        # Every invoice fully settled but money's left over - park it as
        # credit on the most recent invoice, same as an ordinary
        # single-invoice overpayment.
        target = (
            models.Invoice.objects.filter(enrollment__student=student)
            .order_by("-fee_structure__term__academic_year__year", "-fee_structure__term__term_number")
            .first()
        )
        if not target:
            raise ValueError("This student has no invoices yet - nothing to pay against.")
        payments.append(record_payment(target, remaining, method, reference, recorded_by))

    if not payments:
        raise ValueError("This student has no invoices yet - nothing to pay against.")

    return payments


# ---------------------------------------------------------------------------
# INVOICE GENERATION ENGINE (the daily scheduled job runs this)
# ---------------------------------------------------------------------------
def _terms_to_process(academic_year: "models.AcademicYear"):
    """
    Every term of the given academic year that has already started
    (start_date in the past or today).

    Processing every started term - not just the one flagged is_current -
    is what gives the engine its backfill behaviour for free: if Term 1's
    invoices were never generated (e.g. its FeeStructure was only added
    after the fact), running this while Term 2 is current still catches
    Term 1, because Term 1's start_date is still <= today.
    """
    today = timezone.now().date()
    return models.Term.objects.filter(
        academic_year=academic_year, start_date__lte=today
    ).order_by("term_number")


def _record_missing_fee_structure(grade_level, term, affected_count=None):
    """
    Creates or refreshes the FeeStructureMissingAlert for (grade_level, term).

    Pass affected_count when you know the precise number (the nightly
    engine always does, since it processes a whole grade at once). Leave
    it None for an ad-hoc single-student call (e.g. right after admitting
    one new student mid-term) so it doesn't stomp a more accurate count
    that a previous full run already recorded - the next nightly run
    corrects the count regardless.
    """
    alert, created = models.FeeStructureMissingAlert.objects.get_or_create(
        grade_level=grade_level,
        term=term,
        defaults={"affected_student_count": affected_count or 1},
    )
    if not created:
        alert.is_resolved = False
        alert.resolved_at = None
        if affected_count is not None:
            alert.affected_student_count = affected_count
        alert.save(update_fields=["is_resolved", "resolved_at", "affected_student_count"])
    return alert


def _resolve_fee_structure_alert(grade_level, term):
    models.FeeStructureMissingAlert.objects.filter(
        grade_level=grade_level, term=term, is_resolved=False
    ).update(is_resolved=True, resolved_at=timezone.now())


def generate_invoices_for_term(term: "models.Term", enrollments=None) -> dict:
    """
    Generates (or backfills) invoices for every ACTIVE enrollment, for one
    term, across EVERY grade level at once.

    Idempotent: generate_invoice() already returns the existing invoice
    instead of duplicating one (see its `existing = ...` check), so this
    is completely safe to run repeatedly - a student never gets billed
    twice for the same term no matter how many times the job fires.

    Students whose grade has no FeeStructure configured for this term are
    counted and rolled into a FeeStructureMissingAlert instead of raising
    - one bad/missing fee structure never blocks the other grades from
    being invoiced in the same run.
    """
    if enrollments is None:
        enrollments = models.Enrollment.objects.filter(
            academic_year=term.academic_year, status=models.Enrollment.Status.ACTIVE
        ).select_related("classroom__grade_level", "student__user")

    created, already_existed, missing_fee_structures = [], [], {}

    # Group by grade so FeeStructure is looked up once per grade (not once
    # per student) - this is what makes "run across all classes" cheap:
    # one query per grade rather than one per student per grade.
    by_grade = {}
    for enrollment in enrollments:
        by_grade.setdefault(enrollment.classroom.grade_level_id, []).append(enrollment)

    for grade_enrollments in by_grade.values():
        grade_level = grade_enrollments[0].classroom.grade_level
        fee_structure = models.FeeStructure.objects.filter(
            grade_level=grade_level, term=term
        ).first()

        if not fee_structure:
            _record_missing_fee_structure(grade_level, term, len(grade_enrollments))
            missing_fee_structures[grade_level.name] = len(grade_enrollments)
            continue

        # This grade/term is fully configured this run - clear any stale alert.
        _resolve_fee_structure_alert(grade_level, term)

        for enrollment in grade_enrollments:
            existing = models.Invoice.objects.filter(
                enrollment=enrollment, fee_structure=fee_structure
            ).first()
            if existing:
                already_existed.append(existing.id)
                continue
            # Never bill a student for a term that closed before they joined.
            if enrollment.student.date_admitted > term.end_date:
                continue
            invoice = generate_invoice(enrollment, term)
            created.append(invoice.id)

    return {
        "term": str(term),
        "invoices_created": len(created),
        "invoices_already_existed": len(already_existed),
        "missing_fee_structures": missing_fee_structures,
    }


def run_daily_invoice_generation() -> dict:
    """
    Entry point for the scheduled job (scheduler.py / management command).

    For the CURRENT academic year only, walks every term that has already
    started and generates/backfills invoices for every active enrollment,
    across every grade level in one pass. Concretely, this means:

      - A student admitted TODAY gets billed for the current term the
        next time this job runs (it's also triggered immediately on
        admission - see the hook in StudentEnrollSerializer.create()).
      - If an earlier term in the SAME academic year was never invoiced
        for some students (e.g. their FeeStructure only got configured
        after that term had already started), it gets backfilled
        automatically the next time this runs - no manual re-run needed.
      - A grade with no FeeStructure yet doesn't block anything else;
        it's flagged via FeeStructureMissingAlert and simply picked up
        automatically once ICT/Finance adds the missing FeeStructure.

    Deliberately scoped to the CURRENT academic year only - a past
    cohort's invoices are historical records and are never touched or
    regenerated by this job.
    """
    current_year = models.AcademicYear.objects.filter(is_current=True).first()
    if not current_year:
        return {"detail": "No current academic year is configured.", "results": []}

    terms = _terms_to_process(current_year)
    if not terms.exists():
        return {
            "detail": "No terms have started yet for the current academic year.",
            "results": [],
        }

    active_enrollments = models.Enrollment.objects.filter(
        academic_year=current_year, status=models.Enrollment.Status.ACTIVE
    ).select_related("classroom__grade_level", "student__user")

    results = [generate_invoices_for_term(term, active_enrollments) for term in terms]

    return {
        "academic_year": current_year.year,
        "terms_processed": len(results),
        "results": results,
    }


# ---------------------------------------------------------------------------
# PARENTS / GUARDIANS
# ---------------------------------------------------------------------------
def attach_guardian(
    student: models.StudentProfile,
    full_name: str,
    phone_number: str,
    relationship: str,
    email: str = "",
):
    """
    Links a parent/guardian to a newly admitted student.

    Reuses an existing ParentGuardianProfile if a PARENT user with this
    exact phone number already exists (e.g. admitting a second child of
    the same parent) instead of creating a duplicate account/login for
    the same person.

    If an existing parent has no email and a new email is provided,
    the parent's email is updated.

    Only creates a new User + ParentGuardianProfile when no matching
    parent account is found.
    """
    existing_user = models.User.objects.filter(
        role=models.User.Role.PARENT,
        phone_number=phone_number
    ).first()

    if existing_user:
        guardian_profile, _ = models.ParentGuardianProfile.objects.get_or_create(
            user=existing_user
        )

        # Add email to existing parent if they don't already have one.
        if email and not existing_user.email:
            existing_user.email = email
            existing_user.save(update_fields=["email"])

    else:
        name_parts = full_name.split(" ", 1) if full_name else ["Guardian"]

        first_name = name_parts[0]
        last_name = name_parts[1] if len(name_parts) > 1 else ""

        # Phone number doubles as the login username for parents.
        # Guard against username collisions.
        username = phone_number
        suffix = 1

        while models.User.objects.filter(username=username).exists():
            suffix += 1
            username = f"{phone_number}-{suffix}"

        guardian_user = models.User.objects.create(
            username=username,
            first_name=first_name,
            last_name=last_name,
            phone_number=phone_number,
            email=email,
            role=models.User.Role.PARENT,
        )

        # The parent's initial login password is their own phone number,
        # not a shared default.
        guardian_user.set_password(phone_number)
        guardian_user.save()

        guardian_profile = models.ParentGuardianProfile.objects.create(
            user=guardian_user
        )

    models.ParentStudentLink.objects.get_or_create(
        parent=guardian_profile,
        student=student,
        defaults={
            "relationship": relationship,
        },
    )

    return guardian_profile


def upsert_guardian(
    student: models.StudentProfile,
    full_name: str,
    phone_number: str,
    relationship: str,
    email: str = "",
):
    """
    Used by the admin Edit-Student form to keep "one guardian per student"
    in sync with whatever's typed in the form.

    - If the student already has a guardian with the same phone number,
      update their relationship, name, and email in place.
    - If the phone number changed, remove the old guardian link and attach
      the new guardian through attach_guardian().
    - attach_guardian() handles reusing an existing PARENT account with
      the same phone number.
    - This intentionally supports one guardian per student through this form.
      Students with multiple guardians can still be managed directly via
      the parent-links endpoints.
    """
    if not phone_number:
        return None

    existing_links = (
        models.ParentStudentLink.objects
        .filter(student=student)
        .select_related("parent__user")
    )

    match = existing_links.filter(
        parent__user__phone_number=phone_number
    ).first()

    if match:
        # Update relationship
        if match.relationship != relationship:
            match.relationship = relationship
            match.save(update_fields=["relationship"])

        # Update guardian name
        if full_name and match.parent.user.get_full_name() != full_name:
            parts = full_name.split(" ", 1)

            match.parent.user.first_name = parts[0]
            match.parent.user.last_name = parts[1] if len(parts) > 1 else ""

            match.parent.user.save(
                update_fields=["first_name", "last_name"]
            )

        # Update guardian email
        if email and match.parent.user.email != email:
            match.parent.user.email = email
            match.parent.user.save(update_fields=["email"])

        return match.parent

    # Phone number changed / no matching guardian.
    # Remove the old guardian link(s) and attach the new/reused guardian.
    existing_links.delete()

    return attach_guardian(
        student,
        full_name,
        phone_number,
        relationship,
        email,
    )


# ---------------------------------------------------------------------------
# COMMUNICATIONS & MESSAGING
# ---------------------------------------------------------------------------
def send_sms_notification(phone_number, message):
    """
    Placeholder SMS gateway. Wire this up to Africa's Talking, Twilio, etc.
    Mirrors the DEBUG-bypass pattern already used for M-Pesa STK push
    (see initiate_payment): in DEBUG we simulate a successful send instead
    of calling a real API, so the whole flow is testable with no credentials.
    Returns (ok: bool, error_message: str).
    """
    if not phone_number:
        return False, "No phone number on file."
    if settings.DEBUG:
        print(f"[DEBUG SMS] To {phone_number}: {message}")
        return True, ""
    # TODO: call your SMS provider here, e.g. Africa's Talking:
    #   africastalking.SMS.send(message, [phone_number])
    return False, "SMS gateway not configured for production."


def send_email_notification(to_email, subject, body):
    """Returns (ok: bool, error_message: str)."""
    if not to_email:
        return False, "No email address on file."
    try:
        send_mail(subject, body, getattr(settings, "DEFAULT_FROM_EMAIL", None), [to_email], fail_silently=False)
        return True, ""
    except Exception as exc:  # noqa: BLE001 - surfaced to CommunicationRecipient.error_message
        return False, str(exc)


def resolve_communication_audience(communication):
    """
    Returns a list of (user, student_or_None) pairs for `communication`,
    respecting include_students / include_guardians. student_or_None is
    the StudentProfile this row concerns, used for fee-balance
    personalization - None for role-wide broadcasts with no student
    context (e.g. "all Teachers").
    """
    students_qs = models.StudentProfile.objects.none()

    if communication.audience_type == models.Communication.AudienceType.ROLE:
        users = models.User.objects.filter(
            role__in=communication.target_roles, is_active_staff=True
        ).distinct()
        return [(u, None) for u in users]

    if communication.audience_type == models.Communication.AudienceType.GRADE:
        enrollments = models.Enrollment.objects.filter(
            status=models.Enrollment.Status.ACTIVE,
            classroom__grade_level=communication.grade_level,
        )
        if communication.academic_year_id:
            enrollments = enrollments.filter(academic_year=communication.academic_year)
        students_qs = models.StudentProfile.objects.filter(id__in=enrollments.values("student_id"))

    elif communication.audience_type == models.Communication.AudienceType.CLASSROOM:
        enrollments = models.Enrollment.objects.filter(
            status=models.Enrollment.Status.ACTIVE, classroom=communication.classroom
        )
        students_qs = models.StudentProfile.objects.filter(id__in=enrollments.values("student_id"))

    elif communication.audience_type == models.Communication.AudienceType.INDIVIDUAL:
        students_qs = communication.target_students.all()

    students_qs = students_qs.select_related("user")
    pairs = {}  # user_id -> (user, student) - a guardian with 2 targeted kids collapses to 1 row

    if communication.include_students:
        for student in students_qs:
            pairs[student.user_id] = (student.user, student)

    if communication.include_guardians:
        links = models.ParentStudentLink.objects.filter(student__in=students_qs).select_related(
            "parent__user", "student"
        )
        for link in links:
            guardian_user = link.parent.user
            # Keep the first linked student as the "primary" context for
            # this guardian; _personalize_fee_body below still lists ALL
            # of the guardian's targeted children, not just this one.
            pairs.setdefault(guardian_user.id, (guardian_user, link.student))

    return list(pairs.values())


def _personalize_fee_body(communication, user, primary_student):
    """
    For FEE_REMINDER communications, append each relevant student's live
    outstanding balance. Falls back to the plain body for every other category.
    """
    if communication.category != models.Communication.Category.FEE_REMINDER:
        return communication.body

    if user.role == models.User.Role.STUDENT:
        students = [primary_student] if primary_student else []
    elif user.role == models.User.Role.PARENT:
        target_ids = communication.target_students.values_list("id", flat=True)
        students = list(models.StudentProfile.objects.filter(id__in=target_ids, guardians__user=user))
    else:
        students = []

    if not students:
        return communication.body

    lines = [communication.body, ""]
    for student in students:
        balance = get_outstanding_balance(student)
        lines.append(f"{student.user.get_full_name()} ({student.admission_no}): KES {balance:,.2f} outstanding")
    return "\n".join(lines)


def send_communication(communication):
    """
    Resolves the audience, creates a CommunicationRecipient row per
    (user, channel), and dispatches each enabled channel immediately.
    Synchronous by design - there's no task queue in this project yet.
    If send volumes grow, move the per-recipient loop into a Celery task
    without changing this function's signature.
    """
    audience = resolve_communication_audience(communication)

    channels = []
    if communication.send_in_app:
        channels.append(models.CommunicationRecipient.Channel.IN_APP)
    if communication.send_sms:
        channels.append(models.CommunicationRecipient.Channel.SMS)
    if communication.send_email:
        channels.append(models.CommunicationRecipient.Channel.EMAIL)

    created = []
    for user, student in audience:
        body = _personalize_fee_body(communication, user, student)
        for channel in channels:
            recipient, _ = models.CommunicationRecipient.objects.get_or_create(
                communication=communication, user=user, channel=channel,
                defaults={"personalized_body": body},
            )
            if channel == models.CommunicationRecipient.Channel.IN_APP:
                recipient.status = models.CommunicationRecipient.Status.SENT
                recipient.sent_at = timezone.now()
            elif channel == models.CommunicationRecipient.Channel.SMS:
                ok, err = send_sms_notification(user.phone_number, body)
                recipient.status = (
                    models.CommunicationRecipient.Status.SENT if ok else models.CommunicationRecipient.Status.FAILED
                )
                recipient.error_message = err
                recipient.sent_at = timezone.now() if ok else None
            elif channel == models.CommunicationRecipient.Channel.EMAIL:
                ok, err = send_email_notification(user.email, communication.subject, body)
                recipient.status = (
                    models.CommunicationRecipient.Status.SENT if ok else models.CommunicationRecipient.Status.FAILED
                )
                recipient.error_message = err
                recipient.sent_at = timezone.now() if ok else None
            recipient.save()
            created.append(recipient)
    return created


# ---------------------------------------------------------------------------
# BULK CLASSROOM CREATION
# ---------------------------------------------------------------------------
def bulk_create_classrooms(academic_year, grade_level_ids, stream_ids):
    """
    Creates one ClassRoom for every (grade_level x stream) combination for
    the given academic_year. Idempotent - if a classroom already exists
    for a given combination (unique_together on ClassRoom), it's skipped
    rather than erroring, so this is safe to re-run e.g. after adding a
    new stream mid-year.
    """
    grade_levels = models.GradeLevel.objects.filter(id__in=grade_level_ids)
    streams = models.Stream.objects.filter(id__in=stream_ids)

    created, skipped = [], []
    for grade_level in grade_levels:
        for stream in streams:
            obj, was_created = models.ClassRoom.objects.get_or_create(
                grade_level=grade_level, stream=stream, academic_year=academic_year,
            )
            (created if was_created else skipped).append(obj)

    return {"created": created, "skipped": skipped}


# ---------------------------------------------------------------------------
# TIMETABLE MANAGEMENT
# ---------------------------------------------------------------------------
def get_unallocated_subjects(academic_year, classroom=None):
    """
    For each classroom in academic_year (or just one, if given), returns the
    subjects that GradeSubject says are offered at that grade but have no
    TeacherSubjectAllocation row yet. This is what powers the "Unallocated
    Subjects" tab on the Teacher Allocation page.
    """
    classrooms = models.ClassRoom.objects.filter(academic_year=academic_year).select_related(
        "grade_level", "stream"
    )
    if classroom:
        classrooms = classrooms.filter(pk=classroom.pk)

    result = []
    for room in classrooms:
        offered_ids = set(
            models.GradeSubject.objects.filter(grade_level=room.grade_level).values_list("subject_id", flat=True)
        )
        allocated_ids = set(
            models.TeacherSubjectAllocation.objects.filter(
                classroom=room, academic_year=academic_year
            ).values_list("subject_id", flat=True)
        )
        missing_ids = offered_ids - allocated_ids
        if missing_ids:
            result.append({"classroom": room, "subjects": models.Subject.objects.filter(id__in=missing_ids)})
    return result


def full_allocation_check(academic_year):
    """True/False + the gap list - the auto-generator's precondition."""
    gaps = get_unallocated_subjects(academic_year)
    return (len(gaps) == 0, gaps)


@transaction.atomic
def auto_generate_timetable(term):
    """
    Greedy weekly scheduler. Preconditions: every classroom in
    term.academic_year must have every offered subject allocated to a
    teacher (see full_allocation_check) - raises ValueError otherwise so
    the frontend can show exactly which classroom/subject is still open.

    TEACHER CLASH RULE:
    A teacher may only be in ONE (subject, classroom) at a time, with a
    single deliberate exception: if the SAME teacher teaches the SAME
    subject to a DIFFERENT stream of the SAME grade (e.g. Form 4 Blue and
    Form 4 Red both doing Maths with the same teacher), those lessons are
    allowed to share the same slot - that's a genuinely combined class,
    not a double-booking. Any other overlap (different subject, and/or
    different grade) is always blocked, no exceptions.

    Classrooms are processed grade-by-grade, then stream name
    alphabetically (e.g. "Form 4 Blue" before "Form 4 Red"), so that when
    the second stream's allocation is placed, the scheduler actively
    looks for the slot where the first stream's matching (teacher,
    subject, grade) lesson already sits and tries to land on it - this is
    what makes combining actually happen, rather than the two streams
    merely avoiding a clash in unrelated slots.

    Algorithm (per classroom, subjects interleaved so the same subject
    doesn't cluster on one day):
      - build a "todo" queue from each TeacherSubjectAllocation's
        periods_per_week / double_lesson
      - walk the week's days in round-robin, and for each todo item:
          1. FIRST try to align onto a slot where this exact teacher is
             already teaching this exact subject to a sibling classroom
             in the same grade (the "combine" pass).
          2. Otherwise fall back to the normal search: the first day
             where the subject hasn't already been placed that day
             (skipped for double lessons) AND there's a free block of
             the right size AND the teacher has no clashing booking
             elsewhere (clashing = a different subject or grade).
      - anything that can't be placed after a full pass is reported back
        as "skipped" for manual placement on the grid

    This clears and regenerates only the slots this function created for
    this term/classroom that are still auto_generated=True (hand-placed
    entries are left alone) before writing the new layout.
    """
    ok, gaps = full_allocation_check(term.academic_year)
    if not ok:
        raise ValueError({
            "detail": "Cannot auto-generate: some classrooms still have unallocated subjects.",
            "gaps": [
                {"classroom": str(g["classroom"]), "subjects": [s.name for s in g["subjects"]]}
                for g in gaps
            ],
        })

    lesson_slots_by_day = defaultdict(list)
    for slot in models.PeriodSlot.objects.filter(slot_type=models.PeriodSlot.SlotType.LESSON).order_by(
        "day", "order"
    ):
        lesson_slots_by_day[slot.day].append(slot)
    days = [d for d, _ in models.PeriodSlot.Day.choices if d in lesson_slots_by_day]
    if not days:
        raise ValueError({"detail": "No LESSON period slots configured yet. Set up the timetable structure first."})

    # Deterministic order: grade level sequence, then stream name -
    # e.g. Form 4 Blue is fully placed before Form 4 Red is attempted,
    # so Red's matching allocations have something to combine onto.
    classrooms = models.ClassRoom.objects.filter(academic_year=term.academic_year).select_related(
        "grade_level", "stream"
    ).order_by("grade_level__level_order", "stream__name")

    # Wipe only the auto-generated entries for this term - manual edits survive.
    models.TimetableEntry.objects.filter(term=term, auto_generated=True).delete()

    # period_slot_id -> teacher_id -> [(subject_id, grade_level_id, classroom_id), ...]
    teacher_busy = defaultdict(lambda: defaultdict(list))
    for entry in models.TimetableEntry.objects.filter(term=term).select_related(
        "allocation__subject", "classroom__grade_level"
    ):
        teacher_busy[entry.period_slot_id][entry.allocation.teacher_id].append(
            (entry.allocation.subject_id, entry.classroom.grade_level_id, entry.classroom_id)
        )

    def bookings_compatible(bookings, subject_id, grade_level_id):
        """True if the teacher's existing bookings at this slot are all the
        SAME subject+grade as what we're trying to place (i.e. combinable),
        or if there are no existing bookings at all."""
        if not bookings:
            return True
        return all(b_subject == subject_id and b_grade == grade_level_id for b_subject, b_grade, _ in bookings)

    def has_matching_presence(bookings, subject_id, grade_level_id):
        """True if the teacher already has a compatible booking here that we
        could combine onto (used only for the 'prefer to align' pass)."""
        return bool(bookings) and bookings_compatible(bookings, subject_id, grade_level_id)

    created, skipped = [], []

    for classroom in classrooms:
        allocations = models.TeacherSubjectAllocation.objects.filter(
            classroom=classroom, academic_year=term.academic_year
        ).select_related("teacher", "subject")

        queue = []
        for alloc in allocations:
            periods = alloc.periods_per_week or 5
            if alloc.double_lesson:
                pairs, remainder = divmod(periods, 2)
                queue += [(alloc, 2)] * pairs + ([(alloc, 1)] if remainder else [])
            else:
                queue += [(alloc, 1)] * periods

        # Interleave so the same subject isn't queued back-to-back.
        by_subject = defaultdict(list)
        for item in queue:
            by_subject[item[0].subject_id].append(item)
        interleaved = []
        while any(by_subject.values()):
            for subj_id in list(by_subject):
                if by_subject[subj_id]:
                    interleaved.append(by_subject[subj_id].pop(0))
        queue = interleaved

        day_cycle = cycle(days)
        subjects_placed_today = defaultdict(set)  # day -> {subject_id, ...}

        # Occupied slots for THIS classroom, refreshed as we place entries.
        classroom_occupied = set(
            models.TimetableEntry.objects.filter(classroom=classroom, term=term).values_list(
                "period_slot_id", flat=True
            )
        )

        for alloc, block_size in queue:
            placed = False
            grade_level_id = classroom.grade_level_id

            # ---- Pass 1: try to COMBINE onto a slot where this teacher
            # already teaches this exact subject to a sibling stream of
            # the same grade. ----
            for day in days:
                if placed:
                    break
                if alloc.subject_id in subjects_placed_today[day] and not alloc.double_lesson:
                    continue
                slots = lesson_slots_by_day[day]
                for start in range(len(slots) - block_size + 1):
                    block = slots[start:start + block_size]
                    if any(s.id in classroom_occupied for s in block):
                        continue
                    if not all(
                        has_matching_presence(
                            teacher_busy[s.id].get(alloc.teacher_id, []), alloc.subject_id, grade_level_id
                        )
                        for s in block
                    ):
                        continue
                    for s in block:
                        entry = models.TimetableEntry.objects.create(
                            classroom=classroom, period_slot=s, term=term, allocation=alloc,
                            is_double=(block_size == 2), auto_generated=True,
                        )
                        created.append(entry.id)
                        classroom_occupied.add(s.id)
                        teacher_busy[s.id][alloc.teacher_id].append((alloc.subject_id, grade_level_id, classroom.id))
                    subjects_placed_today[day].add(alloc.subject_id)
                    placed = True
                    break

            if placed:
                continue

            # ---- Pass 2: normal search. A teacher may be placed here only
            # if they have no OTHER-subject/OTHER-grade booking in this
            # slot; a matching (same subject+grade) booking is fine too,
            # it just means Pass 1 will find it next time. ----
            for _ in range(len(days) * 2):  # bounded attempts across the week
                day = next(day_cycle)
                if alloc.subject_id in subjects_placed_today[day] and not alloc.double_lesson:
                    continue
                slots = lesson_slots_by_day[day]
                for start in range(len(slots) - block_size + 1):
                    block = slots[start:start + block_size]
                    if any(s.id in classroom_occupied for s in block):
                        continue
                    if any(
                        not bookings_compatible(
                            teacher_busy[s.id].get(alloc.teacher_id, []), alloc.subject_id, grade_level_id
                        )
                        for s in block
                    ):
                        continue
                    for s in block:
                        entry = models.TimetableEntry.objects.create(
                            classroom=classroom, period_slot=s, term=term, allocation=alloc,
                            is_double=(block_size == 2), auto_generated=True,
                        )
                        created.append(entry.id)
                        classroom_occupied.add(s.id)
                        teacher_busy[s.id][alloc.teacher_id].append((alloc.subject_id, grade_level_id, classroom.id))
                    subjects_placed_today[day].add(alloc.subject_id)
                    placed = True
                    break
                if placed:
                    break
            if not placed:
                skipped.append({
                    "classroom": str(classroom), "subject": alloc.subject.name,
                    "teacher": alloc.teacher.get_full_name(),
                })

    return {"created_count": len(created), "skipped": skipped}


# ---------------------------------------------------------------------------
# ADMIN CROSS-SUBJECT MARK SPREADSHEET
# ---------------------------------------------------------------------------
def get_admin_exam_spreadsheet(classroom: models.ClassRoom, exam: models.Exam) -> dict:
    subject_ids = list(
        models.GradeSubject.objects.filter(grade_level=classroom.grade_level)
        .values_list("subject_id", flat=True)
    )
    subjects = (
        models.Subject.objects.filter(id__in=subject_ids)
        .prefetch_related("papers")
        .order_by("name")
    )
    results = list(models.ExamResult.objects.filter(
        exam=exam, enrollment__classroom=classroom, subject_id__in=subject_ids
    ))
    saved_max = {(r.subject_id, r.paper_id): float(r.max_marks) for r in results}
    setups = {}
    for p in models.ExamPaperSetup.objects.filter(exam=exam, classroom=classroom):
        setups.setdefault(p.subject_id, {})[p.paper_id] = p

    subject_payload = []
    for s in subjects:
        papers = list(s.papers.order_by("paper_number"))
        if papers:
            columns = [
                {"paper_id": p.id, "label": f"{s.code}{p.paper_number}", "max_marks": float(p.max_marks)}
                for p in papers
            ]
        else:
            columns = [{"paper_id": None, "label": s.code, "max_marks": 100.0}]

        own = setups.get(s.id)
        for col in columns:
            row = own.get(col["paper_id"]) if own else None
            col["is_sat"] = bool(row and row.is_sat) if own else True
            col["max_marks"] = (
                float(row.max_marks) if row
                else saved_max.get((s.id, col["paper_id"]), col["max_marks"])
            )

        subject_payload.append({
            "subject_id": s.id,
            "subject_name": s.name,
            "subject_code": s.code,
            "columns": columns,
        })

    # Promoted/graduated students stay on their old class's mark sheet, so
    # previous terms and years can still be entered or corrected.
    enrollments = (
        classroom.enrollments.filter(status__in=RANKABLE_ENROLLMENT_STATUSES)
        .select_related("student__user")
        .order_by("student__user__first_name")
    )
    students = [
        {"enrollment_id": e.id, "admission_no": e.student.admission_no,
         "full_name": e.student.user.get_full_name()}
        for e in enrollments
    ]

    marks = {}
    for r in results:
        marks[f"{r.enrollment_id}:{r.subject_id}:{r.paper_id or 'single'}"] = {
            "marks_obtained": None if r.is_absent or r.marks_obtained is None else float(r.marks_obtained),
            "is_absent": r.is_absent,
        }

    return {
        "classroom": str(classroom),
        "exam": str(exam),
        "subjects": subject_payload,
        "students": students,
        "marks": marks,
    }


@transaction.atomic
def save_admin_exam_spreadsheet(exam: models.Exam, entries: list, entered_by) -> dict:
    """
    entries: [{enrollment_id, subject_id, paper_id|None, max_marks, marks_obtained|None, is_absent}, ...]
    Blank, untouched cells (not absent, marks_obtained None) are skipped
    silently rather than counted as errors - the admin may only be filling
    in some subjects/students in this pass.
    """
    saved, errors = [], []
    for row in entries:
        enrollment_id = row.get("enrollment_id")
        subject_id = row.get("subject_id")
        paper_id = row.get("paper_id")
        max_marks = row.get("max_marks") or 100
        marks_obtained = row.get("marks_obtained")
        is_absent = bool(row.get("is_absent", False))

        if not is_absent and marks_obtained in (None, ""):
            continue

        enrollment = models.Enrollment.objects.filter(pk=enrollment_id).first()
        if not enrollment:
            errors.append({"enrollment_id": enrollment_id, "subject_id": subject_id, "error": "Enrollment not found"})
            continue

        try:
            obj, _ = models.ExamResult.objects.update_or_create(
                exam=exam, enrollment=enrollment, subject_id=subject_id, paper_id=paper_id,
                defaults={
                    "marks_obtained": None if is_absent else marks_obtained,
                    "max_marks": max_marks,
                    "is_absent": is_absent,
                    "entered_by": entered_by,
                },
            )
            saved.append(obj.id)
        except Exception as exc:  # noqa: BLE001
            errors.append({"enrollment_id": enrollment_id, "subject_id": subject_id, "error": str(exc)})

    return {"saved": saved, "errors": errors}


# ---------------------------------------------------------------------------
# LICENSING / SUBSCRIPTIONS
# ---------------------------------------------------------------------------
class LicenseLimitExceeded(Exception):
    pass


def get_school_license(school):
    lic, created = models.License.objects.get_or_create(
        school=school,
        defaults={"tier": models.PlanTier.TRIAL, "trial_ends_at": timezone.now() + timedelta(days=30)},
    )
    if created:
        lic.apply_tier_defaults()
        lic.valid_until = lic.trial_ends_at
        lic.save()
    return lic


def check_license_limit(school, resource, current_count, increment=1):
    """
    resource: "students" | "classrooms_per_year" | "teachers"
    current_count: caller supplies the live count (keeps this function
    query-agnostic - classrooms need scoping by academic_year, students/
    teachers don't).
    """
    lic = get_school_license(school)

    if lic.is_suspended:
        raise LicenseLimitExceeded("This account is suspended. Contact your software provider.")
    if lic.is_expired:
        models.LicenseAuditLog.objects.create(
            school=school, action=models.LicenseAuditLog.Action.EXPIRED,
            detail=f"Blocked action: license expired {lic.valid_until:%Y-%m-%d}.",
        )
        raise LicenseLimitExceeded("Your license has expired. Please renew to continue.")

    limit_field = {
        "students": lic.max_students,
        "classrooms_per_year": lic.max_classrooms_per_year,
        "teachers": lic.max_teachers,
    }[resource]

    if limit_field is None:
        return  # unlimited (Pro)

    if current_count + increment > limit_field:
        models.LicenseAuditLog.objects.create(
            school=school, action=models.LicenseAuditLog.Action.LIMIT_BLOCKED,
            detail=f"{resource}: {current_count}/{limit_field}, tried +{increment}.",
        )
        raise LicenseLimitExceeded(
            f"You've reached your plan's limit of {limit_field} {resource.replace('_', ' ')}. "
            f"Upgrade your plan to add more."
        )


def redeem_license_token(token_str, school, user):
    token = models.LicenseToken.objects.filter(token=token_str, is_active=True).first()
    if not token:
        raise ValueError("Invalid or deactivated code.")
    if token.is_redeemed:
        raise ValueError("This code has already been used.")
    if token.school_id and token.school_id != school.id:
        raise ValueError("This code isn't valid for your school.")

    lic = get_school_license(school)
    lic.tier = token.tier
    lic.apply_tier_defaults()
    for key, value in token.limits_override.items():
        setattr(lic, key, value)
    lic.valid_until = timezone.now() + timedelta(days=30 * token.valid_months)
    lic.is_suspended = False
    lic.save()

    token.school = school
    token.redeemed_at = timezone.now()
    token.redeemed_by = user
    token.save()

    models.LicenseAuditLog.objects.create(
        school=school, action=models.LicenseAuditLog.Action.REDEEMED,
        detail=f"Upgraded to {lic.get_tier_display()}, valid until {lic.valid_until:%Y-%m-%d}.",
        performed_by=user,
    )
    return lic


def _package_dict(package):
    if not package:
        return None
    return {
        "id": package.id,
        "tier": package.tier,
        "tier_display": package.get_tier_display(),
        "monthly_price": package.monthly_price,
        "max_students": package.max_students,
        "max_classrooms_per_year": package.max_classrooms_per_year,
        "max_teachers": package.max_teachers,
        "features": package.features,
    }


def get_license_usage(school):
    lic = get_school_license(school)
    current_year = models.AcademicYear.objects.filter(is_current=True).first()

    student_count = models.StudentProfile.objects.filter(is_active=True).count()
    teacher_count = models.User.objects.filter(role=models.User.Role.TEACHER, is_active_staff=True).count()
    classroom_count = (
        models.ClassRoom.objects.filter(academic_year=current_year).count() if current_year else 0
    )

    def usage_block(used, limit):
        return {"used": used, "limit": limit, "unlimited": limit is None}

    current_package = models.SubscriptionPackage.objects.filter(tier=lic.tier).first()

    return {
        "tier": lic.tier,
        "tier_display": lic.get_tier_display(),
        "valid_until": lic.valid_until,
        "trial_ends_at": lic.trial_ends_at,
        "is_suspended": lic.is_suspended,
        "is_expired": lic.is_expired,
        "usage": {
            "students": usage_block(student_count, lic.max_students),
            "classrooms_this_year": usage_block(classroom_count, lic.max_classrooms_per_year),
            "teachers": usage_block(teacher_count, lic.max_teachers),
        },
        "current_package": _package_dict(current_package),
    }


def list_active_packages():
    return models.SubscriptionPackage.objects.filter(is_active=True).order_by("display_order", "monthly_price")


def get_student_status_label(student: models.StudentProfile) -> str:
    """
    Resolves what to print as a student's "class" on receipts/report views:
    their current classroom, or a terminal status label (Graduated,
    Transferred Out, Dropped) once they're no longer active. Looks at the
    student's MOST RECENT enrollment overall (by academic year), not just
    the one flagged is_current, so a freshly-promoted or freshly-graduated
    student resolves correctly even before the academic year flag rolls over.
    """
    enrollment = (
        models.Enrollment.objects.filter(student=student)
        .select_related("classroom__grade_level", "classroom__stream", "classroom__academic_year")
        .order_by("-academic_year__year", "-id")
        .first()
    )
    if not enrollment:
        return "Not yet enrolled"

    terminal_labels = {
        models.Enrollment.Status.GRADUATED: "Graduated",
        models.Enrollment.Status.TRANSFERRED_OUT: "Transferred Out",
        models.Enrollment.Status.DROPPED: "Dropped",
    }
    return terminal_labels.get(enrollment.status, str(enrollment.classroom))


# ---------------------------------------------------------------------------
# STUDENT CLEARANCE
# ---------------------------------------------------------------------------
def generate_clearance_no() -> str:
    """CLR-<year>-00001, sequential per calendar year."""
    prefix = f"CLR-{timezone.now().year}-"
    last = (
        models.ClearanceApplication.objects.filter(clearance_no__startswith=prefix)
        .order_by("-clearance_no")
        .first()
    )
    next_seq = 1
    if last:
        try:
            next_seq = int(last.clearance_no.split("-")[-1]) + 1
        except ValueError:
            pass
    return f"{prefix}{next_seq:05d}"


def clearance_eligibility(student: models.StudentProfile) -> dict:
    """
    A student may apply for clearance once they have finished their final year:
      - their LATEST enrollment is in a grade with no next grade
        (Form 4 / Grade 12 - the same rule promotions use to graduate a class), and
      - that enrollment is GRADUATED, or is still ACTIVE but the final term of
        its academic year has started.
    Returns {"eligible": bool, "reason": str, "enrollment": Enrollment | None}.
    """
    enrollment = (
        models.Enrollment.objects.filter(student=student)
        .select_related("classroom__grade_level", "academic_year")
        .order_by("-academic_year__year", "-id")
        .first()
    )
    if not enrollment:
        return {"eligible": False, "reason": "You have no enrollment record yet.", "enrollment": None}

    grade = enrollment.classroom.grade_level
    if grade.next_grade_id is not None:
        return {
            "eligible": False,
            "reason": f"Clearance is for students who have finished their final year. You are currently in {grade.name}.",
            "enrollment": enrollment,
        }

    allowed = (models.Enrollment.Status.ACTIVE, models.Enrollment.Status.GRADUATED)
    if enrollment.status not in allowed:
        return {
            "eligible": False,
            "reason": f"Your last enrollment is marked '{enrollment.get_status_display()}', so online clearance "
                      "isn't available. Please see the school office.",
            "enrollment": enrollment,
        }

    if enrollment.status == models.Enrollment.Status.ACTIVE:
        final_term = (
            models.Term.objects.filter(academic_year=enrollment.academic_year).order_by("-term_number").first()
        )
        if not final_term:
            return {
                "eligible": False,
                "reason": "The terms for your final year haven't been set up yet. Please see the school office.",
                "enrollment": enrollment,
            }
        if final_term.start_date > timezone.localdate():
            return {
                "eligible": False,
                "reason": f"Clearance opens when your final term starts on {final_term.start_date:%d %b %Y}.",
                "enrollment": enrollment,
            }

    return {"eligible": True, "reason": "", "enrollment": enrollment}


def _notify_student(student, sender, subject, body):
    """In-app notification for one student, via the existing Communication system."""
    comm = models.Communication.objects.create(
        sender=sender,
        subject=subject,
        body=body,
        category=models.Communication.Category.GENERAL,
        audience_type=models.Communication.AudienceType.INDIVIDUAL,
        include_students=True,
        include_guardians=False,
        send_in_app=True,
        send_sms=False,
        send_email=False,
    )
    comm.target_students.set([student])
    send_communication(comm)


def get_student_clearance_state(student: models.StudentProfile) -> dict:
    """Everything the student's Clearance page needs in one payload."""
    info = clearance_eligibility(student)
    application = (
        models.ClearanceApplication.objects.filter(student=student)
        .select_related("student__user", "enrollment__classroom", "enrollment__academic_year",
                        "reviewed_by", "collected_recorded_by")
        .first()
    )
    enrollment = info["enrollment"]
    balance = get_outstanding_balance(student)  # positive = owes, negative = prepaid

    return {
        "student": {"name": student.user.get_full_name(), "admission_no": student.admission_no},
        "eligible": info["eligible"],
        "reason": info["reason"],
        "class_label": str(enrollment.classroom) if enrollment else None,
        "academic_year": enrollment.academic_year.year if enrollment else None,
        "outstanding_balance": float(balance),
        "can_apply": info["eligible"] and (
            application is None or application.status == models.ClearanceApplication.Status.REJECTED
        ),
        "application": serializers.ClearanceApplicationSerializer(application).data if application else None,
    }


@transaction.atomic
def submit_clearance_application(student: models.StudentProfile, remarks: str = ""):
    """Create the application, or reopen a REJECTED one. Notifies every admin."""
    info = clearance_eligibility(student)
    if not info["eligible"]:
        raise ValueError(info["reason"])

    Status = models.ClearanceApplication.Status
    existing = models.ClearanceApplication.objects.select_for_update().filter(student=student).first()
    if existing and existing.status == Status.PENDING:
        raise ValueError("Your application is already with the administration.")
    if existing and existing.status == Status.CLEARED:
        raise ValueError("You have already been cleared.")

    balance = get_outstanding_balance(student)

    if existing:  # re-applying after being marked Not Cleared
        application = existing
        application.enrollment = info["enrollment"]
        application.status = Status.PENDING
        application.student_remarks = remarks
        application.balance_at_submission = balance
        application.submitted_at = timezone.now()
        application.reviewed_by = None
        application.reviewed_at = None
        application.admin_remarks = ""
        application.clearance_no = None
        application.cleared_with_balance = False
        application.collected_at = None
        application.collected_recorded_by = None
        application.save()
    else:
        application = models.ClearanceApplication.objects.create(
            student=student, enrollment=info["enrollment"], student_remarks=remarks,
            balance_at_submission=balance,
        )

    _notify_admins(
        subject=f"Clearance application: {student.user.get_full_name()}",
        body=f"{student.user.get_full_name()} ({student.admission_no}, {info['enrollment'].classroom}) "
             "has applied for clearance. Review it under Student Clearance.",
    )
    return application


@transaction.atomic
def review_clearance(application, reviewer, decision: str, remarks: str = "", force: bool = False):
    """
    decision: "CLEAR" or "REJECT".
    Clearing a student who still owes fees is blocked unless force=True
    (same pattern as promotion's `force`); the override is recorded on the row.
    Rejecting needs a reason so the student knows what to fix.
    """
    Status = models.ClearanceApplication.Status
    if application.status != Status.PENDING:
        raise ValueError("Only pending applications can be reviewed.")

    remarks = (remarks or "").strip()
    balance = get_outstanding_balance(application.student)

    if decision == "CLEAR":
        if balance > 0 and not force:
            raise ValueError(
                f"This student still owes KES {balance:,.2f}. Ask them to clear the balance first, "
                "or tick the override to clear them anyway."
            )
        application.status = Status.CLEARED
        application.clearance_no = generate_clearance_no()
        application.cleared_with_balance = balance > 0
    elif decision == "REJECT":
        if not remarks:
            raise ValueError("Please give the reason, so the student knows what to fix.")
        application.status = Status.REJECTED
    else:
        raise ValueError("Unknown decision.")

    application.reviewed_by = reviewer
    application.reviewed_at = timezone.now()
    application.admin_remarks = remarks
    application.save()

    if decision == "CLEAR":
        _notify_student(
            application.student, reviewer,
            subject="You have been cleared",
            body=f"Your clearance ({application.clearance_no}) has been approved. Download your clearance "
                 "slip from the Clearance page and bring it with you when you come to collect your certificate."
                 + (f"\n\nNote from the administration: {remarks}" if remarks else ""),
        )
    else:
        _notify_student(
            application.student, reviewer,
            subject="Clearance not approved yet",
            body=f"Your clearance application was not approved: {remarks}\n\n"
                 "Please sort this out and apply again from the Clearance page.",
        )
    return application


@transaction.atomic
def reopen_clearance(application):
    """Send a CLEARED (not yet collected) or REJECTED application back to PENDING, e.g. after a mistake."""
    Status = models.ClearanceApplication.Status
    if application.status == Status.PENDING:
        raise ValueError("This application is already pending.")
    if application.collected_at:
        raise ValueError("The certificate has already been collected, so this clearance can't be reopened.")

    application.status = Status.PENDING
    application.clearance_no = None
    application.cleared_with_balance = False
    application.reviewed_by = None
    application.reviewed_at = None
    application.admin_remarks = ""
    application.save()
    return application


@transaction.atomic
def mark_clearance_collected(application, recorded_by):
    """Stamped by the admin when the student comes in person for their certificate."""
    if application.status != models.ClearanceApplication.Status.CLEARED:
        raise ValueError("Only a cleared student can collect their certificate.")
    if application.collected_at:
        raise ValueError("This certificate has already been marked as collected.")
    application.collected_at = timezone.now()
    application.collected_recorded_by = recorded_by
    application.save(update_fields=["collected_at", "collected_recorded_by"])
    return application


def get_payment_anchor_invoice(student):
    """Most recent invoice - only used to identify the student for a general payment."""
    return (
        models.Invoice.objects.filter(enrollment__student=student)
        .order_by("-fee_structure__term__academic_year__year", "-fee_structure__term__term_number")
        .first()
    )



def _record_payment_shared_receipt(invoice, amount, method, reference, recorded_by, receipt_no):
    """Same steps as record_payment(), but with a receipt number supplied by the caller."""
    payment = models.Payment.objects.create(
        invoice=invoice, amount=amount, method=method, reference=reference,
        recorded_by=recorded_by, receipt_no=receipt_no,
    )
    invoice.amount_paid = invoice.payments.aggregate(total=Sum("amount"))["total"] or 0
    invoice.save(update_fields=["amount_paid"])

    recalculate_student_invoice_chain(invoice.enrollment.student)
    invoice.refresh_from_db()
    return payment



@transaction.atomic
def record_finance_payment(student, amount, method, reference, recorded_by, receipt_no=None):
    """
    FINANCE-DESK ONLY. Pays a student's balance oldest-invoice-first, like
    record_bulk_payment(), but every split piece shares ONE receipt number
    and the whole thing is all-or-nothing. The student portal keeps using
    record_bulk_payment() unchanged.

    receipt_no is normally left empty (a new number is generated). It is
    only passed in by edit_finance_receipt() so a corrected payment keeps
    the receipt number it was originally issued with.
    """
    amount = Decimal(str(amount))
    if amount <= 0:
        raise ValueError("Payment amount must be greater than zero.")

    receipt_no = receipt_no or generate_receipt_no()  # once for the whole payment
    remaining = amount
    payments = []

    while remaining > 0:
        invoice = (
            models.Invoice.objects.filter(enrollment__student=student, amount_due__gt=F("amount_paid"))
            .select_related("fee_structure__term")
            .order_by("fee_structure__term__academic_year__year", "fee_structure__term__term_number")
            .first()
        )
        if not invoice:
            break
        pay_amount = min(remaining, invoice.balance)
        payments.append(
            _record_payment_shared_receipt(invoice, pay_amount, method, reference, recorded_by, receipt_no)
        )
        remaining -= pay_amount

    if remaining > 0:
        # Everything settled and money left over -> prepaid credit on the latest invoice.
        target = (
            models.Invoice.objects.filter(enrollment__student=student)
            .order_by("-fee_structure__term__academic_year__year", "-fee_structure__term__term_number")
            .first()
        )
        if not target:
            raise ValueError("This student has no invoices yet - nothing to pay against.")
        payments.append(
            _record_payment_shared_receipt(target, remaining, method, reference, recorded_by, receipt_no)
        )

    if not payments:
        raise ValueError("This student has no invoices yet - nothing to pay against.")

    # Safety check: recorded must equal received, otherwise the transaction rolls back.
    if sum(p.amount for p in payments) != amount:
        raise ValueError("Payment allocation mismatch - nothing was recorded. Please try again.")

    return payments



@transaction.atomic
def edit_finance_receipt(receipt_no, edited_by, amount, method, reference, admission_no="", reason=""):
    """
    Corrects a finance-desk receipt (amount / method / reference / student).

    Works by "void and re-record", all inside ONE database transaction, so
    every table that depends on a payment stays accurate:

      1. Remove every payment piece that carries this receipt number.
      2. Recompute amount_paid on the invoices those pieces were applied
         to, then rebuild the OLD student's whole invoice chain
         (brought_forward / amount_due for every later term).
      3. Record the corrected payment for the (possibly different) student,
         oldest term first, with the SAME receipt number, the ORIGINAL
         paid_at date and the ORIGINAL cashier.
      4. Write a PaymentEditLog row (who, when, why, before, after).

    If anything fails (unknown student, student has no invoices, duplicate
    M-Pesa code ...) a ValueError is raised and the transaction rolls back,
    so nothing is changed.

    Returns the list of new Payment rows.
    """
    amount = Decimal(str(amount))
    if amount <= 0:
        raise ValueError("Payment amount must be greater than zero.")

    first = (
        models.Payment.objects.filter(receipt_no=receipt_no)
        .select_related("invoice__enrollment__student__user")
        .order_by("id")
        .first()
    )
    if not first:
        raise ValueError("No payment found with that receipt number.")

    old_student = first.invoice.enrollment.student
    group = list(
        models.Payment.objects.filter(receipt_no=receipt_no, invoice__enrollment__student=old_student)
        .order_by("id")
    )

    original_paid_at = group[0].paid_at
    original_recorded_by = group[0].recorded_by
    old_total = sum((p.amount for p in group), Decimal("0"))
    old_data = {
        "admission_no": old_student.admission_no,
        "amount": str(old_total),
        "method": group[0].method,
        "reference": group[0].reference,
        "paid_at": original_paid_at.isoformat(),
    }

    # Which student should this receipt belong to after the edit?
    admission_no = (admission_no or "").strip()
    new_student = old_student
    if admission_no and admission_no != old_student.admission_no:
        new_student = models.StudentProfile.objects.filter(admission_no=admission_no).first()
        if not new_student:
            raise ValueError(f"No student found with admission number {admission_no}.")

    reference = (reference or "").strip()
    if method in payment_methods.METHODS_REQUIRING_MPESA_CODE:
        reference = reference.upper()
        # The same M-Pesa code must not already be used on ANOTHER receipt
        # for this student (this receipt's own pieces are excluded).
        if models.Payment.objects.filter(
            reference__iexact=reference, invoice__enrollment__student=new_student
        ).exclude(receipt_no=receipt_no).exists():
            raise ValueError("This M-Pesa code has already been recorded for this student.")

    # ---- 1. void the old receipt ----
    invoice_ids = {p.invoice_id for p in group}
    models.Payment.objects.filter(pk__in=[p.pk for p in group]).delete()
    for invoice in models.Invoice.objects.filter(pk__in=invoice_ids):
        invoice.amount_paid = invoice.payments.aggregate(total=Sum("amount"))["total"] or 0
        invoice.save(update_fields=["amount_paid"])
    recalculate_student_invoice_chain(old_student)

    # ---- 2. re-record the corrected payment (same receipt number) ----
    payments = record_finance_payment(
        new_student, amount, method, reference, original_recorded_by, receipt_no=receipt_no
    )
    models.Payment.objects.filter(pk__in=[p.pk for p in payments]).update(paid_at=original_paid_at)

    # ---- 3. audit trail ----
    models.PaymentEditLog.objects.create(
        receipt_no=receipt_no,
        edited_by=edited_by,
        reason=(reason or "")[:255],
        old_data=old_data,
        new_data={
            "admission_no": new_student.admission_no,
            "amount": str(amount),
            "method": method,
            "reference": reference,
            "balance_after": str(get_outstanding_balance(new_student)),
        },
    )
    return payments

# ---------------------------------------------------------------------------
# BULK EXAM CREATION
# ---------------------------------------------------------------------------
def bulk_create_exams(term, exam_type, grade_levels, start_date, end_date,
                      name_template="{grade} {type} – Term {term} {year}", is_published=False):
    """
    Creates one Exam per grade level for (term, exam_type). Idempotent:
    grades that already have this exam for this term are skipped, not
    errored, so re-running with an overlapping selection is safe.
    """
    existing = set(
        models.Exam.objects.filter(
            term=term, exam_type=exam_type, grade_level__in=grade_levels
        ).values_list("grade_level_id", flat=True)
    )

    created, skipped = [], []
    ordered = sorted(grade_levels, key=lambda g: (g.curriculum_type, g.level_order))
    with transaction.atomic():
        for grade in ordered:
            if grade.id in existing:
                skipped.append(grade)
                continue
            name = (
                name_template.replace("{grade}", grade.name)
                .replace("{type}", exam_type.name)
                .replace("{term}", str(term.term_number))
                .replace("{year}", str(term.academic_year.year))
            )[:120]
            created.append(models.Exam.objects.create(
                term=term, exam_type=exam_type, grade_level=grade, name=name,
                start_date=start_date, end_date=end_date, is_published=is_published,
            ))
    return {"created": created, "skipped": skipped}




ALUMNI_STREAM_NAME = "Alumni"


def _next_alumni_admission_no() -> str:
    # Non-numeric prefix so it never interferes with generate_admission_no()
    last = (
        models.StudentProfile.objects.filter(admission_no__startswith="ALM-")
        .annotate(_len=Length("admission_no"))
        .order_by("-_len", "-admission_no")
        .first()
    )
    seq = int(last.admission_no.split("-")[1]) + 1 if last else 1
    return f"ALM-{seq:04d}"


@transaction.atomic
def register_alumni_with_balance(
    *, first_name, last_name, gender, leaving_year, balance,
    admission_no="", phone_number="", national_id=None,
    grade_level=None, registered_by=None,
):
    """
    Registers a former student who finished before this system existed, with
    their outstanding fee balance as an OPENING balance. Result is an
    ordinary student/enrollment/invoice, so payments, receipts, ledger and
    reports work with no special cases.
    """
    balance = Decimal(str(balance))
    if balance <= 0:
        raise ValueError("The outstanding balance must be greater than zero.")

    current_year = models.AcademicYear.objects.filter(is_current=True).first()
    if current_year and leaving_year >= current_year.year:
        raise ValueError(
            f"{leaving_year} is not a past year. Students from the current year are "
            "admitted normally, not as alumni."
        )

    if grade_level is None:
        grade_level = (
            models.GradeLevel.objects.filter(
                curriculum_type=models.CurriculumType.LEGACY_844, next_grade__isnull=True
            ).order_by("-level_order").first()
        )
        if grade_level is None:
            raise ValueError("No final-year 8-4-4 grade level (e.g. Form 4) is configured.")

    admission_no = (admission_no or "").strip() or _next_alumni_admission_no()
    if models.StudentProfile.objects.filter(admission_no=admission_no).exists():
        raise ValueError(
            f"Admission number {admission_no} already exists in the system. "
            "Search for that student on the Payment tab instead."
        )
    username = admission_no.replace("/", "-")
    if models.User.objects.filter(username=username).exists():
        raise ValueError(f"The username '{username}' is already taken.")

    # ---- historical calendar scaffolding (created once, reused after) ----
    year, _ = models.AcademicYear.objects.get_or_create(
        year=leaving_year,
        defaults={"start_date": date(leaving_year, 1, 1), "end_date": date(leaving_year, 12, 31),
                  "is_current": False},
    )
    term, _ = models.Term.objects.get_or_create(
        academic_year=year, term_number=3,
        defaults={"start_date": date(leaving_year, 9, 1), "end_date": date(leaving_year, 11, 30),
                  "is_current": False},
    )
    stream, _ = models.Stream.objects.get_or_create(name=ALUMNI_STREAM_NAME)
    classroom, _ = models.ClassRoom.objects.get_or_create(
        grade_level=grade_level, stream=stream, academic_year=year
    )
    # Zero-value structure only so the Invoice has its required FK.
    fee_structure, _ = models.FeeStructure.objects.get_or_create(
        grade_level=grade_level, term=term, defaults={"total_amount": Decimal("0")}
    )

    user = models.User.objects.create(
        username=username, first_name=first_name, last_name=last_name,
        phone_number=phone_number or "", national_id=national_id or None,
        role=models.User.Role.STUDENT,
    )
    user.set_password(admission_no)   # same convention as normal admissions
    user.save()

    profile = models.StudentProfile.objects.create(
        user=user, admission_no=admission_no, gender=gender,
        curriculum_type=grade_level.curriculum_type,
        date_admitted=date(leaving_year, 1, 1),
        is_active=False,   # keeps alumni out of license counts, dashboards, gatepass
    )
    enrollment = models.Enrollment.objects.create(
        student=profile, classroom=classroom, academic_year=year,
        status=models.Enrollment.Status.GRADUATED,
        remarks=f"Alumni arrears registered by "
                f"{registered_by.get_full_name() if registered_by else 'system'} "
                f"on {timezone.localdate():%d %b %Y}. Opening balance KES {balance:,.2f}.",
    )
    invoice = models.Invoice.objects.create(
        enrollment=enrollment, fee_structure=fee_structure,
        brought_forward=balance, amount_due=balance, amount_paid=Decimal("0"),
    )
    return profile, invoice



@transaction.atomic
def record_misc_payment(*, student, payer_name, payer_phone, term, method, reference,
                        recorded_by, lines, note=""):
    if not student and not payer_name.strip():
        raise ValueError("Select a student or enter the payer's name.")
    if not lines:
        raise ValueError("Add at least one item.")

    prepared, total = [], Decimal("0")
    for row in lines:
        item = models.ChargeItem.objects.filter(pk=row["item_id"], is_active=True).first()
        if not item:
            raise ValueError("One of the items is no longer available.")
        qty = int(row.get("quantity") or 1)
        price = Decimal(str(row.get("unit_price") if row.get("unit_price") is not None else item.default_price))
        if qty < 1 or price <= 0:
            raise ValueError(f"Invalid quantity or price for {item.name}.")
        prepared.append((item, qty, price))
        total += qty * price

    payment = models.MiscPayment.objects.create(
        receipt_no=generate_receipt_no(), student=student,
        payer_name=payer_name.strip(), payer_phone=payer_phone.strip(),
        term=term, total_amount=total, method=method,
        reference=reference, note=note, recorded_by=recorded_by,
    )
    for item, qty, price in prepared:
        models.MiscPaymentLine.objects.create(
            payment=payment, item=item, description=item.name, quantity=qty, unit_price=price,
        )
    return payment


def misc_receipt_payload(payment):
    """Same shape as _finance_receipt_payload, so the existing PDF builder works unchanged."""
    student = payment.student
    return {
        "kind": "OTHER",
        "payment_id": payment.id,
        "receipt_no": payment.receipt_no,
        "amount": str(payment.total_amount),
        "method": payment.method,
        "reference": payment.reference,
        "paid_at": payment.paid_at,
        "student_name": student.user.get_full_name() if student else payment.payer_name,
        "admission_no": student.admission_no if student else "-",
        "classroom": get_student_status_label(student) if student else "-",
        "term": str(payment.term) if payment.term else "-",
        "allocations": [
            {"term": f"{l.description} x{l.quantity}" if l.quantity > 1 else l.description,
             "amount": str(l.amount)}
            for l in payment.lines.all()
        ],
        "recorded_by_name": payment.recorded_by.get_full_name() if payment.recorded_by else "-",
        "qr_code_base64": generate_receipt_qr_base64(payment),  # only uses .receipt_no
        "balance": None,   # no fee balance on a non-fee receipt
    }



@transaction.atomic
def save_paper_setup(exam, classroom, subject_id, papers, user):
    valid = set(models.SubjectPaper.objects.filter(subject_id=subject_id).values_list("id", flat=True))
    if not any(p.get("is_sat") for p in papers):
        raise ValueError("At least one paper must be sat.")
    for p in papers:
        paper_id = p.get("paper_id")
        if paper_id is not None and paper_id not in valid:
            raise ValueError("A paper does not belong to this subject.")
        try:
            out_of = Decimal(str(p.get("max_marks")))
        except InvalidOperation:
            raise ValueError("Enter a valid 'out of' value.")
        if not 0 < out_of <= 1000:
            raise ValueError("'Out of' must be between 1 and 1000.")
        is_sat = bool(p.get("is_sat"))
        models.ExamPaperSetup.objects.update_or_create(
            exam=exam, classroom=classroom, subject_id=subject_id, paper_id=paper_id,
            defaults={"max_marks": out_of, "is_sat": is_sat, "updated_by": user},
        )
        results = models.ExamResult.objects.filter(
            exam=exam, enrollment__classroom=classroom, subject_id=subject_id, paper_id=paper_id
        )
        if not is_sat:
            results.delete()
        elif results.filter(marks_obtained__gt=out_of).exists():
            raise ValueError(f"Some saved marks are higher than {out_of}. Correct them first.")
        else:
            results.update(max_marks=out_of)


@transaction.atomic
def add_subject_paper(subject):
    papers = list(subject.papers.order_by("paper_number"))
    if not papers:
        first = models.SubjectPaper.objects.create(subject=subject, paper_number=1, name="Paper 1")
        # existing single-column marks become Paper 1
        models.ExamResult.objects.filter(subject=subject, paper__isnull=True).update(paper=first)
        models.ExamPaperSetup.objects.filter(subject=subject, paper__isnull=True).update(paper=first)
        papers = [first]
    number = papers[-1].paper_number + 1
    models.SubjectPaper.objects.create(subject=subject, paper_number=number, name=f"Paper {number}")
    subject.has_papers = True
    subject.save(update_fields=["has_papers"])


# ---------------------------------------------------------------------------
# PAYROLL
# ---------------------------------------------------------------------------
def payable_days(employee, year: int, month: int):
    """(days to pay, days in month). Joining or leaving mid-month pro-rates the pay."""
    days_in_month = calendar.monthrange(year, month)[1]
    first, last = date(year, month, 1), date(year, month, days_in_month)
    start = max(first, employee.join_date or first)
    end = min(last, employee.left_date or last)
    return max(0, (end - start).days + 1), days_in_month


def net_for(basic, allowance_total, days_paid: int, days_in_month: int) -> Decimal:
    full = Decimal(basic) + Decimal(allowance_total)
    return (full * days_paid / days_in_month).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


@transaction.atomic
def prepare_payroll(year: int, month: int, user) -> models.PayrollRun:
    """
    Builds (or rebuilds) the draft for a month. People already in a PAID run
    for that month are skipped, so nobody can be paid twice.
    """
    # lock the employee rows so two people preparing at once can't make two drafts
    list(models.Employee.objects.select_for_update().values_list("id", flat=True))

    run = models.PayrollRun.objects.filter(year=year, month=month, status=models.PayrollRun.Status.DRAFT).first()
    paid_ids = set(
        models.PayrollItem.objects.filter(run__year=year, run__month=month, run__status=models.PayrollRun.Status.PAID)
        .values_list("employee_id", flat=True)
    )
    first = date(year, month, 1)
    employees = (
        models.Employee.objects.filter(Q(is_active=True) | Q(left_date__gte=first))
        .exclude(id__in=paid_ids).exclude(is_removed=True).prefetch_related("allowances")
    )

    items = []
    for e in employees:
        days, total_days = payable_days(e, year, month)
        allowances = [{"name": a.name, "amount": float(a.amount)} for a in e.allowances.all()]
        allowance_total = sum((a.amount for a in e.allowances.all()), Decimal("0"))
        if days == 0 or e.basic_salary + allowance_total <= 0:
            continue
        items.append(models.PayrollItem(
            employee=e, full_name=e.full_name, job_title=e.job_title, pay_account=e.pay_account,
            basic_salary=e.basic_salary, allowances=allowances, allowance_total=allowance_total,
            days_paid=days, days_in_month=total_days,
            net_pay=net_for(e.basic_salary, allowance_total, days, total_days),
        ))

    if not items:
        raise ValueError(
            "Nobody to pay: everyone eligible is already paid for this month, or has no salary set."
        )
    if run is None:
        run = models.PayrollRun.objects.create(year=year, month=month, created_by=user)
    else:
        run.items.all().delete()
    for item in items:
        item.run = run
    models.PayrollItem.objects.bulk_create(items)
    return run

# ===========================================================================
# SCHOOL SETUP: Playgroup to Grade 12 (CBC), alongside 8-4-4
# Only ADDS what is missing. Grades that already have subjects, grading scales
# or a next grade are left exactly as they are.
# ===========================================================================
# (name, education level). level_order is used for sorting only.
CBC_GRADES = [("Playgroup", "PRE"), ("PP1", "PRE"), ("PP2", "PRE")] + [
    (f"Grade {n}", "LP" if n <= 3 else "UP" if n <= 6 else "JSS" if n <= 9 else "SSS")
    for n in range(1, 13)
]

# level: [(subject name, code, compulsory)]
CBC_SUBJECTS = {
    "PRE": [
        ("Language Activities", "LANG-ACT", True), ("Mathematical Activities", "MATH-ACT", True),
        ("Environmental Activities", "ENV-ACT", True), ("Creative Activities", "CRE-ACT", True),
        ("Religious Activities", "REL-ACT", True),
    ],
    "LP": [
        ("English Language Activities", "ENG-ACT", True), ("Kiswahili Language Activities", "KIS-ACT", True),
        ("Indigenous Language Activities", "IND-ACT", False), ("Mathematical Activities", "MATH-ACT", True),
        ("Environmental Activities", "ENV-ACT", True), ("Religious Education Activities", "RE-ACT", True),
        ("Creative Activities", "CRE-ACT", True),
    ],
    "UP": [
        ("English", "ENG", True), ("Kiswahili", "KIS", True), ("Mathematics", "MATH", True),
        ("Religious Education", "RE", True), ("Science and Technology", "SCI-TECH", True),
        ("Agriculture", "AGRI", True), ("Social Studies", "SST", True), ("Creative Arts", "CART", True),
    ],
    "JSS": [
        ("English", "ENG", True), ("Kiswahili", "KIS", True), ("Mathematics", "MATH", True),
        ("Religious Education", "RE", True), ("Social Studies", "SST", True),
        ("Integrated Science", "INT-SCI", True), ("Pre-Technical Studies", "PRE-TECH", True),
        ("Agriculture", "AGRI", True), ("Creative Arts and Sports", "CAS", True),
    ],
    "SSS": [
        ("English", "ENG", True), ("Kiswahili", "KIS", True), ("Mathematics", "MATH", True),
        ("Community Service Learning", "CSL", True),
        ("Biology", "BIO", False), ("Chemistry", "CHEM", False), ("Physics", "PHY", False),
        ("General Science", "GSCI", False), ("Agriculture", "AGRI", False),
        ("Computer Studies", "COMP", False), ("Home Science", "HSCI", False),
        ("History and Citizenship", "HIST", False), ("Geography", "GEOG", False),
        ("Business Studies", "BUS", False), ("Christian Religious Education", "CRE", False),
        ("Islamic Religious Education", "IRE", False), ("Literature in English", "LIT", False),
        ("Fasihi ya Kiswahili", "FAS", False), ("French", "FRE", False),
        ("Sports and Recreation", "SPORT", False), ("Music and Dance", "MUSIC", False),
        ("Theatre and Film", "THEATRE", False), ("Fine Arts", "FART", False),
    ],
}

CBC_PATHWAYS = {
    ("STEM", "STEM"): ["BIO", "CHEM", "PHY", "GSCI", "AGRI", "COMP", "HSCI"],
    ("Social Sciences", "SOCIAL"): ["HIST", "GEOG", "BUS", "CRE", "IRE", "LIT", "FAS", "FRE"],
    ("Arts & Sports Science", "ARTS_SPORTS"): ["SPORT", "MUSIC", "THEATRE", "FART"],
}


def _setup_subject(name, code, level, made):
    cbc = models.CurriculumType.CBC
    for subject in models.Subject.objects.filter(curriculum_type=cbc, name__iexact=name).order_by("id"):
        if subject.education_levels and level not in subject.education_levels:
            if subject.id not in made:
                continue
            subject.education_levels = subject.education_levels + [level]
            subject.save(update_fields=["education_levels"])
        return subject
    free = code
    suffix = 2
    while models.Subject.objects.filter(curriculum_type=cbc, code__iexact=free).exists():
        free = f"{code}-{suffix}"
        suffix += 1
    subject = models.Subject.objects.create(name=name, code=free, curriculum_type=cbc, education_levels=[level])
    made.add(subject.id)
    return subject


@transaction.atomic
def setup_cbc_school(term, user) -> dict:
    """term = first term the new grading scales apply from."""
    cbc = models.CurriculumType.CBC
    done = {"grades": 0, "subjects": 0, "offerings": 0, "grading_scales": 0, "skipped_grades": []}
    made = set()

    grades = []
    for order, (name, level) in enumerate(CBC_GRADES, start=1):
        grade = models.GradeLevel.objects.filter(curriculum_type=cbc, name__iexact=name).first()
        if grade is None:
            grade = models.GradeLevel.objects.create(
                name=name, curriculum_type=cbc, education_level=level, level_order=order)
            done["grades"] += 1
        elif (grade.level_order, grade.education_level) != (order, level):
            grade.level_order, grade.education_level = order, level
            grade.save(update_fields=["level_order", "education_level"])
        grades.append(grade)

    for grade, following in zip(grades, grades[1:]):
        if grade.next_grade_id is None:
            grade.next_grade = following
            grade.save(update_fields=["next_grade"])

    pathways = {}
    for (name, code) in CBC_PATHWAYS:
        pathways[code] = (models.Pathway.objects.filter(Q(code__iexact=code) | Q(name__iexact=name)).first()
                          or models.Pathway.objects.create(name=name, code=code))
    pathway_of = {c: pathways[code] for (_n, code), codes in CBC_PATHWAYS.items() for c in codes}

    for grade in grades:
        level = grade.education_level
        if models.GradeSubject.objects.filter(grade_level=grade).exists():
            done["skipped_grades"].append(grade.name)
        else:
            for name, code, compulsory in CBC_SUBJECTS[level]:
                subject = _setup_subject(name, code, level, made)
                if level == "SSS" and not compulsory and subject.pathway_id is None and code in pathway_of:
                    subject.pathway = pathway_of[code]
                    subject.save(update_fields=["pathway"])
                _, created = models.GradeSubject.objects.get_or_create(
                    grade_level=grade, subject=subject, defaults={"is_compulsory": compulsory})
                done["offerings"] += int(created)
            if level == "SSS":
                # four core subjects plus three from one pathway
                models.SubjectSelectionRule.objects.get_or_create(grade_level=grade, defaults={
                    "requires_pathway": True, "min_optional_subjects": 3, "max_optional_subjects": 3,
                    "min_total_subjects": 7, "max_total_subjects": 7})

        if term and not models.GradingScheme.objects.filter(grade_level=grade, subject__isnull=True).exists():
            bands = cbc_default_bands(grade)
            scheme = models.GradingScheme.objects.create(
                name=f"{grade.name} CBC {len(bands)}-level scale", curriculum_type=cbc, grade_level=grade,
                effective_from_term=term, status=models.GradingScheme.Status.PUBLISHED,
                created_by=user, published_at=timezone.now())
            for lo, hi, letter, points, remark in bands:
                models.GradingBand.objects.create(
                    scheme=scheme, min_percentage=Decimal(str(lo)), max_percentage=Decimal(str(hi)),
                    grade_letter=letter, points=points, remark=remark)
            done["grading_scales"] += 1

    done["subjects"] = len(made)
    clear_grading_cache()
    return done
