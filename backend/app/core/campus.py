"""Campus-network restriction for confidential placement material.

Company JDs, the question bank and interview questions may only be viewed
from the campus Wi-Fi (GLIMG-NET), identified by its public IP addresses
(settings.CAMPUS_NETWORKS). Admins can view them from anywhere.
"""

from __future__ import annotations

import ipaddress
from functools import lru_cache

from fastapi import Depends, HTTPException, Request, status

from app.api.deps import get_current_user
from app.core.config import settings
from app.core.rate_limit import client_ip
from app.models.user import User

CAMPUS_ONLY_MESSAGE = (
    "Company JDs and interview questions can only be opened on the GLIM campus Wi-Fi (GLIMG-NET). "
    "Connect to the campus network and try again."
)


@lru_cache(maxsize=8)
def _networks(raw: str) -> tuple[ipaddress._BaseNetwork, ...]:
    nets = []
    for part in raw.replace(";", ",").split(","):
        part = part.strip()
        if part:
            nets.append(ipaddress.ip_network(part, strict=False))
    return tuple(nets)


def campus_only_enabled() -> bool:
    return settings.is_production if settings.CAMPUS_ONLY is None else settings.CAMPUS_ONLY


def is_campus_ip(ip: str) -> bool:
    try:
        addr = ipaddress.ip_address(ip)
    except ValueError:
        return False
    if getattr(addr, "ipv4_mapped", None):
        addr = addr.ipv4_mapped
    return any(addr in net for net in _networks(settings.CAMPUS_NETWORKS))


def campus_access(request: Request, user: User) -> bool:
    """True if this request may see campus-only material."""
    if not campus_only_enabled() or user.is_admin:
        return True
    return is_campus_ip(client_ip(request))


def require_campus_network(request: Request, user: User = Depends(get_current_user)) -> None:
    if not campus_access(request, user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=CAMPUS_ONLY_MESSAGE)
