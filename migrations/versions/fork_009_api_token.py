"""add api_token table (read-only library API tokens)

Revision ID: fork_009_api_token
Revises: fork_002_webhook_pending
"""
from alembic import op
import sqlalchemy as sa

revision = 'fork_009_api_token'
down_revision = 'fork_002_webhook_pending'
branch_labels = None
depends_on = None


def upgrade():
    if 'api_token' in sa.inspect(op.get_bind()).get_table_names():
        return
    op.create_table(
        'api_token',
        sa.Column('id', sa.Integer(), nullable=False),
        sa.Column('name', sa.String(length=64), nullable=False),
        sa.Column('token_hash', sa.String(length=64), nullable=False),
        sa.Column('prefix', sa.String(length=24), nullable=False),
        sa.Column('created_by', sa.Integer(), nullable=True),
        sa.Column('created_at', sa.DateTime(), nullable=True),
        sa.Column('last_used_at', sa.DateTime(), nullable=True),
        sa.Column('revoked_at', sa.DateTime(), nullable=True),
        sa.ForeignKeyConstraint(['created_by'], ['user.id']),
        sa.PrimaryKeyConstraint('id'),
    )
    with op.batch_alter_table('api_token', schema=None) as batch_op:
        batch_op.create_index(batch_op.f('ix_api_token_token_hash'), ['token_hash'], unique=True)


def downgrade():
    if 'api_token' in sa.inspect(op.get_bind()).get_table_names():
        op.drop_table('api_token')
