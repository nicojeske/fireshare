from flask import Blueprint, jsonify, request

from .. import db
from ..api.decorators import strict_admin_required
from ..models import CustomTag, User
from . import Person

persons_api = Blueprint('persons_api', __name__, url_prefix='/api/admin/persons')


@persons_api.route('', methods=['GET'])
@strict_admin_required
def list_persons():
    persons = sorted(Person.query.all(), key=lambda p: p.name.lower())
    return jsonify([p.json() for p in persons])


@persons_api.route('/<int:tag_id>', methods=['PUT'])
@strict_admin_required
def set_person(tag_id):
    """Mark the tag as a person tag and set (or clear, with user_id null) its User link."""
    tag = db.session.get(CustomTag, tag_id)
    if tag is None:
        return jsonify(error='Tag not found.'), 404
    data = request.get_json(silent=True) or {}
    user_id = data.get('user_id')
    if user_id is not None:
        if not isinstance(user_id, int) or isinstance(user_id, bool) or db.session.get(User, user_id) is None:
            return jsonify(error='User not found.'), 404
        taken = Person.query.filter(Person.user_id == user_id, Person.tag_id != tag_id).first()
        if taken:
            return jsonify(error=f'That user is already linked to "{taken.name}".'), 409
    person = Person.query.filter_by(tag_id=tag_id).first()
    if person is None:
        person = Person(tag_id=tag_id)
        db.session.add(person)
    person.user_id = user_id
    db.session.commit()
    return jsonify(person.json())


@persons_api.route('/<int:tag_id>', methods=['DELETE'])
@strict_admin_required
def unmark_person(tag_id):
    person = Person.query.filter_by(tag_id=tag_id).first()
    if person is None:
        return jsonify(error='Not a person tag.'), 404
    db.session.delete(person)
    db.session.commit()
    return '', 204
