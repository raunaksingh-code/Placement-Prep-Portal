from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import func, or_
from sqlalchemy.orm import Session, joinedload

from app.api.deps import get_current_user
from app.db.session import get_db
from app.models.company import Company, InterviewQuestion, JobDescription
from app.models.learning import Subject, Topic, TopicContent
from app.schemas.company import (
    CompanyDetailOut,
    CompanySummary,
    InterviewQuestionOut,
    JDDetailOut,
    JDSummary,
    PrepTopic,
    QuestionBankPage,
)
from app.seed.category_map import CATEGORY_TOPICS, DEFAULT_TOPICS
from app.core.campus import require_campus_network

router = APIRouter(
    prefix="/api",
    tags=["companies"],
    # Confidential placement material: campus Wi-Fi only (admins exempt).
    dependencies=[Depends(get_current_user), Depends(require_campus_network)],
)

ROUND_ORDER = [
    "Aptitude Test",
    "Writing Assessment",
    "Group Discussion",
    "L1 Interview",
    "L2 Interview",
    "L3 Interview",
    "L4 Interview",
    "HR Round",
    "Leadership Round",
]


def _question_out(q: InterviewQuestion) -> InterviewQuestionOut:
    return InterviewQuestionOut(
        id=q.id,
        company_slug=q.company.slug,
        company_name=q.company.name,
        role=q.role,
        module=q.module or "PGDM 2",
        round_name=q.round_name,
        category=q.category,
        text=q.text,
        starred=q.starred,
        is_note=q.is_note,
    )


def _jd_summary(jd: JobDescription) -> JDSummary:
    return JDSummary(
        id=jd.id,
        slug=jd.slug,
        role=jd.role,
        category=jd.category,
        company_slug=jd.company.slug,
        company_name=jd.company.name,
        skills=jd.skills or [],
    )


# Batches. PGDM 1 recruiting is summer internships; PGDM 2 is final placements.
# Job descriptions on file all come from final-placement drives, so they count
# towards PGDM 2; interview questions carry their own module tag.
JD_MODULE = "PGDM 2"
MODULES = ("PGDM 1", "PGDM 2")


def _plain(value):
    # These handlers are also called directly from Python (not only via HTTP),
    # where an omitted argument arrives as the Query(...) default object.
    if isinstance(value, str):
        return value
    default = getattr(value, "default", None)
    return default if isinstance(default, str) else None


def _company_modules(db: Session) -> dict[int, list[str]]:
    mods: dict[int, set[str]] = {}
    for (cid,) in db.query(JobDescription.company_id).distinct():
        mods.setdefault(cid, set()).add(JD_MODULE)
    for cid, module in db.query(InterviewQuestion.company_id, InterviewQuestion.module).distinct():
        mods.setdefault(cid, set()).add(module or "PGDM 2")
    return {cid: sorted(m) for cid, m in mods.items()}


@router.get("/companies", response_model=list[CompanySummary])
def list_companies(
    q: str | None = Query(None, description="Filter by company name"),
    module: str | None = Query(None, description='Batch: "PGDM 1" (summer internships) or "PGDM 2" (final placements)'),
    db: Session = Depends(get_db),
):
    q_str = _plain(q)
    module_str = _plain(module)
    if module_str not in MODULES:
        module_str = None
    include_jds = module_str in (None, JD_MODULE)

    modules_by_company = _company_modules(db)

    query = db.query(Company)
    if q_str:
        query = query.filter(Company.name.ilike(f"%{q_str}%"))
    companies = query.order_by(Company.name).all()
    if module_str:
        companies = [c for c in companies if module_str in modules_by_company.get(c.id, [])]

    jd_counts = (
        dict(db.query(JobDescription.company_id, func.count(JobDescription.id)).group_by(JobDescription.company_id).all())
        if include_jds
        else {}
    )
    q_query = db.query(InterviewQuestion.company_id, func.count(InterviewQuestion.id))
    if module_str:
        q_query = q_query.filter(InterviewQuestion.module == module_str)
    q_counts = dict(q_query.group_by(InterviewQuestion.company_id).all())

    roles_by_company: dict[int, list[str]] = {}
    if include_jds:
        for company_id, role in db.query(JobDescription.company_id, JobDescription.role).all():
            roles_by_company.setdefault(company_id, []).append(role)

    iq_query = db.query(InterviewQuestion.company_id, InterviewQuestion.role)
    if module_str:
        iq_query = iq_query.filter(InterviewQuestion.module == module_str)
    for company_id, role in iq_query.distinct().all():
        existing = roles_by_company.setdefault(company_id, [])
        if role not in existing:
            existing.append(role)

    return [
        CompanySummary(
            id=c.id,
            slug=c.slug,
            name=c.name,
            jd_count=jd_counts.get(c.id, 0),
            question_count=q_counts.get(c.id, 0),
            roles=sorted(roles_by_company.get(c.id, []))[:6],
            modules=modules_by_company.get(c.id, []),
        )
        for c in companies
    ]


@router.get("/companies/{slug}", response_model=CompanyDetailOut)
def company_detail(
    slug: str,
    module: str | None = Query(None, description='Limit to one batch: "PGDM 1" or "PGDM 2"'),
    db: Session = Depends(get_db),
):
    company = db.query(Company).filter(Company.slug == slug).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    module_str = _plain(module)
    if module_str not in MODULES:
        module_str = None

    jds = []
    if module_str in (None, JD_MODULE):
        jds = (
            db.query(JobDescription)
            .options(joinedload(JobDescription.company))
            .filter(JobDescription.company_id == company.id)
            .order_by(JobDescription.role)
            .all()
        )
    rounds_q = db.query(InterviewQuestion.round_name).filter(InterviewQuestion.company_id == company.id)
    count_q = db.query(func.count(InterviewQuestion.id)).filter(InterviewQuestion.company_id == company.id)
    if module_str:
        rounds_q = rounds_q.filter(InterviewQuestion.module == module_str)
        count_q = count_q.filter(InterviewQuestion.module == module_str)
    rounds = [r[0] for r in rounds_q.distinct().all()]

    modules: set[str] = set()
    if db.query(JobDescription.id).filter(JobDescription.company_id == company.id).first():
        modules.add(JD_MODULE)
    for (m,) in db.query(InterviewQuestion.module).filter(InterviewQuestion.company_id == company.id).distinct():
        modules.add(m or "PGDM 2")

    return CompanyDetailOut(
        id=company.id,
        slug=company.slug,
        name=company.name,
        job_descriptions=[_jd_summary(jd) for jd in jds],
        question_count=count_q.scalar() or 0,
        rounds=sorted(rounds, key=lambda r: ROUND_ORDER.index(r) if r in ROUND_ORDER else 99),
        modules=sorted(modules),
        module=module_str,
    )


@router.get("/jds", response_model=list[JDSummary])
def list_jds(
    category: str | None = None,
    q: str | None = None,
    db: Session = Depends(get_db),
):
    query = db.query(JobDescription).options(joinedload(JobDescription.company))
    if category:
        query = query.filter(JobDescription.category == category)
    if q:
        like = f"%{q}%"
        query = query.join(Company).filter(
            or_(JobDescription.role.ilike(like), Company.name.ilike(like))
        )
    jds = query.order_by(JobDescription.role).all()
    return [_jd_summary(jd) for jd in jds]


@router.get("/jd-categories", response_model=list[str])
def jd_categories(db: Session = Depends(get_db)):
    rows = db.query(JobDescription.category).distinct().all()
    return sorted(r[0] for r in rows)


def _match_role(jd_role: str, question_role: str) -> bool:
    """Loose match between a JD role title and a tracker role label.

    The two sources name roles differently ("MT - Business Analyst" vs
    "Business Analyst"), so compare on significant words rather than exactly.
    """
    stop = {"the", "and", "for", "of", "-", "mt", "a", "senior", "associate", "manager"}
    a = {w for w in jd_role.lower().replace("-", " ").split() if w not in stop and len(w) > 2}
    b = {w for w in question_role.lower().replace("-", " ").split() if w not in stop and len(w) > 2}
    if not a or not b:
        return False
    return bool(a & b)


@router.get("/jds/{slug}", response_model=JDDetailOut)
def jd_detail(slug: str, db: Session = Depends(get_db)):
    jd = (
        db.query(JobDescription)
        .options(joinedload(JobDescription.company))
        .filter(JobDescription.slug == slug)
        .first()
    )
    if not jd:
        raise HTTPException(status_code=404, detail="Job description not found")

    # Prep plan: aptitude topics prioritised for this role category
    slugs = CATEGORY_TOPICS.get(jd.category, DEFAULT_TOPICS)
    topics = (
        db.query(Topic)
        .options(joinedload(Topic.subject), joinedload(Topic.content))
        .filter(Topic.slug.in_(slugs))
        .all()
    )
    by_slug = {t.slug: t for t in topics}
    prep_topics = [
        PrepTopic(
            slug=t.slug,
            title=t.title,
            subject_name=t.subject.name,
            has_content=bool(t.content and t.content.rich),
        )
        for s in slugs
        if (t := by_slug.get(s))
    ]

    # Interview questions from the same company, preferring the same role
    all_company_qs = (
        db.query(InterviewQuestion)
        .options(joinedload(InterviewQuestion.company))
        .filter(InterviewQuestion.company_id == jd.company_id)
        .order_by(InterviewQuestion.order)
        .all()
    )
    same_role = [q for q in all_company_qs if _match_role(jd.role, q.role)]
    questions = same_role or all_company_qs
    questions.sort(
        key=lambda q: (
            ROUND_ORDER.index(q.round_name) if q.round_name in ROUND_ORDER else 99,
            q.order,
        )
    )

    related = (
        db.query(JobDescription)
        .options(joinedload(JobDescription.company))
        .filter(JobDescription.company_id == jd.company_id, JobDescription.id != jd.id)
        .order_by(JobDescription.role)
        .all()
    )

    return JDDetailOut(
        id=jd.id,
        slug=jd.slug,
        role=jd.role,
        category=jd.category,
        company_slug=jd.company.slug,
        company_name=jd.company.name,
        skills=jd.skills or [],
        sections=jd.sections,
        full_text=jd.full_text,
        source_file=jd.source_file,
        prep_topics=prep_topics,
        interview_questions=[_question_out(q) for q in questions],
        related_roles=[_jd_summary(r) for r in related],
    )


@router.get("/question-bank", response_model=QuestionBankPage)
def question_bank(
    module: str | None = None,
    company: str | None = None,
    round_name: str | None = None,
    category: str | None = None,
    role: str | None = None,
    q: str | None = None,
    starred_only: bool = False,
    limit: int = Query(60, le=300),
    offset: int = 0,
    db: Session = Depends(get_db),
):
    query = db.query(InterviewQuestion).options(joinedload(InterviewQuestion.company)).join(Company)
    if module:
        query = query.filter(InterviewQuestion.module == module)
    if company:
        query = query.filter(Company.slug == company)
    if round_name:
        query = query.filter(InterviewQuestion.round_name == round_name)
    if category:
        query = query.filter(InterviewQuestion.category == category)
    if role:
        query = query.filter(InterviewQuestion.role.ilike(f"%{role}%"))
    if starred_only:
        query = query.filter(InterviewQuestion.starred.is_(True))
    if q:
        query = query.filter(InterviewQuestion.text.ilike(f"%{q}%"))

    total = query.count()
    limit_val = limit.default if hasattr(limit, "default") else int(limit)
    offset_val = offset.default if hasattr(offset, "default") else int(offset)
    items = (
        query.order_by(Company.name, InterviewQuestion.role, InterviewQuestion.order)
        .offset(offset_val)
        .limit(limit_val)
        .all()
    )

    comp_query = db.query(Company.name).join(InterviewQuestion)
    rnd_query = db.query(InterviewQuestion.round_name)
    cat_query = db.query(InterviewQuestion.category)
    if module:
        comp_query = comp_query.filter(InterviewQuestion.module == module)
        rnd_query = rnd_query.filter(InterviewQuestion.module == module)
        cat_query = cat_query.filter(InterviewQuestion.module == module)

    companies = [r[0] for r in comp_query.distinct().all()]
    rounds = [r[0] for r in rnd_query.distinct().all()]
    categories = [r[0] for r in cat_query.distinct().all()]
    all_modules = [r[0] for r in db.query(InterviewQuestion.module).distinct().order_by(InterviewQuestion.module).all()]

    return QuestionBankPage(
        total=total,
        items=[_question_out(i) for i in items],
        companies=sorted(companies),
        rounds=sorted(rounds, key=lambda r: ROUND_ORDER.index(r) if r in ROUND_ORDER else 99),
        categories=sorted(categories),
        modules=all_modules or ["PGDM 1", "PGDM 2"],
    )
