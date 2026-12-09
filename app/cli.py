"""Helper commands, run inside the container:

    docker compose run --rm dashboard hash-password
    docker compose run --rm dashboard totp-setup
"""
from __future__ import annotations

import getpass
import io
import sys

import pyotp


def hash_password() -> None:
    from .auth import hash_password as _hash

    pw = getpass.getpass("New dashboard password: ")
    if len(pw) < 12:
        sys.exit("Use at least 12 characters.")
    if pw != getpass.getpass("Repeat password: "):
        sys.exit("Passwords do not match.")
    hashed = _hash(pw)
    print("\nPut this line in your .env file (single quotes matter, the hash contains $):\n")
    print(f"DASH_PASSWORD_HASH='{hashed}'")
    print("\nInstalling with Portainer instead? Use this value for the DASH_PASSWORD_HASH")
    print("environment variable (every $ doubled, so Docker Compose keeps it as it is):\n")
    print(hashed.replace("$", "$$"))


def push_secret() -> None:
    import secrets

    token = secrets.token_urlsafe(32)
    print("Home Assistant push secret (use the same value in both places):\n")
    print("1. Labsight .env:")
    print(f"   HA_PUSH_TOKEN={token}\n")
    print("2. Home Assistant secrets.yaml:")
    print(f'   labsight_push_auth: "Bearer {token}"')


def api_token() -> None:
    import secrets

    token = secrets.token_urlsafe(32)
    print("Read-only API token for labsight-mcp (use the same value in both places):\n")
    print("1. Labsight .env:")
    print(f"   DASH_API_TOKEN={token}\n")
    print("2. labsight-mcp .env:")
    print(f"   LABSIGHT_API_TOKEN={token}")


def totp_setup() -> None:
    secret = pyotp.random_base32()
    uri = pyotp.TOTP(secret).provisioning_uri(name="owner", issuer_name="Labsight")
    try:
        import qrcode

        qr = qrcode.QRCode(border=1)
        qr.add_data(uri)
        buf = io.StringIO()
        qr.print_ascii(out=buf, invert=True)
        print(buf.getvalue())
    except Exception:  # noqa: S110  # pragma: no cover - QR is a convenience only
        pass
    print("Scan the QR code above with your authenticator app (or enter the secret manually).")
    print("Then put this line in your .env file:\n")
    print(f"DASH_TOTP_SECRET={secret}")


def main() -> None:
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "hash-password":
        hash_password()
    elif cmd == "totp-setup":
        totp_setup()
    elif cmd == "api-token":
        api_token()
    elif cmd == "push-secret":
        push_secret()
    elif cmd == "inspect":
        from .inspect import run

        run(sys.argv[2] if len(sys.argv) > 2 else "")
    else:
        sys.exit("usage: python -m app.cli "
                 "[hash-password | totp-setup | push-secret | api-token | inspect unifi|protect]")


if __name__ == "__main__":
    main()
