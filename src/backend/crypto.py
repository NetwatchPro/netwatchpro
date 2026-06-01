# backend/crypto.py
"""
Credential encryption for NetWatch Pro.

Uses Fernet symmetric encryption (AES-128-CBC + HMAC-SHA256).
Key is generated once on first run and stored in data/secret.key.
The key file should be protected by OS filesystem permissions.

Usage:
    from backend.crypto import encrypt, decrypt, mask

    # Encrypt before storing to DB
    encrypted = encrypt("my-snmp-community")

    # Decrypt when needed for a connection
    plaintext = decrypt(encrypted)

    # Safe display (shows only first 2 chars + ***)
    display   = mask(encrypted)
"""

import base64
import logging
import os
from pathlib import Path
from typing import Optional

logger = logging.getLogger(__name__)

# Prefix so we can tell encrypted values from plain-text legacy values
_PREFIX = "nwenc:"

_fernet = None  # lazy-loaded


def _get_fernet():
    """Load or create the Fernet instance, initialising the key file if needed."""
    global _fernet
    if _fernet is not None:
        return _fernet

    try:
        from cryptography.fernet import Fernet
    except ImportError:
        logger.warning(
            "cryptography package not installed — credentials stored plain-text. "
            "Run: pip install cryptography"
        )
        return None

    key_path = _key_path()
    key_path.parent.mkdir(parents=True, exist_ok=True)

    if key_path.exists():
        key = key_path.read_bytes().strip()
    else:
        key = Fernet.generate_key()
        key_path.write_bytes(key)
        # Restrict file permissions on Unix
        try:
            os.chmod(str(key_path), 0o600)
        except Exception:
            pass
        logger.info(f"Generated new encryption key: {key_path}")

    _fernet = Fernet(key)
    return _fernet


def _key_path() -> Path:
    """Locate the key file — always in ProgramData so it survives reinstalls."""
    # Primary: ProgramData (survives reinstalls)
    programdata = Path(os.environ.get("PROGRAMDATA", "C:/ProgramData"))
    primary = programdata / "NetWatch Pro" / "secret.key"
    if primary.exists():
        return primary

    # Migration: if key exists in old location (inside app), move it to ProgramData
    here = Path(os.path.dirname(os.path.abspath(__file__))).parent
    old_locations = [
        here / "data" / "secret.key",
        here.parent / "data" / "secret.key",
        Path(os.environ.get("APPDATA", here)) / "NetWatch Pro" / "data" / "secret.key",
        Path(os.environ.get("LOCALAPPDATA", here)) / "NetWatch Pro" / "data" / "secret.key",
    ]
    for old in old_locations:
        if old.exists():
            # Move to ProgramData
            primary.parent.mkdir(parents=True, exist_ok=True)
            import shutil
            shutil.copy2(str(old), str(primary))
            logger.info(f"Migrated encryption key from {old} to {primary}")
            return primary

    # New install — create in ProgramData
    return primary


def encrypt(plaintext: Optional[str]) -> Optional[str]:
    """
    Encrypt a credential string.
    Returns a prefixed base64 string, or None if input is None/empty.
    Plain text that is already encrypted (has prefix) is returned as-is.
    """
    if not plaintext:
        return plaintext
    if plaintext.startswith(_PREFIX):
        return plaintext  # already encrypted

    f = _get_fernet()
    if f is None:
        return plaintext  # fallback: store plain if crypto unavailable

    token = f.encrypt(plaintext.encode("utf-8"))
    return _PREFIX + token.decode("ascii")


def decrypt(value: Optional[str]) -> Optional[str]:
    """
    Decrypt a credential string.
    Returns plain text. Handles both encrypted and legacy plain-text values.
    """
    if not value:
        return value
    if not value.startswith(_PREFIX):
        return value  # legacy plain-text value — return as-is

    f = _get_fernet()
    if f is None:
        logger.error("Cannot decrypt: cryptography package not available")
        return None

    try:
        token = value[len(_PREFIX):].encode("ascii")
        return f.decrypt(token).decode("utf-8")
    except Exception as e:
        logger.error(f"Decryption failed: {e}")
        return None


def mask(value: Optional[str]) -> str:
    """
    Return a safe display string — never shows the actual credential.
    e.g. "pub***" for "public", "***" for anything encrypted.
    """
    if not value:
        return ""
    if value.startswith(_PREFIX):
        return "•••••••• (encrypted)"
    # Plain text — show first 2 chars only
    if len(value) <= 2:
        return "•" * len(value)
    return value[:2] + "•" * min(6, len(value) - 2)


def is_encrypted(value: Optional[str]) -> bool:
    return bool(value and value.startswith(_PREFIX))


def rotate_key():
    """
    Generate a new key and re-encrypt all stored credentials.
    Called from the Settings UI 'Rotate Encryption Key' button.
    """
    from cryptography.fernet import Fernet, MultiFernet
    global _fernet

    key_path = _key_path()
    old_key  = key_path.read_bytes().strip() if key_path.exists() else None
    new_key  = Fernet.generate_key()

    if old_key:
        # MultiFernet can decrypt with either key, so we can re-encrypt safely
        multi = MultiFernet([Fernet(new_key), Fernet(old_key)])
    else:
        multi = MultiFernet([Fernet(new_key)])

    # Write new key
    key_path.write_bytes(new_key)
    try:
        os.chmod(str(key_path), 0o600)
    except Exception:
        pass

    _fernet = Fernet(new_key)

    # Re-encrypt all credentials in the database
    import asyncio
    asyncio.get_event_loop().run_until_complete(_reencrypt_all(multi, Fernet(new_key)))
    logger.info("Encryption key rotated and all credentials re-encrypted")


async def _reencrypt_all(old_fernet, new_fernet):
    """Re-encrypt all credential fields in the database with the new key."""
    from backend.database import AsyncSessionLocal, Device
    from sqlalchemy import select

    async with AsyncSessionLocal() as session:
        result = await session.execute(select(Device))
        devices = result.scalars().all()
        for dev in devices:
            for field in ("snmp_community", "wmi_password"):
                val = getattr(dev, field, None)
                if val and val.startswith(_PREFIX):
                    try:
                        # Decrypt with old, re-encrypt with new
                        plain = old_fernet.decrypt(
                            val[len(_PREFIX):].encode("ascii")).decode("utf-8")
                        setattr(dev, field, _PREFIX + new_fernet.encrypt(
                            plain.encode("utf-8")).decode("ascii"))
                    except Exception as e:
                        logger.warning(f"Could not re-encrypt {field} on {dev.hostname}: {e}")
        await session.commit()
    logger.info(f"Re-encrypted credentials for {len(devices)} devices")
