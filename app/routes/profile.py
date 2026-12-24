from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.normalize import CITY_CENTRES
from app.schemas import ProfileResponse, ProfileUpdate
from app.security import current_user
from app.users import default_address

router = APIRouter(prefix="/api/profile", tags=["profile"])


@router.get("", response_model=ProfileResponse)
def read_profile(user: User = Depends(current_user)):
    return user.profile


@router.patch("", response_model=ProfileResponse)
def update_profile(
    body: ProfileUpdate, user: User = Depends(current_user), db: Session = Depends(get_db)
):
    changes = body.model_dump(exclude_unset=True)
    cleared = [field for field, value in changes.items() if value is None and field != "budget"]
    if cleared:
        raise HTTPException(422, f"These fields cannot be null: {', '.join(cleared)}")
    if ("lat" in changes) != ("lng" in changes):
        raise HTTPException(422, "Send lat and lng together")

    profile = user.profile
    if changes.get("city", profile.city) != profile.city:
        # The old address belongs to the old city, so start from the new city's centre.
        profile.address = default_address(changes["city"])
        profile.lat, profile.lng = CITY_CENTRES[changes["city"]]
    for field, value in changes.items():
        setattr(profile, field, value)
    db.commit()
    return profile
