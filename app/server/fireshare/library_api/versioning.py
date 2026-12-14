"""Client version gate for the library read API."""
import re

from flask import current_app, jsonify, request

CLIENT_VERSION_HEADER = 'X-Fireshare-Client-Version'
SERVER_VERSION = '0.1.0'
MIN_CLIENT_VERSION = '0.1.0'


def parse_version(text):
    if not re.fullmatch(r'\d+(\.\d+)*', text or ''):
        raise ValueError(text)
    return tuple(int(p) for p in text.split('.'))


def min_client_version():
    return current_app.config.get('LIBRARY_MIN_CLIENT_VERSION', MIN_CLIENT_VERSION)


def check():
    """None when allowed; a request without the header is allowed (browser debugging)."""
    sent = request.headers.get(CLIENT_VERSION_HEADER)
    if sent is None:
        return None
    minimum = min_client_version()
    try:
        too_old = parse_version(sent.strip()) < parse_version(minimum)
    except ValueError:
        return jsonify(error=f'Invalid {CLIENT_VERSION_HEADER} header'), 400
    if too_old:
        return jsonify(
            error=f'Client version {sent} is no longer supported. '
                  f'Please upgrade fireshare-lib to {minimum} or newer.',
            min_client_version=minimum,
            server_version=SERVER_VERSION,
        ), 426
    return None
