"""
Create a new super administrator, or promote an existing account.

The super_admin role cannot be granted through the web API (role-escalation
guard), so this console command is the only way to create one.

Usage:
    python manage.py create_super_admin --email you@hospital.org
    python manage.py create_super_admin --email existing@hospital.org --promote

The password is read interactively (never from argv, so it does not end up in
shell history). For non-interactive deploys, set DTL_SUPERADMIN_PASSWORD.
"""
import getpass
import os

from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from accounts.models import User
from audit.utils import log_action


class Command(BaseCommand):
    help = "Create or promote a super administrator account."

    def add_arguments(self, parser):
        parser.add_argument("--email", required=True)
        parser.add_argument("--first-name", default="")
        parser.add_argument("--last-name", default="")
        parser.add_argument("--promote", action="store_true",
                            help="Promote an existing account instead of creating one.")

    def _password(self, email, first, last):
        pw = os.environ.get("DTL_SUPERADMIN_PASSWORD")
        if pw is None:
            pw = getpass.getpass("Password: ")
            if pw != getpass.getpass("Password (again): "):
                raise CommandError("Passwords do not match.")
        try:
            validate_password(pw, user=User(email=email, first_name=first, last_name=last))
        except ValidationError as exc:
            raise CommandError("; ".join(exc.messages))
        return pw

    @transaction.atomic
    def handle(self, *args, **opts):
        email = opts["email"].strip().lower()
        existing = User.objects.filter(email__iexact=email).first()

        if opts["promote"]:
            if not existing:
                raise CommandError(f"No account with email {email}.")
            before = existing.role
            existing.role = "super_admin"
            existing.permission_overrides = {}
            existing.is_active = True
            existing.is_staff = True
            existing.save()
            log_action(None, "PERMISSIONS", existing,
                       f"Promoted {email} to super administrator via console",
                       changes={"role": [before, "super_admin"]}, user=existing)
            self.stdout.write(self.style.SUCCESS(f"{email} is now a super administrator."))
            return

        if existing:
            raise CommandError(f"{email} already exists — use --promote.")
        first = opts["first_name"] or input("First name: ").strip()
        last  = opts["last_name"] or input("Last name: ").strip()
        if not first or not last:
            raise CommandError("First and last name are required.")
        user = User.objects.create_user(
            email=email, password=self._password(email, first, last),
            first_name=first, last_name=last,
            role="super_admin", is_staff=True,
        )
        log_action(None, "CREATE", user, f"Created super administrator {email} via console", user=user)
        self.stdout.write(self.style.SUCCESS(f"Super administrator {email} created."))
