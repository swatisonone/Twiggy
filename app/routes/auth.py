from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.db import get_db
from app.models import User
from app.schemas import EvalProfile, LoginRequest, SignupRequest, TokenResponse
from app.security import create_token, hash_password, verify_password
from app.users import create_user

router = APIRouter(prefix="/api", tags=["auth"])


@router.post("/auth/signup", status_code=201)
def signup(body: SignupRequest, db: Session = Depends(get_db)) -> TokenResponse:
    try:
        user = create_user(
            db, body, body.name, body.email.lower(), hash_password(body.password), body.address
        )
    except IntegrityError:
        raise HTTPException(409, "An account with this email already exists")
    return TokenResponse(token=create_token(user.id))


@router.post("/auth/login")
def login(body: LoginRequest, db: Session = Depends(get_db)) -> TokenResponse:
    user = db.scalar(select(User).where(User.email == body.email.lower()))
    if not verify_password(body.password, user.password_hash if user else None):
        raise HTTPException(401, "Wrong email or password")
    return TokenResponse(token=create_token(user.id))


@router.post("/eval/token", tags=["evaluation"])
def eval_token(body: EvalProfile, db: Session = Depends(get_db)) -> TokenResponse:
    """Create a fresh, isolated user with this profile. The token works for REST and MCP."""
    return TokenResponse(token=create_token(create_user(db, body, "Evaluation user").id))
