"""add speaker and voice_sample tables

Revision ID: fork_008_speaker_voice_sample
Revises: fork_007_enrichment_step
"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_008_speaker_voice_sample'
down_revision = 'fork_007_enrichment_step'
branch_labels = None
depends_on = None


def upgrade():
    tables = sa.inspect(op.get_bind()).get_table_names()
    if 'speaker' not in tables:
        op.create_table(
            'speaker',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('video_id', sa.String(length=32), nullable=False),
            sa.Column('label', sa.String(length=64), nullable=False),
            sa.Column('embedding', sa.JSON(), nullable=True),
            sa.Column('spans', sa.JSON(), nullable=False),
            sa.Column('person_id', sa.Integer(), nullable=True),
            sa.Column('created_at', sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(['person_id'], ['person.id'], ondelete='SET NULL'),
            sa.PrimaryKeyConstraint('id'),
            sa.UniqueConstraint('video_id', 'label', name='uq_speaker_video_label'),
        )
        op.create_index('ix_speaker_video_id', 'speaker', ['video_id'])
    if 'voice_sample' not in tables:
        op.create_table(
            'voice_sample',
            sa.Column('id', sa.Integer(), nullable=False),
            sa.Column('person_id', sa.Integer(), nullable=False),
            sa.Column('embedding', sa.JSON(), nullable=False),
            sa.Column('source_speaker_id', sa.Integer(), nullable=True),
            sa.Column('origin', sa.String(length=16), nullable=False),
            sa.Column('created_at', sa.DateTime(), nullable=False),
            sa.ForeignKeyConstraint(['person_id'], ['person.id'], ondelete='CASCADE'),
            sa.ForeignKeyConstraint(['source_speaker_id'], ['speaker.id'], ondelete='SET NULL'),
            sa.PrimaryKeyConstraint('id'),
        )
        op.create_index('ix_voice_sample_person_id', 'voice_sample', ['person_id'])
        op.create_index('ix_voice_sample_source_speaker_id', 'voice_sample', ['source_speaker_id'])


def downgrade():
    tables = sa.inspect(op.get_bind()).get_table_names()
    if 'voice_sample' in tables:
        op.drop_table('voice_sample')
    if 'speaker' in tables:
        op.drop_table('speaker')
