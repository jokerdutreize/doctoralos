"""Open one PatientAssignment row for every patient that already has a doctor."""
from django.db import migrations


def forwards(apps, schema_editor):
    Patient = apps.get_model("patients", "Patient")
    PatientAssignment = apps.get_model("patients", "PatientAssignment")
    rows = [
        PatientAssignment(patient_id=p.id, doctor_id=p.primary_doctor_id,
                          note="Initial assignment (pre-existing)")
        for p in Patient.objects.filter(primary_doctor__isnull=False).only("id", "primary_doctor_id")
        if not PatientAssignment.objects.filter(patient_id=p.id).exists()
    ]
    PatientAssignment.objects.bulk_create(rows, batch_size=500)


class Migration(migrations.Migration):
    dependencies = [("patients", "0005_patient_archived_at_patient_archived_by_and_more")]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
