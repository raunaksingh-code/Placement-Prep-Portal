from fastapi import APIRouter, Depends, Request

from app.api.deps import get_optional_user
from app.core.campus import CAMPUS_ONLY_MESSAGE, campus_access, campus_only_enabled, is_campus_ip
from app.core.rate_limit import client_ip
from app.models.user import User

router = APIRouter(prefix="/api/campus", tags=["campus"])


@router.get("/status")
def campus_status(request: Request, current_user: User | None = Depends(get_optional_user)):
    """Whether this request may open campus-only modules (JDs, questions).

    Shows the caller their own public IP, which helps when the campus
    network's addresses change and CAMPUS_NETWORKS needs updating."""
    ip = client_ip(request)
    on_campus = is_campus_ip(ip)
    if current_user is not None:
        allowed = campus_access(request, current_user)
    else:
        allowed = on_campus or not campus_only_enabled()
    return {
        "allowed": allowed,
        "on_campus": on_campus,
        "restricted": campus_only_enabled(),
        "ip": ip,
        "message": None if allowed else CAMPUS_ONLY_MESSAGE,
    }
