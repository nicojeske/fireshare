"""add enrichment_step table

Revision ID: fork_003_enrichment_step
Revises: fork_002_webhook_pending
Create Date: 2026-12-14 10:00:00.000000

"""
from alembic import op
import sqlalchemy as sa


# revision identifiers, used by Alembic.
revision = 'fork_003_enrichment_step'
down_revision = 'fork_002_webhook_pending'
branch_labels = None
depends_on = None


def upgrade():
    if 'enrichment_step' in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        'enrichment_step',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('video_id', sa.String(length=32), nullable=False),
        sa.Column('step', sa.String(length=32), nullable=False),
        sa.Column('status', sa.String(length=16), nullable=False),
        sa.Column('attempts', sa.Integer(), nullable=False),
        sa.Column('last_error', sa.Text(), nullable=True),
        sa.Column('provider', sa.String(length=64), nullable=True),
        sa.Column('model', sa.String(length=128), nullable=True),
        sa.Column('prompt_version', sa.String(length=32), nullable=True),
        sa.Column('lore_hash', sa.String(length=64), nullable=True),
        sa.Column('output', sa.JSON(), nullable=True),
        sa.Column('not_before', sa.DateTime(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=False),
        sa.Column('started_at', sa.DateTime(), nullable=True),
        sa.Column('finished_at', sa.DateTime(), nullable=True),
        sa.PrimaryKeyConstraint('id'),
        sa.UniqueConstraint('video_id', 'step', name='uq_enrichment_step_video_step'),
    )
    with op.batch_alter_table('enrichment_step', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_enrichment_step_video_id'), ['video_id'], unique=False)
        batch_op.create_index(batch_op.f('ix_enrichment_step_status'), ['status'], unique=False)


def downgrade():
    op.drop_table('enrichment_step')
