# backend/ssl_cert.py
"""
Self-signed TLS certificate management.
Generates a cert on first startup and reuses it thereafter.
Stored in C:\\ProgramData\\NetWatch Pro\\certs\\
"""

import logging
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

logger = logging.getLogger(__name__)

CERT_DIR  = Path(os.environ.get('PROGRAMDATA', 'C:/ProgramData')) / 'NetWatch Pro' / 'certs'
CERT_FILE = CERT_DIR / 'netwatch.crt'
KEY_FILE  = CERT_DIR / 'netwatch.key'

CERT_DAYS    = 3650   # 10 years
CERT_SUBJECT = {
    'CN': 'NetWatch Pro',
    'O':  'NetWatch Pro',
    'OU': 'Network Management',
}


def ensure_cert() -> tuple[Path, Path]:
    """
    Return (cert_path, key_path).
    Generates a new self-signed cert if none exists or if expired within 30 days.
    """
    CERT_DIR.mkdir(parents=True, exist_ok=True)

    if CERT_FILE.exists() and KEY_FILE.exists():
        # Check expiry
        try:
            from cryptography import x509
            cert = x509.load_pem_x509_certificate(CERT_FILE.read_bytes())
            expires = cert.not_valid_after_utc
            if expires > datetime.now(timezone.utc) + timedelta(days=30):
                logger.info(f"TLS cert valid until {expires.date()}")
                _log_fingerprint()
                return CERT_FILE, KEY_FILE
            logger.info("TLS cert expiring soon — regenerating")
        except Exception as e:
            logger.warning(f"Could not read existing cert: {e} — regenerating")

    _generate_cert()
    return CERT_FILE, KEY_FILE


def _generate_cert():
    """Generate a new self-signed certificate."""
    try:
        from cryptography import x509
        from cryptography.x509.oid import NameOID
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import rsa
        import ipaddress
        import socket

        logger.info("Generating self-signed TLS certificate...")

        # Generate RSA private key
        key = rsa.generate_private_key(
            public_exponent=65537,
            key_size=2048,
        )

        # Build subject
        subject = issuer = x509.Name([
            x509.NameAttribute(NameOID.COMMON_NAME,             CERT_SUBJECT['CN']),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME,       CERT_SUBJECT['O']),
            x509.NameAttribute(NameOID.ORGANIZATIONAL_UNIT_NAME,CERT_SUBJECT['OU']),
        ])

        # Build SAN — include localhost, 127.0.0.1, and local hostname
        san_entries = [
            x509.DNSName('localhost'),
            x509.IPAddress(ipaddress.IPv4Address('127.0.0.1')),
        ]
        try:
            hostname = socket.gethostname()
            san_entries.append(x509.DNSName(hostname))
            local_ip = socket.gethostbyname(hostname)
            san_entries.append(x509.IPAddress(ipaddress.IPv4Address(local_ip)))
        except Exception:
            pass

        now = datetime.now(timezone.utc)
        cert = (
            x509.CertificateBuilder()
            .subject_name(subject)
            .issuer_name(issuer)
            .public_key(key.public_key())
            .serial_number(x509.random_serial_number())
            .not_valid_before(now)
            .not_valid_after(now + timedelta(days=CERT_DAYS))
            .add_extension(x509.SubjectAlternativeName(san_entries), critical=False)
            .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
            .sign(key, hashes.SHA256())
        )

        # Write private key
        KEY_FILE.write_bytes(
            key.private_bytes(
                encoding=serialization.Encoding.PEM,
                format=serialization.PrivateFormat.TraditionalOpenSSL,
                encryption_algorithm=serialization.NoEncryption(),
            )
        )

        # Write certificate
        CERT_FILE.write_bytes(cert.public_bytes(serialization.Encoding.PEM))

        logger.info(f"TLS cert generated — valid for {CERT_DAYS} days")
        logger.info(f"  Cert: {CERT_FILE}")
        logger.info(f"  Key:  {KEY_FILE}")
        _log_fingerprint()

    except ImportError:
        logger.error("cryptography package not installed — cannot generate TLS cert")
        raise
    except Exception as e:
        logger.error(f"Failed to generate TLS cert: {e}")
        raise


def _log_fingerprint():
    """Log the cert SHA-256 fingerprint for verification."""
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes
        cert = x509.load_pem_x509_certificate(CERT_FILE.read_bytes())
        fp = cert.fingerprint(hashes.SHA256()).hex()
        fp_fmt = ':'.join(fp[i:i+2].upper() for i in range(0, len(fp), 2))
        logger.info(f"TLS fingerprint (SHA-256): {fp_fmt}")
    except Exception:
        pass


def get_cert_info() -> dict:
    """Return cert details for display in the app."""
    try:
        from cryptography import x509
        from cryptography.hazmat.primitives import hashes
        cert = x509.load_pem_x509_certificate(CERT_FILE.read_bytes())
        fp = cert.fingerprint(hashes.SHA256()).hex()
        return {
            'exists':      True,
            'valid_from':  cert.not_valid_before_utc.isoformat(),
            'valid_until': cert.not_valid_after_utc.isoformat(),
            'fingerprint': ':'.join(fp[i:i+2].upper() for i in range(0, len(fp), 2)),
            'cert_path':   str(CERT_FILE),
        }
    except Exception as e:
        return {'exists': False, 'error': str(e)}
