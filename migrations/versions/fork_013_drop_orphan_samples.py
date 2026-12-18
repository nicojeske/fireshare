"""delete confirmed voice samples with no source Speaker

Earlier re-runs learned samples that no Speaker row owns any more; they could never be
unlearned. Seed samples and samples still tied to a Speaker stay.

Irreversible: the rows are deleted, so downgrade is a no-op and does not bring them back.

Revision ID: fork_013_drop_orphan_samples
Revises: fork_012_gemini_transcript_hash
"""
from alembic import op

revision = 'fork_013_drop_orphan_samples'
down_revision = 'fork_012_gemini_transcript_hash'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("DELETE FROM voice_sample WHERE origin = 'confirmed' AND source_speaker_id IS NULL")


def downgrade():
    pass
