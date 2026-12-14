"""add source_note

Revision ID: fork_008_source_note
Revises: fork_002_webhook_pending
Create Date: 2026-12-14 12:00:00.000000

"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_008_source_note'
down_revision = 'fork_002_webhook_pending'
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        'source_note',
        sa.Column('video_id', sa.String(length=32), nullable=False),
        sa.Column('kind', sa.String(length=64), nullable=True),
        sa.Column('reason', sa.Text(), nullable=True),
        sa.Column('quote', sa.Text(), nullable=True),
        sa.PrimaryKeyConstraint('video_id'),
    )


def downgrade():
    op.drop_table('source_note')
