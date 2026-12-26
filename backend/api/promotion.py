"""
Whole-school promotion (api/promotion.py).

Moves every class of one academic year into the next year in ONE transaction,
using a fixed number of bulk queries whether there are 100 or 3000 students.
Rules match the single-class promotion in services.py:
  - same stream, grade_level.next_grade, year + 1
  - no next_grade (Grade 12 / Form 4) -> students are GRADUATED
  - PromotionRule minimum average applies unless force=True
  - a class with a ClassroomPromotion record is never promoted twice
"""
from django.db import transaction

from . import models

BATCH = 1000


def _build_plan(from_year: int, curriculum: str, force: bool):
    """Reads only. Works out what would happen to every class and student."""
    classrooms = models.ClassRoom.objects.filter(academic_year__year=from_year).select_related(
        "grade_level__next_grade", "grade_level__promotion_rule", "stream", "academic_year"
    ).order_by("grade_level__curriculum_type", "grade_level__level_order", "stream__name")
    if curriculum:
        classrooms = classrooms.filter(grade_level__curriculum_type=curriculum)
    classrooms = list(classrooms)
    if not classrooms:
        raise ValueError(f"No classes found for {from_year}.")

    class_ids = [c.id for c in classrooms]
    to_year = models.AcademicYear.objects.filter(year=from_year + 1).first()
    done = set(models.ClassroomPromotion.objects.filter(source_classroom_id__in=class_ids)
               .values_list("source_classroom_id", flat=True))

    students = {}
    active = models.Enrollment.objects.filter(
        classroom_id__in=class_ids, status=models.Enrollment.Status.ACTIVE
    )
    for row in active.values(
        "id", "classroom_id", "student_id", "student__admission_no",
        "student__user__first_name", "student__user__last_name",
    ):
        students.setdefault(row["classroom_id"], []).append(row)

    taken = set()  # students who already have an enrollment in the new year
    if to_year:
        taken = set(models.Enrollment.objects.filter(
            academic_year=to_year, student_id__in=active.values("student_id")
        ).values_list("student_id", flat=True))

    averages = {}  # latest ENDTERM average per enrollment
    if not force:
        for enrollment_id, average in models.TermPositionRanking.objects.filter(
            enrollment__in=active, checkpoint="ENDTERM"
        ).order_by("term__term_number").values_list("enrollment_id", "average_marks"):
            averages[enrollment_id] = average

    targets = {}
    if to_year:
        targets = {(c.grade_level_id, c.stream_id): c.id
                   for c in models.ClassRoom.objects.filter(academic_year=to_year)}

    classes, skipped = [], []
    for c in classrooms:
        grade, rows = c.grade_level, students.get(c.id, [])
        next_grade = grade.next_grade
        item = {
            "classroom": c, "next_grade": next_grade, "graduating": next_grade is None,
            "student_count": len(rows), "eligible": [], "held_back": 0,
            "target_exists": bool(next_grade and (next_grade.id, c.stream_id) in targets),
            "problem": None,
        }
        classes.append(item)

        if c.id in done:
            item["problem"] = "Already promoted"
        elif not rows:
            item["problem"] = "No active students"
        elif next_grade and next_grade.curriculum_type != grade.curriculum_type:
            item["problem"] = "Next grade is in a different curriculum (fix it under Grade Levels)"
        elif next_grade and not to_year:
            item["problem"] = f"Academic year {from_year + 1} is not set up yet"
        if item["problem"]:
            continue

        if next_grade is None:
            item["eligible"] = rows
            continue

        rule = getattr(grade, "promotion_rule", None)
        for row in rows:
            reason = None
            average = averages.get(row["id"])
            if row["student_id"] in taken:
                reason = f"Already enrolled in {from_year + 1}"
            elif rule and not force and (average is None or average < rule.minimum_average_percentage):
                reason = f"Below the minimum average of {rule.minimum_average_percentage}%"

            if reason:
                item["held_back"] += 1
                name = f'{row["student__user__first_name"]} {row["student__user__last_name"]}'.strip()
                skipped.append({
                    "admission_no": row["student__admission_no"], "name": name,
                    "classroom": str(c), "reason": reason,
                })
            else:
                item["eligible"].append(row)

    return to_year, targets, classes, skipped


def _summary(from_year, classes, skipped):
    out = []
    for item in classes:
        c, next_grade = item["classroom"], item["next_grade"]
        out.append({
            "classroom_id": c.id,
            "source": f"{c.grade_level.name} {c.stream.name}",
            "target": f"{next_grade.name} {c.stream.name}" if next_grade else "Graduate",
            "graduating": item["graduating"],
            "target_exists": item["target_exists"],
            "student_count": item["student_count"],
            "moving": len(item["eligible"]),
            "held_back": item["held_back"],
            "problem": item["problem"],
        })
    return {
        "from_year": from_year,
        "to_year": from_year + 1,
        "classes": out,
        "skipped": skipped,
        "totals": {
            "classes": sum(1 for c in out if c["moving"]),
            "promote": sum(c["moving"] for c in out if not c["graduating"]),
            "graduate": sum(c["moving"] for c in out if c["graduating"]),
            "held_back": len(skipped),
        },
    }


def preview_promotion(from_year: int, curriculum: str = "", force: bool = False) -> dict:
    _, _, classes, skipped = _build_plan(from_year, curriculum, force)
    return _summary(from_year, classes, skipped)


@transaction.atomic
def promote_all(from_year: int, curriculum: str = "", force: bool = False, promoted_by=None) -> dict:
    # Lock the source classes so two clicks (or two admins) cannot run at once
    list(models.ClassRoom.objects.select_for_update()
         .filter(academic_year__year=from_year).values_list("id", flat=True))

    to_year, targets, classes, skipped = _build_plan(from_year, curriculum, force)
    moving = [item for item in classes if item["eligible"]]
    if not moving:
        raise ValueError("There is nobody to promote. Check the preview.")

    # 1. Create any missing classes in the new year
    missing = {
        (i["next_grade"].id, i["classroom"].stream_id)
        for i in moving if i["next_grade"]
    } - set(targets)
    if missing:
        models.ClassRoom.objects.bulk_create(
            [models.ClassRoom(grade_level_id=g, stream_id=s, academic_year=to_year) for g, s in missing],
            ignore_conflicts=True,
        )
        # re-read: MySQL does not return ids from bulk_create
        targets = {(c.grade_level_id, c.stream_id): c.id
                   for c in models.ClassRoom.objects.filter(academic_year=to_year)}

    promoted_ids, graduated_ids, new_rows, records = [], [], [], []
    for item in moving:
        c, next_grade = item["classroom"], item["next_grade"]
        target_id = targets[(next_grade.id, c.stream_id)] if next_grade else None
        for row in item["eligible"]:
            if next_grade:
                promoted_ids.append(row["id"])
                new_rows.append(models.Enrollment(
                    student_id=row["student_id"], classroom_id=target_id, academic_year=to_year,
                    status=models.Enrollment.Status.ACTIVE, promoted_from_id=row["id"],
                ))
            else:
                graduated_ids.append(row["id"])
        records.append(models.ClassroomPromotion(
            source_classroom=c, target_classroom_id=target_id,
            promoted_by=promoted_by, student_count=len(item["eligible"]),
        ))

    # 2. Close the old enrollments, 3. open the new ones, 4. remember the classes
    models.Enrollment.objects.filter(id__in=promoted_ids).update(status=models.Enrollment.Status.PROMOTED)
    models.Enrollment.objects.filter(id__in=graduated_ids).update(status=models.Enrollment.Status.GRADUATED)
    models.Enrollment.objects.bulk_create(new_rows, batch_size=BATCH)
    models.ClassroomPromotion.objects.bulk_create(records)

    return _summary(from_year, classes, skipped)