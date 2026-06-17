# backend/auth.py
"""
Local authentication system.
- bcrypt password hashing
- JWT session tokens (8 hour expiry)
- Users stored in ProgramData/NetWatch Pro/users.json
- Default: admin/password (must change on first login)
"""

import json
import logging
import os
import secrets
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Optional

import bcrypt
import jwt
from fastapi import Depends, HTTPException, Request
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials

logger = logging.getLogger(__name__)

# ── Paths ──────────────────────────────────────────────────────────────────────
DATA_DIR    = Path(os.environ.get('PROGRAMDATA', 'C:/ProgramData')) / 'NetWatch Pro'
USERS_FILE  = DATA_DIR / 'users.json'
SECRET_FILE = DATA_DIR / 'jwt_secret.key'

JWT_ALGORITHM = 'HS256'
JWT_EXPIRY_H  = 8
_JWT_SECRET   = None


def _get_jwt_secret() -> str:
    global _JWT_SECRET
    if _JWT_SECRET:
        return _JWT_SECRET
    if SECRET_FILE.exists():
        _JWT_SECRET = SECRET_FILE.read_text().strip()
    else:
        _JWT_SECRET = secrets.token_hex(32)
        SECRET_FILE.parent.mkdir(parents=True, exist_ok=True)
        SECRET_FILE.write_text(_JWT_SECRET)
        logger.info("Generated new JWT secret")
    return _JWT_SECRET


# ── User store ────────────────────────────────────────────────────────────────

def _load_users() -> dict:
    if USERS_FILE.exists():
        try:
            return json.loads(USERS_FILE.read_text())
        except Exception as e:
            logger.warning(f"Failed to load users: {e}")
    return {}


def _save_users(users: dict):
    USERS_FILE.parent.mkdir(parents=True, exist_ok=True)
    USERS_FILE.write_text(json.dumps(users, indent=2))


def ensure_default_admin():
    """Create default admin user if no users exist."""
    users = _load_users()
    if not users:
        pw_hash = bcrypt.hashpw(b'password', bcrypt.gensalt()).decode()
        users['admin'] = {
            'username':       'admin',
            'password_hash':  pw_hash,
            'role':           'admin',
            'must_change_pw': True,
            'created':        datetime.now(timezone.utc).isoformat(),
        }
        _save_users(users)
        logger.info("Created default admin/password user")


# ── Auth functions ────────────────────────────────────────────────────────────

def verify_password(plain: str, hashed: str) -> bool:
    try:
        return bcrypt.checkpw(plain.encode(), hashed.encode())
    except Exception:
        return False


def hash_password(plain: str) -> str:
    return bcrypt.hashpw(plain.encode(), bcrypt.gensalt()).decode()


def create_token(username: str, role: str) -> str:
    payload = {
        'sub':  username,
        'role': role,
        'exp':  datetime.now(timezone.utc) + timedelta(hours=JWT_EXPIRY_H),
        'iat':  datetime.now(timezone.utc),
    }
    return jwt.encode(payload, _get_jwt_secret(), algorithm=JWT_ALGORITHM)


def decode_token(token: str) -> Optional[dict]:
    try:
        return jwt.decode(token, _get_jwt_secret(), algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        return None
    except Exception:
        return None


def authenticate_user(username: str, password: str) -> Optional[dict]:
    users = _load_users()
    user  = users.get(username.strip().lower())
    if not user:
        return None
    if not verify_password(password, user['password_hash']):
        return None
    return user


# ── FastAPI dependency ────────────────────────────────────────────────────────

security = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(security)
) -> dict:
    if not credentials:
        raise HTTPException(status_code=401, detail="Not authenticated")
    payload = decode_token(credentials.credentials)
    if not payload:
        raise HTTPException(status_code=401, detail="Invalid or expired token")
    # Verify the account still exists — otherwise a deleted user's token
    # would keep working until it expires. Role comes from the live user
    # record so role changes also take effect immediately.
    users = _load_users()
    u = users.get(payload['sub'])
    if not u:
        raise HTTPException(status_code=401, detail="Account no longer exists")
    return {'username': payload['sub'], 'role': u.get('role', payload.get('role', 'readonly'))}


def require_admin(user: dict = Depends(get_current_user)) -> dict:
    if user.get('role') != 'admin':
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


# ── Auth routes ───────────────────────────────────────────────────────────────

from fastapi import APIRouter
auth_router = APIRouter()


import time as _time
import collections as _collections

# Rate limiting — industry standard approach:
# Block if 5 failures per username OR 20 failures per IP
_attempts_by_ip:   dict = _collections.defaultdict(list)
_attempts_by_user: dict = _collections.defaultdict(list)

LOGIN_WINDOW_SECS     = 300   # 5 minute window
LOGIN_LOCKOUT_SECS    = 900   # 15 minute lockout
MAX_ATTEMPTS_PER_USER = 5     # per username
MAX_ATTEMPTS_PER_IP   = 20    # per IP (covers username spraying)


def _check_rate_limit(ip: str, username: str) -> tuple:
    """Returns (allowed, seconds_until_reset, reason)."""
    now = _time.time()

    # Clean old attempts
    _attempts_by_ip[ip][:] = [t for t in _attempts_by_ip[ip] if now - t < LOGIN_WINDOW_SECS]
    _attempts_by_user[username][:] = [t for t in _attempts_by_user[username] if now - t < LOGIN_WINDOW_SECS]

    # Check per-username limit (targeted attack).
    # Only enforced against IPs that have recent failures themselves —
    # otherwise anyone could deliberately lock out "admin" with 5 bad
    # guesses and deny the real admin access (lockout DoS). A legitimate
    # user on a clean IP can still log in; the attacker's IP stays blocked.
    if (len(_attempts_by_user[username]) >= MAX_ATTEMPTS_PER_USER
            and len(_attempts_by_ip[ip]) > 0):
        oldest = min(_attempts_by_user[username])
        reset_in = int(LOGIN_LOCKOUT_SECS - (now - oldest))
        return False, max(reset_in, 0), "username"

    # Check per-IP limit (password spraying)
    if len(_attempts_by_ip[ip]) >= MAX_ATTEMPTS_PER_IP:
        oldest = min(_attempts_by_ip[ip])
        reset_in = int(LOGIN_LOCKOUT_SECS - (now - oldest))
        return False, max(reset_in, 0), "ip"

    return True, 0, ""


def _record_attempt(ip: str, username: str):
    _attempts_by_ip[ip].append(_time.time())
    _attempts_by_user[username].append(_time.time())


def _clear_attempts(ip: str, username: str):
    _attempts_by_ip.pop(ip, None)
    _attempts_by_user.pop(username, None)


@auth_router.post("/api/auth/login")
async def login(body: dict, request: Request = None):
    username = body.get('username', '').strip().lower()
    password = body.get('password', '')
    if not username or not password:
        raise HTTPException(400, "Username and password required")
    client_ip = "unknown"
    if request and request.client:
        client_ip = request.client.host
    allowed, retry_after, reason = _check_rate_limit(client_ip, username)
    if not allowed:
        if reason == "username":
            logger.warning(f"Login rate limit (username): {username} from {client_ip}")
            detail = f"Account temporarily locked due to failed attempts. Try again in {retry_after} seconds."
        else:
            logger.warning(f"Login rate limit (IP): {client_ip}")
            detail = f"Too many login attempts from this location. Try again in {retry_after} seconds."
        raise HTTPException(
            status_code=429,
            detail=detail,
            headers={"Retry-After": str(retry_after)}
        )
    user = authenticate_user(username, password)
    if not user:
        _record_attempt(client_ip, username)
        # Show remaining attempts for username (more helpful)
        remaining = MAX_ATTEMPTS_PER_USER - len(_attempts_by_user[username])
        logger.warning(f"Failed login: {username} from {client_ip} ({remaining} left)")
        raise HTTPException(401, f"Invalid username or password. {remaining} attempt(s) remaining before lockout.")
    _clear_attempts(client_ip, username)
    token = create_token(username, user['role'])
    logger.info(f"Login: {username} ({user['role']}) from {client_ip}")
    return {
        'token':          token,
        'username':       username,
        'role':           user['role'],
        'must_change_pw': user.get('must_change_pw', False),
        'expires_in':     JWT_EXPIRY_H * 3600,
    }


@auth_router.get("/api/auth/me")
async def get_me(user: dict = Depends(get_current_user)):
    users = _load_users()
    u = users.get(user['username'], {})
    return {
        'username':       user['username'],
        'role':           user['role'],
        'must_change_pw': u.get('must_change_pw', False),
    }


@auth_router.post("/api/auth/change-password")
async def change_password(body: dict, user: dict = Depends(get_current_user)):
    current_pw = body.get('current_password', '')
    new_pw     = body.get('new_password', '')
    if not new_pw or len(new_pw) < 8:
        raise HTTPException(400, "New password must be at least 8 characters")
    users = _load_users()
    u = users.get(user['username'])
    if not u:
        raise HTTPException(404, "User not found")
    if not verify_password(current_pw, u['password_hash']):
        raise HTTPException(401, "Current password incorrect")
    u['password_hash']  = hash_password(new_pw)
    u['must_change_pw'] = False
    _save_users(users)
    logger.info(f"Password changed: {user['username']}")
    return {"ok": True}


@auth_router.get("/api/users")
async def list_users(user: dict = Depends(require_admin)):
    users = _load_users()
    return [
        {
            'username':       u['username'],
            'role':           u['role'],
            'created':        u.get('created', ''),
            'must_change_pw': u.get('must_change_pw', False),
        }
        for u in users.values()
    ]


@auth_router.post("/api/users")
async def create_user(body: dict, user: dict = Depends(require_admin)):
    username = body.get('username', '').strip().lower()
    password = body.get('password', '')
    role     = body.get('role', 'readonly')
    if not username or not password:
        raise HTTPException(400, "Username and password required")
    if len(password) < 8:
        raise HTTPException(400, "Password must be at least 8 characters")
    if role not in ('admin', 'readonly'):
        raise HTTPException(400, "Role must be admin or readonly")
    users = _load_users()
    if username in users:
        raise HTTPException(409, "Username already exists")
    users[username] = {
        'username':       username,
        'password_hash':  hash_password(password),
        'role':           role,
        'must_change_pw': body.get('must_change_pw', True),
        'created':        datetime.now(timezone.utc).isoformat(),
    }
    _save_users(users)
    logger.info(f"User created: {username} ({role}) by {user['username']}")
    return {"ok": True}


@auth_router.patch("/api/users/{username}")
async def update_user(username: str, body: dict, user: dict = Depends(require_admin)):
    users = _load_users()
    if username not in users:
        raise HTTPException(404, "User not found")
    if username == 'admin' and body.get('role') == 'readonly':
        raise HTTPException(400, "Cannot demote the admin user")
    u = users[username]
    if body.get('role'):
        u['role'] = body['role']
    if body.get('password'):
        if len(body['password']) < 8:
            raise HTTPException(400, "Password must be at least 8 characters")
        u['password_hash']  = hash_password(body['password'])
        u['must_change_pw'] = body.get('must_change_pw', False)
    _save_users(users)
    logger.info(f"User updated: {username} by {user['username']}")
    return {"ok": True}


@auth_router.delete("/api/users/{username}")
async def delete_user(username: str, user: dict = Depends(require_admin)):
    if username == 'admin':
        raise HTTPException(400, "Cannot delete the admin user")
    if username == user['username']:
        raise HTTPException(400, "Cannot delete your own account")
    users = _load_users()
    if username not in users:
        raise HTTPException(404, "User not found")
    del users[username]
    _save_users(users)
    logger.info(f"User deleted: {username} by {user['username']}")
    return {"ok": True}


def init_auth(app):
    """Initialize auth — call during app startup."""
    ensure_default_admin()
    app.include_router(auth_router)
    logger.info("Auth system initialized")
