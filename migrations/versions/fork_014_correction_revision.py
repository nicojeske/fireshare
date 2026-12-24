"""add correction.revision

Corrections that exist already start at 1, like a new one.

Revision ID: fork_014_correction_revision
Revises: fork_013_drop_orphan_samples
"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_014_correction_revision'
down_revision = 'fork_013_drop_orphan_samples'
branch_labels = None
depends_on = None


def upgrade():
    columns = [c['name'] for c in sa.inspect(op.get_bind()).get_columns('correction')]
    if 'revision' not in columns:
        op.add_column('correction', sa.Column('revision', sa.Integer(), nullable=False, server_default='1'))


def downgrade():
    columns = [c['name'] for c in sa.inspect(op.get_bind()).get_columns('correction')]
    if 'revision' in columns:
        with op.batch_alter_table('correction') as batch:
            batch.drop_column('revision')
