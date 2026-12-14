"""add person table

Revision ID: fork_005_person
Revises: fork_002_webhook_pending
"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_005_person'
down_revision = 'fork_002_webhook_pending'
branch_labels = None
depends_on = None


def upgrade():
    bind = op.get_bind()
    if 'person' in sa.inspect(bind).get_table_names():
        return
    op.create_table(
        'person',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('tag_id', sa.Integer(), nullable=False),
        sa.Column('user_id', sa.Integer(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(['tag_id'], ['custom_tag.id'], ondelete='CASCADE'),
        sa.ForeignKeyConstraint(['user_id'], ['user.id'], ondelete='SET NULL'),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('tag_id', name='uq_person_tag_id'),
        sa.UniqueConstraint('user_id', name='uq_person_user_id'),
    )


def downgrade():
    if 'person' in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table('person')
