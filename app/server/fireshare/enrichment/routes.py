from flask import Blueprint, jsonify, request

from ..api.decorators import strict_admin_required
from ..review import settings as review_settings
from . import admin

enrichment_admin = Blueprint('enrichment_admin', __name__, url_prefix='/api/admin/enrichment')


def _call(fn, *args):
    try:
        return jsonify({'count': fn(*args)})
    except admin.EnrichmentError as e:
        return jsonify({'error': str(e)}), 400


@enrichment_admin.route('', methods=['GET'])
@strict_admin_required
def get_status():
    return jsonify(admin.status())


@enrichment_admin.route('/backfill', methods=['POST'])
@strict_admin_required
def backfill():
    return _call(admin.backfill)


@enrichment_admin.route('/retry-failed', methods=['POST'])
@strict_admin_required
def retry_failed():
    return _call(admin.retry_failed, (request.get_json(silent=True) or {}).get('step'))


@enrichment_admin.route('/rerun', methods=['POST'])
@strict_admin_required
def rerun():
    body = request.get_json(silent=True) or {}
    ids = body.get('video_ids')
    if ids is not None and (not isinstance(ids, list) or not all(isinstance(i, str) for i in ids)):
        return jsonify({'error': 'video_ids must be a list of clip ids'}), 400
    return _call(admin.rerun, body.get('step'), ids)


@enrichment_admin.route('/settings', methods=['PUT'])
@strict_admin_required
def put_settings():
    value = (request.get_json(silent=True) or {}).get('hold_gemini_until_reviewed')
    if not isinstance(value, bool):
        return jsonify({'error': 'hold_gemini_until_reviewed must be true or false'}), 400
    review_settings.set_hold(value)
    return jsonify({'hold_gemini_until_reviewed': review_settings.hold_enabled()})
