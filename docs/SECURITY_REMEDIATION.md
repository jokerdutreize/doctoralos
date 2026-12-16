# Git history exposure: findings and remediation

Status (2026-12-16): the history is rewritten **locally only**, in a mirror clone. Nothing has been pushed.
The GitHub repository `jokerdutreize/doctoralos` is **public** (created 2026-07-19, 0 forks, 0 stars
when checked).

## What was exposed

Everything came from the first commit (`ca75208`) and stayed reachable through all 5 commits on `main`.

| Path | Content | Original blob |
|---|---|---|
| `core/db.sqlite3` | Full database: 474 patient records with clinical data, password hashes of the seed accounts, audit log | `2e94f3d3a8…` |
| `core/patients/fixtures/wlt_seed.json` | Patient records (IDs, names, hospitalization numbers, clinical values) | `7043b01433…` |
| `ml-service/data/patients_training.csv` | 433 patient IDs with MELD, Child-Pugh, cold ischemia, age and death outcome | `594561a4d9…` |
| `core/create_doctor.py` | Dead script with hard-coded passwords | `f3e0740e6f…` |
| `core/accounts/management/commands/seed_users.py` | Passwords `admin1234`, `doctor1234`, `nurse1234`, `research1234` (+ `reception1234` later) | `0b6e50322a…` |
| `frontend/src/pages/Login.tsx` | Login page displaying `admin@hospital.com / admin1234` to every visitor | `b12c0c396c…` |
| `core/config/settings.py` | Fallback `SECRET_KEY` (`django-insecure-+3z5…`), which also signs JWTs | `858fd9e164…` |
| `core/patients/management/commands/import_patients.py` | Docstring with two real patient rows | `083b9eea15…` |

No API keys, cloud credentials or database URLs were found anywhere in the history (all blobs scanned).

**Treat this as a potential personal-data breach.** Patient-level clinical data was publicly downloadable
for about five months. Whether this is a notifiable incident depends on whether the records identify real
people (the names look synthetic; the IDs, hospitalization numbers, dates and outcomes look real) and on the
applicable law (GDPR art. 33: 72 hours from awareness; PIPL; HIPAA). Inform the data protection officer or
the hospital's information security team now. That decision is theirs, not the developer's.

## Done locally (not committed)

- `SECRET_KEY` has no fallback when `DJANGO_DEBUG=False`: startup fails without `DJANGO_SECRET_KEY`.
- `seed_users`: no passwords in code (random per account, printed once); refuses to run when DEBUG is off.
- Login page: demo credentials removed.
- `core/create_doctor.py` deleted. Importer docstring uses synthetic rows.
- `rotate_compromised_credentials` command: rotated the 6 local accounts that still used a published
  password. New passwords are in `C:\Users\djibr\.dtl-local\rotated_credentials.txt`, outside the repo.
  Store them in a password manager, then delete that file. The command also blacklists refresh tokens and
  deletes sessions (none were outstanding locally).
- `git rm --cached`: `core/db.sqlite3`, `wlt_seed.json`, `patients_training.csv` (files kept on disk).
- `.gitignore`: databases, `ml-service/data/`, CSV/XLSX/SQL dumps, the seed fixture, `WLT_PATIENTS*.txt`.
- `scripts/git-hooks/pre-commit`: blocks database or data files, known secrets and patient-ID-like numbers.
  Not active yet; enable it with `git config core.hooksPath scripts/git-hooks`.

## Rewritten history (ready, not pushed)

Location: `C:\Users\djibr\.dtl-local\backups\rewrite-mirror\doctoralos.git` (outside the repository).

- Tool: `git filter-branch --tree-filter` with `scrub.py` (same folder). It removes the 4 files from every
  commit and replaces the secret key, the published passwords and the patient rows. No other file changed
  (verified by diff: 8 paths touched, no line-ending changes).
- Same 5 commits, same messages, authors and dates; new IDs: `5353829 f2fa628 7dc8564 594281f` → HEAD `09ab845`
  (old HEAD `cf48a2a`).
- Verified in the mirror: none of the original blobs or commits exist (`git cat-file -e` fails for each).
  No tree contains the removed paths. `git grep` over all commits finds no patient ID, published password or
  old key. `fsck --unreachable` is empty after `reflog expire` + `gc --prune=now`.

## What rewriting means

- **Every commit ID changes.** Anyone with a clone (other machines, CI, Render's build cache, collaborators)
  has the old history, data included. Rewriting cannot recall copies already made. They must delete their
  clone and re-clone. A `git pull` would merge the old history back in.
- **A force-push is required** and replaces `main` on GitHub. Branch protection, if enabled, must allow it
  temporarily.
- **GitHub keeps old commits reachable by SHA** (cached views, the API, any pull request refs) after a force
  push. Ask GitHub Support to purge cached views and unreferenced objects ("Removing sensitive data from a
  repository"), listing the old commit SHAs above.
- Render redeploys from the new `main`. Existing deploys are unaffected until then.
- Your local uncommitted work sits on the old history. Move it as shown below; it is not lost.

## Steps that need your authorization (in this order)

1. **Make the repository private now** (GitHub → Settings → General → Danger zone). This needs no rewrite
   and stops further downloads.
2. Rotate production secrets on Render: set a new `DJANGO_SECRET_KEY`, which invalidates every JWT
   immediately. If production ever served the committed database, reset or deactivate every account there.
   The live database also needs `rotate_compromised_credentials --apply --output <file outside repo>`.
3. Force-push the rewritten history:
   ```bash
   cd <durable copy of doctoralos.git>
   git push --force https://github.com/jokerdutreize/doctoralos.git main
   ```
4. Re-base the local working copy without losing uncommitted work (back up the folder first):
   ```bash
   cd C:/Users/djibr/OneDrive/Documents/medical/dtl
   git fetch origin
   git reset --soft origin/main      # keeps every working-tree change; only HEAD moves
   git status                        # review, then commit when you decide to
   ```
5. GitHub Support: request a cache and object purge for the old SHAs `ca75208 cf63fb2 d95b8b4 803d858 cf48a2a`.
6. Check GitHub → Insights → Traffic (clones and views, last 14 days only) and record it in the incident notes.
7. Enable the pre-commit hook and GitHub secret scanning or push protection.
