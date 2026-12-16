# Database: development vs production

## Development
- SQLite at `core/db.sqlite3`. **Not tracked in git** (see `.gitignore`); each
  developer keeps their own copy.
- Create accounts with `python manage.py seed_users` (development only: the
  seed passwords are public) or `python manage.py create_super_admin`.

## Production
- The app reads `DATABASE_URL` (for example a Render PostgreSQL connection
  string). With `DJANGO_DEBUG=False` and no `DATABASE_URL`, startup fails with
  `ImproperlyConfigured` on purpose. It used to fall back to a SQLite file on
  Render's ephemeral disk, where every write (patients, audit log, prediction
  history) was lost on the next deploy or restart.
- `DJANGO_ALLOW_SQLITE=True` exists only for a throwaway demo instance.

### One-time migration of the existing data
Production used to be served from the committed `db.sqlite3`. Before deploying
the commit that stops tracking that file:

1. Create a PostgreSQL database (Render → New → PostgreSQL). Use a paid plan
   for clinical data: free Render databases expire.
2. Set `DATABASE_URL` on the `dtl-backend` service (its internal connection string).
3. Load the data from a trusted local copy, then verify it (rehearsed on 2026-12-16 into a fresh
   database: 3,218 rows in 32 tables, all checksums identical):
   ```bash
   cd core
   export PYTHONUTF8=1      # Windows: without it dumpdata fails on non-Latin text (cp1252)
   cp db.sqlite3 /secure/place/db.pre-migration.sqlite3   # keep until verification passes
   # XML, not JSON: Django's JSON serializer truncates datetimes to milliseconds
   python manage.py dumpdata --format xml --natural-foreign --natural-primary        --exclude contenttypes --exclude auth.permission --exclude sessions -o /tmp/dtl.xml
   DATABASE_URL=<external connection string> python manage.py migrate
   DATABASE_URL=<external connection string> python manage.py loaddata /tmp/dtl.xml
   DATABASE_URL=<external connection string> python manage.py verify_migration --source db.sqlite3
   rm /tmp/dtl.xml                           # contains patient data
   ```
   `verify_migration` compares every table (row count and a content checksum; content types and
   permissions by natural key), checks foreign-key integrity and, on PostgreSQL, that id sequences are
   ahead of the data. It exits non-zero on any difference. Do not switch over or delete the SQLite copy
   until it passes. Investigate any mismatch; never drop the rows that fail.
4. **Do not carry over the seed accounts' public passwords.** Reset every
   account's password, or deactivate the seed accounts, and create the real
   super administrator with `create_super_admin`.
5. Deploy. The build command runs `migrate` against `DATABASE_URL`.

## Still to address
- Git history exposure (database, patient files, seed passwords): see
  [SECURITY_REMEDIATION.md](SECURITY_REMEDIATION.md). The history is rewritten locally and not pushed.
- `ml-service/data/patients_training.csv` is no longer tracked. Regenerate it locally with
  `python manage.py export_training_data`. Without it the app still runs; only the "exact training
  match" note in patient records is omitted.
- Backups and restore: see "Backups" below.

## Backups

### Production (PostgreSQL on Render)
- Paid Render PostgreSQL plans take daily backups with point-in-time recovery (retention depends on the
  plan). Free databases have no backups and expire. Do not use them for patient data.
- Also keep an independent logical backup, encrypted, outside Render:
  ```bash
  pg_dump --format=custom --no-owner --no-acl "$DATABASE_URL" -f dtl-$(date +%F).dump
  gpg --symmetric --cipher-algo AES256 dtl-$(date +%F).dump && rm dtl-$(date +%F).dump
  ```
- **Restore test (do this before go-live, then quarterly):** restore into a *separate* database and
  verify it against the current one:
  ```bash
  createdb dtl_restore_test
  pg_restore --no-owner --no-acl -d dtl_restore_test dtl-YYYY-MM-DD.dump
  DATABASE_URL=postgres://.../dtl_restore_test python manage.py check --database default
  ```
  Then compare row counts per table (or dump both with `dumpdata --format xml` and diff). Record the
  date and result. A backup that has never been restored is not a backup.

### Development (SQLite)
- Copy the file while the server is stopped, or use `sqlite3 db.sqlite3 ".backup 'backup.sqlite3'"`.
- `verify_migration --source backup.sqlite3` confirms a backup matches the live file.

### Not yet done (needs a PostgreSQL instance)
Local PostgreSQL binaries could not be installed in this environment, so the following were not run:
the live migration into PostgreSQL, the authentication and RBAC tests against PostgreSQL, the persistence
check across a restart or redeploy, and a pg_dump/pg_restore round trip. Run them with the commands above
once the Render database exists (`python manage.py test` against a disposable PostgreSQL database covers
authentication and RBAC).
