"""add enrichment_step.transcript_hash

Revision ID: fork_012_gemini_transcript_hash
Revises: fork_011_review
"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_012_gemini_transcript_hash'
down_revision = 'fork_011_review'
branch_labels = None
depends_on = None


def upgrade():
    columns = [c['name'] for c in sa.inspect(op.get_bind()).get_columns('enrichment_step')]
    if 'transcript_hash' not in columns:
        op.add_column('enrichment_step', sa.Column('transcript_hash', sa.String(length=64), nullable=True))


def downgrade():
    columns = [c['name'] for c in sa.inspect(op.get_bind()).get_columns('enrichment_step')]
    if 'transcript_hash' in columns:
        with op.batch_alter_table('enrichment_step') as batch:
            batch.drop_column('transcript_hash')
