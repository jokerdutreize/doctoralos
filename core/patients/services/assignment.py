"""Patient → doctor assignment with history and audit trail."""
from django.db import transaction
from django.utils import timezone

from accounts import rbac
from audit.utils import log_action
from ..models import Patient, PatientAssignment


class AssignmentError(ValueError):
    pass


def validate_doctor(doctor):
    if doctor is None:
        return
    if doctor.role not in rbac.DOCTOR_ROLES:
        raise AssignmentError("Patients can only be assigned to users with the doctor role.")
    if not doctor.is_active:
        raise AssignmentError("Cannot assign patients to a deactivated doctor.")


@transaction.atomic
def assign_patient(patient: Patient, doctor, *, by, request=None, note: str = "") -> bool:
    """
    Set ``patient.primary_doctor`` to ``doctor`` (or None to unassign).
    Returns False when nothing changed.
    """
    validate_doctor(doctor)
    if patient.primary_doctor_id == (doctor.pk if doctor else None):
        return False

    previous = patient.primary_doctor
    now = timezone.now()
    PatientAssignment.objects.filter(patient=patient, ended_at__isnull=True).update(ended_at=now)
    if doctor is not None:
        PatientAssignment.objects.create(patient=patient, doctor=doctor,
                                         assigned_by=by, note=note[:255])

    patient.primary_doctor = doctor
    patient.updated_by = by
    patient.save(update_fields=["primary_doctor", "updated_by", "updated_at"])

    prev_name = previous.get_full_name() if previous else "unassigned"
    new_name  = doctor.get_full_name() if doctor else "unassigned"
    verb = "Reassigned" if previous and doctor else ("Assigned" if doctor else "Unassigned")
    log_action(request, "ASSIGN", patient,
               f"{verb} patient {patient.patient_id} ({patient.name}): {prev_name} → {new_name}",
               changes={"primary_doctor": [previous.pk if previous else None,
                                           doctor.pk if doctor else None],
                        "note": note},
               user=by)
    return True
