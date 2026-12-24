from sqlalchemy.orm import Session

from app.models import Profile, User
from app.normalize import CITY_CENTRES
from app.schemas import EvalProfile


def default_address(city: str) -> str:
    return f"City centre, {city}"


def create_user(
    db: Session,
    profile: EvalProfile,
    name: str,
    email: str | None = None,
    password_hash: str | None = None,
    address: str | None = None,
) -> User:
    lat, lng = CITY_CENTRES[profile.city]
    user = User(
        name=name,
        email=email,
        password_hash=password_hash,
        profile=Profile(
            diet=profile.diet,
            allergens=profile.allergens,
            city=profile.city,
            address=address or default_address(profile.city),
            lat=lat,
            lng=lng,
            budget=profile.budget,
        ),
    )
    db.add(user)
    db.commit()
    return user
