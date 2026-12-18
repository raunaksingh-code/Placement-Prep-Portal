"""Erasing a user and everything tied to them.

Used by self-service account deletion (a data principal's right to erasure
under the DPDP Act 2023) and by the admin page. Every table below holds a NOT
NULL foreign key to the user, or to a skill they own, so rows are cleared in
dependency order before the user row itself.
"""

from sqlalchemy import or_
from sqlalchemy.orm import Session

from app.core.storage import storage
from app.models.connection import Connection
from app.models.education import Education
from app.models.experience import Experience
from app.models.message import Message
from app.models.project import Project
from app.models.resume import Resume
from app.models.skill import Skill, SkillEndorsement
from app.models.test import TestAttempt
from app.models.user import User


def delete_user_and_data(db: Session, user: User) -> None:
    user_id = user.id

    # Resume file in object/local storage first; the DB row goes below.
    resume = db.query(Resume).filter(Resume.user_id == user_id).first()
    if resume and resume.storage_key:
        try:
            storage.delete(resume.storage_key)
        except Exception:
            pass  # A missing file must not block erasure of the account.

    db.query(Message).filter(
        or_(Message.sender_id == user_id, Message.receiver_id == user_id)
    ).delete(synchronize_session=False)
    db.query(Connection).filter(
        or_(Connection.requester_id == user_id, Connection.addressee_id == user_id)
    ).delete(synchronize_session=False)
    db.query(SkillEndorsement).filter(SkillEndorsement.endorser_id == user_id).delete(synchronize_session=False)
    skill_ids = [s.id for s in db.query(Skill.id).filter(Skill.user_id == user_id).all()]
    if skill_ids:
        db.query(SkillEndorsement).filter(SkillEndorsement.skill_id.in_(skill_ids)).delete(synchronize_session=False)
    db.query(Skill).filter(Skill.user_id == user_id).delete(synchronize_session=False)
    db.query(Experience).filter(Experience.user_id == user_id).delete(synchronize_session=False)
    db.query(Education).filter(Education.user_id == user_id).delete(synchronize_session=False)
    db.query(Project).filter(Project.created_by_id == user_id).delete(synchronize_session=False)
    db.query(TestAttempt).filter(TestAttempt.user_id == user_id).delete(synchronize_session=False)
    db.query(Resume).filter(Resume.user_id == user_id).delete(synchronize_session=False)
    db.delete(user)
    db.commit()
