"""
Rotate passwords that were published in the git history and revoke existing
logins. Dry run unless --apply is given.

    python manage.py rotate_compromised_credentials                 # report only
    python manage.py rotate_compromised_credentials --apply --output C:/Users/me/.dtl-local/creds.txt

--apply:
  * every account whose current password is one of the published seed
    passwords gets a new random password, written ONLY to --output (a file
    outside the repository, created with owner-only permissions where the OS
    supports it), never to the console;
  * every outstanding refresh token is blacklisted and all Django sessions are
    deleted, so everyone must sign in again.

Access tokens already issued stay valid until they expire (60 minutes) unless
DJANGO_SECRET_KEY is also changed, which invalidates them immediately.
"""
import os
import secrets
from datetime import datetime
from pathlib import Path

from django.conf import settings
from django.contrib.sessions.models import Session
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from rest_framework_simplejwt.token_blacklist.models import BlacklistedToken, OutstandingToken

from accounts.models import User
from audit.models import AuditLog

PUBLISHED = ["admin1234", "doctor1234", "nurse1234", "research1234", "reception1234"]


class Command(BaseCommand):
    help = "Rotate passwords published in git history and revoke all sessions/refresh tokens."

    def add_arguments(self, parser):
        parser.add_argument("--apply", action="store_true", help="Make the changes (default: report only).")
        parser.add_argument("--output", help="File outside the repository for the new passwords (required with --apply).")
        parser.add_argument("--keep-sessions", action="store_true", help="Rotate passwords but do not revoke logins.")
        parser.add_argument("--all", action="store_true",
                            help="Rotate every account with a usable password (e.g. after copying a database "
                                 "whose passwords were shared), not only those using a published one.")

    def handle(self, *args, **opts):
        exposed = [u for u in User.objects.all().order_by("email")
                   if u.has_usable_password() and (opts["all"] or any(u.check_password(p) for p in PUBLISHED))]
        outstanding = OutstandingToken.objects.exclude(id__in=BlacklistedToken.objects.values("token_id")).count()
        self.stdout.write(f"Accounts to rotate ({'all with a password' if opts['all'] else 'using a published password'}): {len(exposed)}")
        for u in exposed:
            self.stdout.write(f"  {u.email}  ({u.role}){'' if u.is_active else '  [inactive]'}")
        self.stdout.write(f"Refresh tokens not yet blacklisted: {outstanding}; sessions: {Session.objects.count()}")
        if not opts["apply"]:
            self.stdout.write(self.style.WARNING("Dry run: nothing changed. Re-run with --apply --output <file>."))
            return

        out = opts.get("output")
        if exposed and not out:
            raise CommandError("--output is required: new passwords are never printed.")
        if out:
            path = Path(out).resolve()
            repo = Path(settings.BASE_DIR).parent.resolve()
            if repo == path or repo in path.parents:
                raise CommandError(f"Refusing to write credentials inside the repository ({repo}).")
            path.parent.mkdir(parents=True, exist_ok=True)

        lines = []
        with transaction.atomic():
            for u in exposed:
                pw = secrets.token_urlsafe(16)
                u.set_password(pw)
                u.save(update_fields=["password"])
                lines.append(f"{u.email}\t{u.role}\t{pw}")
                AuditLog.objects.create(user=None, actor_email="system", action="UPDATE", resource_type="User",
                                        resource_id=str(u.pk), description=f"Password rotated for {u.email}: "
                                        "it matched a password published in the git history")
            revoked = sessions = 0
            if not opts["keep_sessions"]:
                for t in OutstandingToken.objects.exclude(id__in=BlacklistedToken.objects.values("token_id")):
                    BlacklistedToken.objects.get_or_create(token=t)
                    revoked += 1
                sessions = Session.objects.count()
                Session.objects.all().delete()
                AuditLog.objects.create(user=None, actor_email="system", action="LOGOUT", resource_type="Session",
                                        description=f"All logins revoked: {revoked} refresh token(s) blacklisted, "
                                                    f"{sessions} session(s) deleted")

        if lines:
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(f"# Rotated {datetime.now().isoformat(timespec='seconds')}. Store in a password manager, then delete this file.\n")
                fh.write("\n".join(lines) + "\n")
            self.stdout.write(f"New passwords written to {path}")
        self.stdout.write(self.style.SUCCESS(
            f"Rotated {len(lines)} password(s); blacklisted {revoked} refresh token(s); deleted {sessions} session(s)."))
