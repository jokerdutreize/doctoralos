"""
Replace every patient's name with a random, sex-matched fictitious name.

Meant for a COPY of the database that will be deployed or shared, never for the
clinical original:

    cp db.sqlite3 ~/.dtl-local/prod_seed.sqlite3
    DATABASE_URL=sqlite:///C:/Users/me/.dtl-local/prod_seed.sqlite3 \
        python manage.py pseudonymize_patients --confirm

It refuses to run on core/db.sqlite3. Names come from a cryptographic RNG and no
mapping is kept, so the change cannot be reversed from the copy. Clinical values,
patient IDs and dates are not touched. Also clears name-like free-text fields (emergency contact, phone, address,
insurance number) and rewrites the patient name stored on notifications.
"""
import secrets
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import connection, transaction

from notifications.models import Notification
from patients.models import Patient

MALE = """James John Robert Michael William David Richard Joseph Thomas Charles Daniel Matthew Anthony Mark
Paul Steven Andrew Joshua Kenneth Kevin Brian George Timothy Ronald Edward Jason Jeffrey Ryan Jacob Gary
Nicholas Eric Jonathan Stephen Larry Justin Scott Brandon Benjamin Samuel Gregory Alexander Patrick Frank
Raymond Jack Dennis Jerry Tyler Aaron Henry Adam Nathan Peter Zachary Kyle Walter Harold Carl Arthur""".split()
FEMALE = """Mary Patricia Jennifer Linda Elizabeth Barbara Susan Jessica Sarah Karen Lisa Nancy Betty Sandra
Margaret Ashley Kimberly Emily Donna Michelle Carol Amanda Melissa Deborah Stephanie Rebecca Sharon Laura
Cynthia Dorothy Amy Kathleen Angela Shirley Emma Brenda Pamela Nicole Anna Samantha Katherine Christine
Debra Rachel Carolyn Janet Maria Olivia Heather Helen Catherine Diane Julie Victoria Joyce Lauren Kelly
Christina Ruth Joan Virginia Judith Evelyn""".split()
LAST = """Smith Johnson Williams Brown Jones Garcia Miller Davis Rodriguez Martinez Hernandez Lopez Gonzalez
Wilson Anderson Thomas Taylor Moore Jackson Martin Lee Perez Thompson White Harris Sanchez Clark Ramirez
Lewis Robinson Walker Young Allen King Wright Scott Torres Nguyen Hill Flores Green Adams Nelson Baker Hall
Rivera Campbell Mitchell Carter Roberts Gomez Phillips Evans Turner Diaz Parker Cruz Edwards Collins Reyes
Stewart Morris Morales Murphy Cook Rogers Gutierrez Ortiz Morgan Cooper Peterson Bailey Reed Kelly Howard
Ramos Kim Cox Ward Richardson Watson Brooks Chavez Wood James Bennett Gray Mendoza Ruiz Hughes Price
Alvarez Castillo Sanders Patel Myers Long Ross Foster Jimenez Powell Jenkins Perry Russell Sullivan Bell
Coleman Butler Henderson Barnes Gonzales Fisher Vasquez Simmons Romero Jordan Patterson Alexander Hamilton
Graham Reynolds Griffin Wallace Moreno West Cole Hayes Bryant Herrera Gibson Ellis Tran Medina Aguilar
Stevens Murray Ford Castro Marshall Owens Harrison Fernandez McDonald Woods Washington Kennedy Wells Vargas
Henry Chen Freeman Webb Tucker Guzman Burns Crawford Olson Simpson Porter Hunter Gordon Mendez Silva Shaw
Snyder Mason Dixon Munoz Hunt Hicks Holmes Palmer Wagner Black Robertson Boyd Rose Stone Salazar Fox Warren
Mills Meyer Rice Schmidt Garza Daniels Ferguson Nichols Stephens Soto Weaver Ryan Gardner Payne Grant Dunn""".split()


class Command(BaseCommand):
    help = "Replace patient names with random fictitious names (on a database copy only)."

    def add_arguments(self, parser):
        parser.add_argument("--confirm", action="store_true", help="Actually write the changes.")

    def handle(self, *args, **opts):
        db = connection.settings_dict
        original = (settings.BASE_DIR / "db.sqlite3").resolve()
        if db["ENGINE"].endswith("sqlite3") and str(db["NAME"]) and \
                Path(str(db["NAME"])).resolve() == original:
            raise CommandError(f"Refusing to pseudonymize the original database ({original}). "
                               "Copy it and point DATABASE_URL at the copy.")
        self.stdout.write(f"Target: {connection.vendor} {db['NAME']}")

        rng = secrets.SystemRandom()
        patients = list(Patient.objects.all().only("pk", "sex", "name"))
        old_names = {p.name for p in patients if p.name}
        used, new = set(), {}
        for p in patients:
            firsts = MALE if p.sex == 1 else FEMALE if p.sex == 2 else rng.choice([MALE, FEMALE])
            while True:
                first, last = rng.choice(firsts), rng.choice(LAST)
                full = f"{first} {last}"
                if full not in used and full not in old_names:
                    break
            used.add(full)
            new[p.pk] = (first, last, full)

        self.stdout.write(f"{len(patients)} patients; example: {patients[0].name!r} -> {new[patients[0].pk][2]!r}"
                          if patients else "No patients.")
        if not opts["confirm"]:
            self.stdout.write("Dry run. Add --confirm to write.")
            return

        with transaction.atomic():
            for p in patients:
                first, last, full = new[p.pk]
                Patient.objects.filter(pk=p.pk).update(
                    name=full, first_name=first, last_name=last,
                    emergency_contact_name="", emergency_contact_phone="", phone="", address="",
                    insurance_number="")
            n_notif = 0
            for n in Notification.objects.exclude(patient_name=""):
                pid = n.patient_db_id
                n.patient_name = new[pid][2] if pid in new else ""
                n.save(update_fields=["patient_name"])
                n_notif += 1
        self.stdout.write(self.style.SUCCESS(f"Renamed {len(patients)} patients; {n_notif} notification(s) updated."))
