from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import VerifyMismatchError
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from app.config import settings
from app.db import get_db
from app.models import User

hasher = PasswordHasher()
bearer = HTTPBearer(auto_error=False)
# Checked when an email is unknown, so response time does not reveal who has an account.
DUMMY_HASH = hasher.hash("no-such-user")


def hash_password(password: str) -> str:
    return hasher.hash(password)


def verify_password(password: str, password_hash: str | None) -> bool:
    try:
        matches = hasher.verify(password_hash or DUMMY_HASH, password)
    except VerifyMismatchError:
        return False
    return matches and password_hash is not None


def create_token(user_id: str) -> str:
    expires = datetime.now(timezone.utc) + timedelta(days=settings.token_days)
    return jwt.encode({"sub": user_id, "exp": expires}, settings.jwt_secret, algorithm="HS256")


def user_id_from_token(token: str) -> str | None:
    """Shared by REST and MCP, so one token works for both."""
    try:
        claims = jwt.decode(
            token, settings.jwt_secret, algorithms=["HS256"], options={"require": ["sub", "exp"]}
        )
    except jwt.InvalidTokenError:
        return None
    return claims["sub"]


def current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    user_id = user_id_from_token(credentials.credentials) if credentials else None
    user = db.get(User, user_id) if user_id else None
    if user is None:
        raise HTTPException(401, "Missing or invalid token", headers={"WWW-Authenticate": "Bearer"})
    return user
