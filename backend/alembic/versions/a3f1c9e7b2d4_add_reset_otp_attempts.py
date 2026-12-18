"""Add reset_otp_attempts to users

Counts wrong guesses against the current password-reset code, so a code can be
cancelled after a few failures instead of being brute-forced.

Revision ID: a3f1c9e7b2d4
Revises: 6852df7da66b
Create Date: 2026-12-18 12:00:00

"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa


revision: str = 'a3f1c9e7b2d4'
down_revision: Union[str, None] = '6852df7da66b'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.add_column(sa.Column('reset_otp_attempts', sa.Integer(), nullable=False, server_default='0'))
    # Codes issued before this change were stored in plain text and are not
    # valid under the new hashed check - clear them so nobody is half-way.
    op.execute("UPDATE users SET reset_otp = NULL, reset_otp_expires_at = NULL")


def downgrade() -> None:
    with op.batch_alter_table('users', schema=None) as batch_op:
        batch_op.drop_column('reset_otp_attempts')
