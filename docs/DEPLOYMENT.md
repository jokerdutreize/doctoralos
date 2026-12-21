# Deployment

One container serves the API and the React app from the same address. The database is an external
PostgreSQL. Free setup: **Render** (web service, Docker) + **Neon** (PostgreSQL).

| Piece | Where | Notes |
|---|---|---|
| App | Render free web service, built from `Dockerfile` | Sleeps after 15 min idle; the first request then takes about 1 min |
| Database | Neon free PostgreSQL | Does not expire; reachable from your PC, which Render's free tier shell is not |

Before putting real patient data on either service, get approval from the hospital (data location,
processor agreement). Neon lets you choose the region (an EU region for GDPR).

## 1. Database (Neon)
1. Create a project at neon.tech and pick a region.
2. **Connection details**: switch off **Connection pooling** and copy the connection string
   (`postgresql://user:pass@ep-....neon.tech/neondb?sslmode=require`). That is `DATABASE_URL`.

## 2. App (Render)
1. Render dashboard → **New → Blueprint** → choose this repository. Render reads `render.yaml`.
2. Paste `DATABASE_URL` when asked. `DJANGO_SECRET_KEY` is generated automatically.
3. Deploy. The container runs `migrate` and then starts gunicorn. `/healthz` returns `{"status":"ok"}`
   when the app and the database respond.

## 3. First accounts (from your PC, against Neon)
```bash
cd core
DATABASE_URL='postgresql://...' DJANGO_DEBUG=False DJANGO_SECRET_KEY=local-admin-task \
  ./venv/Scripts/python.exe manage.py create_super_admin --email you@hospital.org
```
Create the other users from **Admin → Users** in the app.

## 4. Optional: copy existing data
Deploy a **pseudonymized copy**, never the clinical original:
```bash
cp db.sqlite3 ~/.dtl-local/prod_seed.sqlite3
DATABASE_URL=sqlite:///C:/Users/<you>/.dtl-local/prod_seed.sqlite3 python manage.py pseudonymize_patients --confirm
```
This replaces every patient name with a random, sex-matched fictitious one and clears contact fields. No
mapping is kept. It refuses to run on `core/db.sqlite3`. Patient IDs, hospitalization numbers, dates and
clinical values stay as they are.

Then load a dump of that copy (`dumpdata --format xml`, see DATABASE.md), then check it with
`python manage.py verify_migration --source db.sqlite3`. Afterwards, rotate any accounts that still have
published passwords: `rotate_compromised_credentials --apply --output <file outside the repo>`.

## Local check of the production build
```bash
cd frontend && VITE_API_BASE_URL=/api npx vite build --outDir ../core/frontend_dist --emptyOutDir
# Git Bash on Windows: prefix with MSYS_NO_PATHCONV=1, or /api becomes a Windows path
cd ../core && DJANGO_DEBUG=False DJANGO_SSL_REDIRECT=False DJANGO_SECRET_KEY=x... \
  DATABASE_URL=sqlite:///copy.sqlite3 python manage.py runserver 8002
```

## Other hosts
The `Dockerfile` works on any container platform that sets `$PORT` (Koyeb, Fly.io, Railway, Google
Cloud Run). Set `DJANGO_DEBUG=False`, `DJANGO_SECRET_KEY` and `DATABASE_URL`. Use `/healthz` as the
health check.
