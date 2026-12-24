from functools import wraps
from flask import current_app, Response, jsonify, request
from flask_login import current_user, login_required

from ..models import Video


def demo_restrict(f):
    """Block the decorated endpoint when the logged-in user is the demo account."""
    @wraps(f)
    def decorated(*args, **kwargs):
        if (
            current_app.config.get('DEMO_MODE')
            and current_user.is_authenticated
            and current_user.username == 'demo'
        ):
            return Response(status=403, response='This action is disabled in demo mode.')
        return f(*args, **kwargs)
    return decorated


def admin_required(f):
    """Require an administrator.

    Preserves the demo-mode bypass the inline checks in api/admin.py have always
    had, so the read-only demo instance keeps working as it does today. Anything
    that must never be reachable by the demo account uses strict_admin_required.
    """
    @wraps(f)
    @login_required
    def decorated(*args, **kwargs):
        if not current_user.admin and not current_app.config.get('DEMO_MODE'):
            return Response(status=403, response='Admin access required.')
        return f(*args, **kwargs)
    return decorated


def strict_admin_required(f):
    """Require a real administrator, with no demo-mode bypass.

    Used for user management: the demo account is not an admin, and must not be
    able to create accounts or change anyone's permissions.
    """
    @wraps(f)
    @login_required
    def decorated(*args, **kwargs):
        if not current_user.admin:
            return Response(status=403, response='Admin access required.')
        return f(*args, **kwargs)
    return decorated


def require_perm(*permissions):
    """Require that the user holds at least one of the named capabilities.

    Admins satisfy every check via User.can(). Ownership-scoped actions still need
    a per-object test — see require_media_perm and User.can_modify.
    """
    def wrapper(f):
        @wraps(f)
        @login_required
        def decorated(*args, **kwargs):
            if not any(current_user.can(p) for p in permissions):
                return Response(status=403, response='Permission denied.')
            return f(*args, **kwargs)
        return decorated
    return wrapper


def json_body(f):
    """Provide a guaranteed-dict JSON body, rejecting anything else with a 400.

    request.get_json() raises on a malformed or absent body and returns bare
    scalars for input like `"x"` or `5`, both of which would otherwise surface as
    a 500 or an AttributeError deeper in the handler.
    """
    @wraps(f)
    def decorated(*args, **kwargs):
        body = request.get_json(silent=True)
        if body is None:
            body = {} if not request.data else None
        if not isinstance(body, dict):
            return jsonify({'error': 'Expected a JSON object body.'}), 400
        request.json_body = body
        return f(*args, **kwargs)
    return decorated


def find_clip(video_id):
    """The Clip (Video row) with this id or None, fetched once per request: the token
    decorator and the view it guards share it."""
    cache = request.__dict__.setdefault('_clips', {})
    if video_id not in cache:
        cache[video_id] = Video.query.filter_by(video_id=video_id).first()
    return cache[video_id]


def editable_clip(video_id):
    """(video, None) when the current user may edit the Clip, else (None, error response):
    404 for an unknown Clip, 403 without edit rights (edit_own on own uploads, edit_any)."""
    video = find_clip(video_id)
    if video is None:
        return None, (jsonify(error='Clip not found.'), 404)
    if not current_user.can_modify(video, 'edit'):
        return None, (jsonify(error='You can only edit your own uploads.'), 403)
    return video, None


def reviewable_clip(video_id):
    """(video, None) when the current user may review the Clip (`User.can_review`), else
    (None, error response): 404 for an unknown Clip, 403 without the review right."""
    video = find_clip(video_id)
    if video is None:
        return None, (jsonify(error='Clip not found.'), 404)
    if not current_user.can_review(video):
        return None, (jsonify(error='Your account may not review this clip.'), 403)
    return video, None
