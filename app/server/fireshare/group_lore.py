"""Group Lore (fork-only): one Markdown note plus Lore Terms, current version only.

Public seam for the Scribe and Gemini steps: `get_group_lore()` returns
`{'note': str, 'terms': [str], 'hash': str}` (empty values when nothing is saved).
Admin editing: GET/PUT /api/admin/group-lore (strict admin only).
"""
import hashlib
import json
from datetime import datetime

from flask import Blueprint, jsonify, request
from flask_login import current_user

from . import db
from .api.decorators import demo_restrict, json_body, strict_admin_required

group_lore_admin = Blueprint('group_lore_admin', __name__)

MAX_NOTE = 20000
MAX_TERMS = 2000


class GroupLore(db.Model):
    __tablename__ = 'group_lore'
    id = db.Column(db.Integer, primary_key=True)
    note = db.Column(db.Text, nullable=False, default='', server_default='')
    terms = db.Column(db.Text, nullable=False, default='', server_default='')  # one per line
    hash = db.Column(db.String(64), nullable=False, default='', server_default='')
    updated_at = db.Column(db.DateTime(), nullable=True)  # naive UTC
    updated_by = db.Column(db.Integer, db.ForeignKey('user.id', ondelete='SET NULL'), nullable=True)


def parse_terms(raw):
    """Lore Terms from free text: one per line, trimmed, blanks and duplicates dropped."""
    seen, terms = set(), []
    for line in (raw or '').splitlines():
        term = line.strip()
        if term and term not in seen:
            seen.add(term)
            terms.append(term)
    return terms


def compute_hash(note, terms):
    payload = json.dumps({'note': note, 'terms': terms}, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(payload.encode('utf-8')).hexdigest()


def get_group_lore():
    """Current Group Lore as {'note', 'terms' (list), 'hash'}; empty values when unset."""
    row = GroupLore.query.first()
    if row is None:
        return {'note': '', 'terms': [], 'hash': ''}
    return {'note': row.note or '', 'terms': parse_terms(row.terms), 'hash': row.hash or ''}


def save_group_lore(note, terms, user_id=None):
    """Replace the single Group Lore row. `terms` is a list of strings."""
    terms = parse_terms('\n'.join(terms))
    row = GroupLore.query.first() or GroupLore()
    row.note = note
    row.terms = '\n'.join(terms)
    row.hash = compute_hash(note, terms)
    row.updated_at = datetime.utcnow()
    row.updated_by = user_id
    db.session.add(row)
    db.session.commit()
    return get_group_lore()


def _lore_json():
    lore = get_group_lore()
    row = GroupLore.query.first()
    lore['updated_at'] = row.updated_at.isoformat() if row and row.updated_at else None
    return lore


@group_lore_admin.route('/api/admin/group-lore', methods=['GET'])
@strict_admin_required
def get_group_lore_admin():
    return jsonify(_lore_json())


@group_lore_admin.route('/api/admin/group-lore', methods=['PUT'])
@strict_admin_required
@demo_restrict
@json_body
def put_group_lore_admin():
    body = request.json_body
    note, terms = body.get('note', ''), body.get('terms', '')
    if not isinstance(note, str) or not isinstance(terms, (str, list)):
        return jsonify(error='note must be a string and terms a string or list'), 400
    if isinstance(terms, list) and not all(isinstance(t, str) for t in terms):
        return jsonify(error='terms must be strings'), 400
    if len(note) > MAX_NOTE:
        return jsonify(error=f'Note is limited to {MAX_NOTE} characters'), 400
    if isinstance(terms, str):
        terms = terms.splitlines()
    terms = parse_terms('\n'.join(terms))
    if len(terms) > MAX_TERMS:
        return jsonify(error=f'At most {MAX_TERMS} Lore Terms'), 400
    save_group_lore(note, terms, current_user.id)
    return jsonify(_lore_json())
