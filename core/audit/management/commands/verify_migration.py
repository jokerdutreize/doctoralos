"""
Verify a data migration: compare a source SQLite file with the database the
app is configured for (DATABASE_URL, or the default SQLite file).

    DATABASE_URL=postgres://... python manage.py verify_migration --source path/to/db.sqlite3

Per table: row count and a content checksum. Rows are ordered by primary key
and every concrete column is normalized (floats rounded to 12 significant digits,
datetimes as UTC ISO). Content types and permissions are compared by natural
key, since dumpdata/loaddata may renumber them. Every foreign key pointing to
them is translated to that natural key before hashing.
Also checks foreign-key integrity in the target and, on PostgreSQL, that every
id sequence is ahead of the largest id (or new inserts would fail).

Exit status 1 if anything differs. Read-only on both databases.
"""
import hashlib
import json
from datetime import date, datetime, timezone as dt_tz
from decimal import Decimal

from django.apps import apps
from django.contrib.auth.models import Permission
from django.contrib.contenttypes.models import ContentType
from django.core.management.base import BaseCommand, CommandError
from django.db import connections, models

SRC = "migration_source"


def _norm(v):
    if v is None:
        return None
    if isinstance(v, float):
        return float(f"{v:.12g}")
    if isinstance(v, Decimal):
        return str(v.normalize())
    if isinstance(v, datetime):
        if v.tzinfo is None:
            v = v.replace(tzinfo=dt_tz.utc)
        return v.astimezone(dt_tz.utc).isoformat()
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, (bytes, memoryview)):
        return hashlib.sha256(bytes(v)).hexdigest()
    if isinstance(v, (dict, list)):
        return json.dumps(v, sort_keys=True, default=str)
    return v


class Command(BaseCommand):
    help = "Compare a source SQLite database with the configured database after a migration."

    def add_arguments(self, parser):
        parser.add_argument("--source", required=True, help="Path to the source SQLite file.")

    def handle(self, *args, **opts):
        connections.databases[SRC] = {**connections.databases["default"], "ENGINE": "django.db.backends.sqlite3",
                                      "NAME": opts["source"], "OPTIONS": {}, "CONN_MAX_AGE": 0}
        try:
            connections[SRC].ensure_connection()
        except Exception as e:
            raise CommandError(f"Cannot open source database: {e}")
        target = connections["default"]
        self.stdout.write(f"Source: {opts['source']}\nTarget: {target.vendor} {target.settings_dict.get('NAME')}\n")

        ct_key = {db: {c.pk: f"{c.app_label}.{c.model}" for c in ContentType.objects.using(db).all()}
                  for db in (SRC, "default")}
        perm_key = {db: {p.pk: f"{p.content_type.app_label}.{p.codename}"
                         for p in Permission.objects.using(db).select_related("content_type")}
                    for db in (SRC, "default")}

        problems = 0
        rows = []
        for m in apps.get_models(include_auto_created=True):
            if m._meta.proxy or not m._meta.managed:
                continue
            res = self._compare(m, ct_key, perm_key)
            rows.append(res)
            problems += res["status"] != "ok"
        width = max(len(r["table"]) for r in rows)
        self.stdout.write(f"{'table':{width}}  {'source':>7}  {'target':>7}  result")
        for r in sorted(rows, key=lambda r: r["table"]):
            self.stdout.write(f"{r['table']:{width}}  {r['src']:>7}  {r['dst']:>7}  {r['status']}{r.get('detail', '')}")
        self.stdout.write(f"\nTotal rows: source {sum(r['src'] for r in rows)}, target {sum(r['dst'] for r in rows)}")

        orphans = self._fk_orphans()
        for o in orphans:
            self.stdout.write(self.style.ERROR(f"FK orphan: {o}"))
        seq = self._sequences() if target.vendor == "postgresql" else []
        for s in seq:
            self.stdout.write(self.style.ERROR(f"Sequence behind data: {s}"))
        problems += len(orphans) + len(seq)

        if problems:
            self.stdout.write(self.style.ERROR(f"\n{problems} problem(s). Investigate before switching over; "
                                               "do not delete the source database."))
            raise SystemExit(1)
        self.stdout.write(self.style.SUCCESS("\nAll tables match; no orphaned foreign keys."
                                             + (" Sequences OK." if target.vendor == "postgresql" else "")))

    def _row_repr(self, obj, m, db, ct_key, perm_key):
        out = []
        renumbered = m in (ContentType, Permission) or m._meta.auto_created
        for f in m._meta.concrete_fields:
            if renumbered and f.primary_key:
                continue
            v = getattr(obj, f.attname)
            if isinstance(f, models.ForeignKey) and v is not None:
                if f.related_model is ContentType:
                    v = ct_key[db].get(v, f"missing-ct:{v}")
                elif f.related_model is Permission:
                    v = perm_key[db].get(v, f"missing-perm:{v}")
            out.append(_norm(v))
        return out

    def _compare(self, m, ct_key, perm_key):
        table = m._meta.db_table
        data = {}
        for db in (SRC, "default"):
            qs = m._base_manager.using(db).all()
            reprs = [self._row_repr(o, m, db, ct_key, perm_key) for o in qs.order_by("pk")]
            if m in (ContentType, Permission) or m._meta.auto_created:
                # ids may be renumbered by loaddata: compare as a set of natural rows
                reprs.sort(key=lambda r: json.dumps(r, default=str))
            data[db] = reprs
        src, dst = data[SRC], data["default"]
        res = {"table": table, "src": len(src), "dst": len(dst)}
        if len(src) != len(dst):
            res["status"] = "COUNT MISMATCH"
        elif hashlib.sha256(json.dumps(src, default=str).encode()).digest() != \
                hashlib.sha256(json.dumps(dst, default=str).encode()).digest():
            first = next(i for i, (a, b) in enumerate(zip(src, dst)) if a != b)
            res["status"] = "CONTENT DIFFERS"
            res["detail"] = f" (first differing row #{first})"
        else:
            res["status"] = "ok"
        return res

    def _fk_orphans(self):
        out = []
        for m in apps.get_models(include_auto_created=True):
            if m._meta.proxy or not m._meta.managed:
                continue
            for f in m._meta.concrete_fields:
                if not isinstance(f, models.ForeignKey):
                    continue
                rel = f.related_model
                ids = set(m._base_manager.using("default").exclude(**{f"{f.attname}__isnull": True})
                          .values_list(f.attname, flat=True).distinct())
                if not ids:
                    continue
                present = set(rel._base_manager.using("default").filter(pk__in=ids).values_list("pk", flat=True))
                missing = ids - present
                if missing:
                    out.append(f"{m._meta.db_table}.{f.column} → {rel._meta.db_table}: "
                               f"{len(missing)} missing id(s), e.g. {sorted(missing)[:5]}")
        return out

    def _sequences(self):
        out = []
        with connections["default"].cursor() as c:
            for m in apps.get_models(include_auto_created=True):
                pk = m._meta.pk
                if m._meta.proxy or not m._meta.managed or not isinstance(pk, models.AutoField):
                    continue
                t = m._meta.db_table
                c.execute("SELECT pg_get_serial_sequence(%s, %s)", [t, pk.column])
                seq = c.fetchone()[0]
                if not seq:
                    continue
                c.execute(f'SELECT COALESCE(MAX("{pk.column}"), 0) FROM "{t}"')
                mx = c.fetchone()[0]
                c.execute(f"SELECT last_value, is_called FROM {seq}")
                last, called = c.fetchone()
                nxt = last + 1 if called else last
                if nxt <= mx:
                    out.append(f"{t}: next id {nxt} but max id {mx} (run: manage.py sqlsequencereset <app> | psql)")
        return out
