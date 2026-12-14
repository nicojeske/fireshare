"""Read-only API tokens for the library read API (admin-managed, fork-only).

Built like upload tokens (api/upload_tokens.py): sha256 at rest, secret shown once,
per-IP failure throttle. They use their own `fsr_` prefix and their own table, so
an upload token (`fsk_`) is never found here and a read-only token is never found
by the upload routes. A token is only understood by `library_api.auth`; every other
route authenticates by session or upload token and so refuses it.
"""
import hashlib
import secrets
import threading
import time
from datetime import datetime, timezone

from flask import Blueprint, jsonify, request
from flask_login import current_user

from .. import db, logger
from ..api.decorators import json_body, strict_admin_required
from ..ip_whitelist import get_client_ip
from ..models import User

TOKEN_PREFIX = 'fsr_'
TOKEN_ENTROPY_BYTES = 32
PREFIX_DISPLAY_LENGTH = len(TOKEN_PREFIX) + 8
TOKEN_NAME_MAX_LENGTH = 64
LAST_USED_WRITE_INTERVAL = 60


class ApiToken(db.Model):
    __tablename__ = 'api_token'

    id = db.Column(db.Integer, primary_key=True)
    name = db.Column(db.String(64), nullable=False)
    token_hash = db.Column(db.String(64), unique=True, index=True, nullable=False)
    prefix = db.Column(db.String(24), nullable=False)
    created_by = db.Column(db.Integer, db.ForeignKey('user.id'), nullable=True)
    created_at = db.Column(db.DateTime(), nullable=True)
    last_used_at = db.Column(db.DateTime(), nullable=True)
    revoked_at = db.Column(db.DateTime(), nullable=True)

    def json(self):
        creator = db.session.get(User, self.created_by) if self.created_by else None

        def iso(d):
            return d.isoformat() if d else None

        return {
            'id': self.id,
            'name': self.name,
            'prefix': self.prefix,
            'created_by': creator.username if creator else None,
            'created_at': iso(self.created_at),
            'last_used_at': iso(self.last_used_at),
            'revoked_at': iso(self.revoked_at),
        }


# --- failed-token throttle (own bucket, like upload tokens) -----------------

_WINDOW_SECONDS = 300
_MAX_FAILURES = 30
_MAX_TRACKED_IPS = 4096
_lock = threading.Lock()
_failures = {}


def _recent(ip, now):
    stamps = [t for t in _failures.get(ip, ()) if t > now - _WINDOW_SECONDS]
    if stamps:
        _failures[ip] = stamps
    else:
        _failures.pop(ip, None)
    return stamps


def _retry_after(ip):
    now = time.time()
    with _lock:
        stamps = _recent(ip, now)
        if len(stamps) >= _MAX_FAILURES:
            return int(stamps[0] + _WINDOW_SECONDS - now) + 1
        return 0


def _record_failure(ip):
    now = time.time()
    with _lock:
        stamps = _recent(ip, now)
        stamps.append(now)
        del stamps[: max(0, len(stamps) - _MAX_FAILURES)]
        _failures[ip] = stamps
        if len(_failures) > _MAX_TRACKED_IPS:
            stale = sorted(_failures, key=lambda k: _failures[k][-1])
            for key in stale[: len(_failures) - _MAX_TRACKED_IPS]:
                del _failures[key]


def _clear(ip):
    with _lock:
        _failures.pop(ip, None)


# --- helpers ---------------------------------------------------------------

def _now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _hash(raw):
    return hashlib.sha256(raw.encode('utf-8')).hexdigest()


def _clean_name(value):
    if not isinstance(value, str):
        return None
    cleaned = ''.join(ch for ch in value if ch.isprintable()).strip()
    return cleaned[:TOKEN_NAME_MAX_LENGTH] or None


def _bearer():
    header = request.headers.get('Authorization', '')
    if header[:7].lower() == 'bearer ':
        return header[7:].strip() or None
    return None


def _note_use(token):
    now = _now()
    if token.last_used_at and (now - token.last_used_at).total_seconds() < LAST_USED_WRITE_INTERVAL:
        return
    token.last_used_at = now
    try:
        db.session.commit()
    except Exception as e:
        db.session.rollback()
        logger.warning(f'Could not record use of API token {token.id}: {e}')


def _error(message, status):
    resp = jsonify(error=message)
    resp.status_code = status
    return resp


def bearer_authenticator():
    """library_api.auth authenticator: None without a Bearer header, True for a live
    read-only token, otherwise an error response (401, or 429 when throttled)."""
    raw = _bearer()
    if raw is None:
        return None
    ip = get_client_ip()
    wait = _retry_after(ip)
    if wait:
        resp = _error('Too many failed attempts. Try again later.', 429)
        resp.headers['Retry-After'] = str(wait)
        return resp
    token = None
    if raw.startswith(TOKEN_PREFIX) and len(raw) <= 512:
        token = ApiToken.query.filter_by(token_hash=_hash(raw)).first()
    if token is None or token.revoked_at is not None:
        _record_failure(ip)
        return _error('Invalid API token', 401)
    _clear(ip)
    _note_use(token)
    return True


# --- admin management ------------------------------------------------------

api_tokens_admin = Blueprint('api_tokens_admin', __name__, url_prefix='/api/admin/api-tokens')


@api_tokens_admin.route('', methods=['GET'])
@strict_admin_required
def list_tokens():
    tokens = ApiToken.query.order_by(ApiToken.created_at.desc(), ApiToken.id.desc()).all()
    return jsonify({'tokens': [t.json() for t in tokens]})


@api_tokens_admin.route('', methods=['POST'])
@strict_admin_required
@json_body
def create_token():
    name = _clean_name(request.json_body.get('name')) or 'Read-only token'
    raw = TOKEN_PREFIX + secrets.token_urlsafe(TOKEN_ENTROPY_BYTES)
    token = ApiToken(name=name, token_hash=_hash(raw), prefix=raw[:PREFIX_DISPLAY_LENGTH],
                     created_by=current_user.id, created_at=_now())
    db.session.add(token)
    db.session.commit()
    logger.info(f"User '{current_user.username}' created API token {token.prefix}")
    return jsonify({'token': {**token.json(), 'secret': raw}}), 201


@api_tokens_admin.route('/<int:token_id>', methods=['DELETE'])
@strict_admin_required
def revoke_token(token_id):
    token = db.session.get(ApiToken, token_id)
    if token is None:
        return jsonify(error='API token not found.'), 404
    if token.revoked_at is None:
        token.revoked_at = _now()
        db.session.commit()
        logger.info(f"User '{current_user.username}' revoked API token {token.prefix}")
    return jsonify({'token': token.json()})
