"""Library read API (fork-only blueprint).

Serves Clip Context to the compilation tooling. Registered from create_app with
one hook line; upstream routes and tables are untouched.

Extension points:
- context.SECTIONS: one builder per top-level Clip Context key.
- auth.AUTHENTICATORS: one callable per accepted credential (admin session today).
- routes.py: add endpoints on the `library_api` blueprint; the version check and
  auth run in before_request for every route.
"""
from flask import Blueprint

library_api = Blueprint('library_api', __name__, url_prefix='/api/library')

from . import routes  # noqa: E402,F401
from . import video_download  # noqa: E402,F401
