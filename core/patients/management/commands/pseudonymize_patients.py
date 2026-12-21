"""
Replace every patient's name with a random, sex-matched fictitious name.

Meant for a COPY of the database that will be deployed or shared, never for the
clinical original:

    cp db.sqlite3 ~/.dtl-local/prod_seed.sqlite3
    DATABASE_URL=sqlite:///C:/Users/me/.dtl-local/prod_seed.sqlite3 \
        python manage.py pseudonymize_patients --confirm

It refuses to run on core/db.sqlite3. Names come from a cryptographic RNG and no
mapping is kept, so the change cannot be reversed from the copy. Clinical values,
dates are not touched. Also clears name-like free-text fields (emergency contact, phone, address,
insurance number) and rewrites the patient name stored on notifications.

With --ids, also replaces patient IDs (PS1234567, or SLT-PS1234567 for the SLT
program) and hospitalization numbers (HN1234567), and rewrites every copy of an
old identifier found as a whole word in any text field of any table (for example
the source value of a data-quality flag). Values that are not identifiers
(fragments such as "2018-09-" left by the shifted import) are kept.
"""
import re
import secrets
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.apps import apps
from django.db import connection, models, transaction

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

SKIP_APPS = {"sessions", "token_blacklist", "contenttypes", "auth"}


class Command(BaseCommand):
    help = "Replace patient names with random fictitious names (on a database copy only)."

    def add_arguments(self, parser):
        parser.add_argument("--confirm", action="store_true", help="Actually write the changes.")
        parser.add_argument("--ids", action="store_true",
                            help="Also replace patient IDs and hospitalization numbers.")

    def handle(self, *args, **opts):
        db = connection.settings_dict
        original = (settings.BASE_DIR / "db.sqlite3").resolve()
        if db["ENGINE"].endswith("sqlite3") and str(db["NAME"]) and \
                Path(str(db["NAME"])).resolve() == original:
            raise CommandError(f"Refusing to pseudonymize the original database ({original}). "
                               "Copy it and point DATABASE_URL at the copy.")
        self.stdout.write(f"Target: {connection.vendor} {db['NAME']}")

        rng = secrets.SystemRandom()
        patients = list(Patient.objects.all().only("pk", "sex", "name", "patient_id", "hospitalization_number"))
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
        id_map = self._id_map(patients, rng) if opts["ids"] else {}
        if id_map:
            self.stdout.write(f"{len(id_map)} identifiers to replace (patient IDs, hospitalization numbers, "
                              "and numbers recorded on data-quality flags).")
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
            n_text = self._rewrite_ids(id_map) if id_map else 0
        self.stdout.write(self.style.SUCCESS(f"Renamed {len(patients)} patients; {n_notif} notification(s) updated."
                                             + (f" {len(id_map)} identifiers replaced in {n_text} field value(s)."
                                                if id_map else "")))

    @staticmethod
    def _is_identifier(v):
        return bool(v) and bool(re.fullmatch(r"(SLT-)?\d{5,}", v))

    def _id_map(self, patients, rng):
        """old identifier -> new random one; all new values unique and never an old value."""
        from patients.models import DataQualityFlag
        old = set()
        for p in patients:
            old.update(v for v in (p.patient_id, p.hospitalization_number) if self._is_identifier(v))
        flagged = DataQualityFlag.objects.filter(field__in=["patient_id", "hospitalization_number"])
        for v in flagged.values_list("source_value", flat=True):
            if self._is_identifier(v):
                old.add(v)
        used, out = set(), {}

        def fresh(prefix):
            while True:
                v = f"{prefix}{rng.randrange(10**6, 10**7)}"
                if v not in used and v not in old:
                    used.add(v)
                    return v
        for p in patients:
            if self._is_identifier(p.patient_id):
                out[p.patient_id] = fresh("SLT-PS" if p.patient_id.startswith("SLT-") else "PS")
        for v in sorted(old - set(out)):
            out[v] = fresh("HN")
        return out

    def _rewrite_ids(self, id_map):
        """Replace whole-word occurrences of old identifiers in every text field of every table."""
        pattern = re.compile(r"(?<![\w-])(" + "|".join(re.escape(k) for k in
                             sorted(id_map, key=len, reverse=True)) + r")(?![\w-])")
        changed = 0
        for m in apps.get_models():
            # Credentials and tokens contain digit runs (hash iterations, JWTs): never rewrite them.
            if m._meta.app_label in SKIP_APPS:
                continue
            fields = [f for f in m._meta.concrete_fields
                      if isinstance(f, (models.CharField, models.TextField)) and not f.choices
                      and f.name not in ("password",)]
            if not fields:
                continue
            for obj in m._base_manager.all().only("pk", *[f.name for f in fields]):
                upd = {}
                for f in fields:
                    v = getattr(obj, f.attname)
                    if isinstance(v, str) and v:
                        nv = pattern.sub(lambda mo: id_map[mo.group(1)], v)
                        if nv != v:
                            upd[f.attname] = nv
                if upd:
                    m._base_manager.filter(pk=obj.pk).update(**upd)
                    changed += len(upd)
        return changed
