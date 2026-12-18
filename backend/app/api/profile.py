from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from fastapi.responses import Response
from sqlalchemy.orm import Session

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models.education import Education
from app.models.experience import Experience
from app.models.resume import Resume
from app.models.skill import Skill, SkillEndorsement
from app.models.user import User
from app.schemas.education import EducationCreate, EducationOut
from app.schemas.experience import ExperienceCreate, ExperienceOut
from app.schemas.resume import ResumeOut
from app.schemas.skill import SkillCreate, SkillOut

router = APIRouter(prefix="/api/profile", tags=["profile"])

RESUME_CONTENT_TYPES = {
    "application/pdf",
    "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
}
MAX_RESUME_BYTES = 5 * 1024 * 1024

# File signatures. The browser-supplied content type is only a label, so the
# bytes themselves must match it.
_PDF_MAGIC = b"%PDF-"
_DOC_MAGIC = b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1"  # legacy .doc (OLE2)
_ZIP_MAGIC = b"PK\x03\x04"  # .docx is a zip container
_EXTENSIONS = {
    "application/pdf": ".pdf",
    "application/msword": ".doc",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document": ".docx",
}


def _content_matches_type(data: bytes, content_type: str | None) -> bool:
    if content_type == "application/pdf":
        # Some generators put a few bytes before the header; the spec allows 1KB.
        return _PDF_MAGIC in data[:1024]
    if content_type == "application/msword":
        return data.startswith(_DOC_MAGIC)
    if content_type == _EXTENSION_DOCX:
        return data.startswith(_ZIP_MAGIC) and b"word/" in data[:65536]
    return False


_EXTENSION_DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _safe_filename(name: str | None, content_type: str | None) -> str:
    """Keep a readable name but strip paths, quotes and control characters -
    it is echoed back in a Content-Disposition header on download."""
    import re
    base = (name or "resume").replace("\\", "/").split("/")[-1]
    base = re.sub(r"[^A-Za-z0-9 ._()-]", "_", base).strip(" .") or "resume"
    stem = base.rsplit(".", 1)[0][:100] or "resume"
    return stem + _EXTENSIONS.get(content_type or "", "")


def skill_out(db: Session, skill: Skill, viewer_id: int) -> SkillOut:
    return SkillOut(
        id=skill.id,
        name=skill.name,
        endorsement_count=len(skill.endorsements),
        endorsed_by_me=any(e.endorser_id == viewer_id for e in skill.endorsements),
    )


@router.post("/experiences", response_model=ExperienceOut, status_code=201)
def add_experience(body: ExperienceCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    exp = Experience(user_id=current_user.id, **body.model_dump())
    db.add(exp)
    db.commit()
    db.refresh(exp)
    return exp

@router.put("/experiences/{experience_id}", response_model=ExperienceOut)
def update_experience(
    experience_id: int, body: ExperienceCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
):
    exp = db.query(Experience).filter(Experience.id == experience_id, Experience.user_id == current_user.id).first()
    if not exp:
        raise HTTPException(status_code=404, detail="Experience not found")
    for key, value in body.model_dump().items():
        setattr(exp, key, value)
    db.commit()
    db.refresh(exp)
    return exp

@router.delete("/experiences/{experience_id}", status_code=204)
def delete_experience(experience_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    exp = db.query(Experience).filter(Experience.id == experience_id, Experience.user_id == current_user.id).first()
    if not exp:
        raise HTTPException(status_code=404, detail="Experience not found")
    db.delete(exp)
    db.commit()

@router.post("/education", response_model=EducationOut, status_code=201)
def add_education(body: EducationCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    edu = Education(user_id=current_user.id, **body.model_dump())
    db.add(edu)
    db.commit()
    db.refresh(edu)
    return edu

@router.put("/education/{education_id}", response_model=EducationOut)
def update_education(
    education_id: int, body: EducationCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
):
    edu = db.query(Education).filter(Education.id == education_id, Education.user_id == current_user.id).first()
    if not edu:
        raise HTTPException(status_code=404, detail="Education not found")
    for key, value in body.model_dump().items():
        setattr(edu, key, value)
    db.commit()
    db.refresh(edu)
    return edu

@router.delete("/education/{education_id}", status_code=204)
def delete_education(education_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    edu = db.query(Education).filter(Education.id == education_id, Education.user_id == current_user.id).first()
    if not edu:
        raise HTTPException(status_code=404, detail="Education not found")
    db.delete(edu)
    db.commit()

@router.post("/skills", response_model=SkillOut, status_code=201)
def add_skill(body: SkillCreate, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="Skill name cannot be empty")
    if db.query(Skill).filter(Skill.user_id == current_user.id, Skill.name == name).first():
        raise HTTPException(status_code=400, detail="You already have this skill listed")
    skill = Skill(user_id=current_user.id, name=name)
    db.add(skill)
    db.commit()
    db.refresh(skill)
    return skill_out(db, skill, current_user.id)

@router.delete("/skills/{skill_id}", status_code=204)
def delete_skill(skill_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    skill = db.query(Skill).filter(Skill.id == skill_id, Skill.user_id == current_user.id).first()
    if not skill:
        raise HTTPException(status_code=404, detail="Skill not found")
    db.delete(skill)
    db.commit()

@router.post("/skills/{skill_id}/endorse", response_model=SkillOut)
def toggle_endorsement(skill_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    skill = db.query(Skill).filter(Skill.id == skill_id).first()
    if not skill:
        raise HTTPException(status_code=404, detail="Skill not found")
    if skill.user_id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot endorse your own skill")
    existing = (
        db.query(SkillEndorsement)
        .filter(SkillEndorsement.skill_id == skill_id, SkillEndorsement.endorser_id == current_user.id)
        .first()
    )
    if existing:
        db.delete(existing)
    else:
        db.add(SkillEndorsement(skill_id=skill_id, endorser_id=current_user.id))
    db.commit()
    db.refresh(skill)
    return skill_out(db, skill, current_user.id)

import uuid
from fastapi.responses import RedirectResponse
from app.core.storage import storage

@router.post("/resume", response_model=ResumeOut)
async def upload_resume(
    file: UploadFile = File(...), db: Session = Depends(get_db), current_user: User = Depends(get_current_user)
):
    if file.content_type not in RESUME_CONTENT_TYPES:
        raise HTTPException(status_code=400, detail="Resume must be a PDF or Word document")
    # Read at most one byte past the limit so an oversized upload is rejected
    # without pulling the whole thing into memory.
    data = await file.read(MAX_RESUME_BYTES + 1)
    if not data:
        raise HTTPException(status_code=400, detail="Resume file is empty")
    file_size = len(data)
    if file_size > MAX_RESUME_BYTES:
        raise HTTPException(status_code=400, detail="Resume must be under 5MB")
    if not _content_matches_type(data, file.content_type):
        raise HTTPException(status_code=400, detail="That file doesn't look like a real PDF or Word document")

    # Generate safe unique key
    storage_key = f"resumes/{uuid.uuid4()}"
    filename = _safe_filename(file.filename, file.content_type)
    
    # Save to object storage
    storage.save(data, storage_key, file.content_type)

    resume = db.query(Resume).filter(Resume.user_id == current_user.id).first()
    if resume:
        # Delete old storage object if it exists
        if resume.storage_key:
            try:
                storage.delete(resume.storage_key)
            except Exception:
                pass # Non-fatal
                
        resume.filename = filename
        resume.content_type = file.content_type
        resume.data = None # Stop storing in DB
        resume.storage_key = storage_key
        resume.file_size = file_size
    else:
        resume = Resume(
            user_id=current_user.id, 
            filename=filename, 
            content_type=file.content_type, 
            data=None,
            storage_key=storage_key,
            file_size=file_size
        )
        db.add(resume)
    db.commit()
    db.refresh(resume)
    return resume

@router.delete("/resume", status_code=204)
def delete_resume(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    resume = db.query(Resume).filter(Resume.user_id == current_user.id).first()
    if resume:
        if resume.storage_key:
            try:
                storage.delete(resume.storage_key)
            except Exception:
                pass
        db.delete(resume)
        db.commit()

@router.get("/resume/{user_id}")
def download_resume(user_id: int, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    if user_id != current_user.id and not current_user.is_admin:
        raise HTTPException(status_code=403, detail="Not authorized to access this resume")
    resume = db.query(Resume).filter(Resume.user_id == user_id).first()
    if not resume:
        raise HTTPException(status_code=404, detail="No resume uploaded")
    # Older uploads were stored with the raw client file name.
    download_name = _safe_filename(resume.filename, resume.content_type)

    # Attempt to get presigned URL if storage provider supports it
    if resume.storage_key:
        url = storage.get_presigned_url(resume.storage_key, download_name, resume.content_type)
        if url:
            return RedirectResponse(url)
            
        # Fallback to proxying the file through FastAPI
        file_bytes = storage.get(resume.storage_key)
        if file_bytes is None:
            raise HTTPException(status_code=404, detail="Resume file not found in storage")
        content = file_bytes
    else:
        # Backward compatibility for existing DB blobs
        if not resume.data:
            raise HTTPException(status_code=404, detail="Resume data is missing")
        content = resume.data

    return Response(
        content=content,
        media_type=resume.content_type,
        headers={"Content-Disposition": f'attachment; filename="{download_name}"'},
    )
