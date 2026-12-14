"""Credential check for the library read API.

An authenticator takes no arguments and returns True (accepted), False (a
credential was recognised but is not allowed) or None (not its credential).
Later tickets append a read-only Bearer token authenticator here.
"""
from flask import jsonify
from flask_login import current_user


def _admin_session():
    if not current_user.is_authenticated:
        return None
    return bool(current_user.admin)


AUTHENTICATORS = [_admin_session]


def check():
    """Return None when the request may proceed, else an error response."""
    for authenticate in AUTHENTICATORS:
        result = authenticate()
        if result:
            return None
        if result is False:
            return jsonify(error='Forbidden'), 403
    return jsonify(error='Authentication required'), 401
