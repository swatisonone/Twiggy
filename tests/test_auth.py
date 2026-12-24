from datetime import datetime, timedelta, timezone

import jwt
import pytest


def test_signup_then_login_then_profile(client, account):
    assert client.post("/api/auth/signup", json=account).status_code == 201
    login = client.post(
        "/api/auth/login", json={"email": account["email"].upper(), "password": account["password"]}
    )
    headers = {"Authorization": f"Bearer {login.json()['token']}"}
    profile = client.get("/api/profile", headers=headers).json()
    assert profile["diet"] == "veg"
    assert profile["allergens"] == ["peanut"]
    assert profile["address"] == "City centre, Pune"


def test_duplicate_email_is_refused(client, account):
    client.post("/api/auth/signup", json=account)
    account["email"] = account["email"].upper()
    assert client.post("/api/auth/signup", json=account).status_code == 409


def test_wrong_password_and_unknown_email_look_the_same(client, account):
    client.post("/api/auth/signup", json=account)
    wrong = client.post("/api/auth/login", json={"email": account["email"], "password": "nope"})
    unknown = client.post("/api/auth/login", json={"email": "nobody@example.com", "password": "nope"})
    assert wrong.status_code == unknown.status_code == 401
    assert wrong.json() == unknown.json()


def test_password_is_not_stored_in_plain_text(client, db, account):
    from app.models import User

    client.post("/api/auth/signup", json=account)
    stored = db.query(User).filter_by(email=account["email"]).one().password_hash
    assert stored.startswith("$argon2id$")


def forged(secret="test-secret-that-is-long-enough-for-hs256", sub="someone", days=1):
    exp = datetime.now(timezone.utc) + timedelta(days=days)
    return jwt.encode({"sub": sub, "exp": exp}, secret, algorithm="HS256")


@pytest.mark.parametrize(
    "token",
    [None, "garbage", forged(secret="x" * 40), forged(days=-1), forged(sub="no-such-user")],
    ids=["missing", "garbage", "wrong-secret", "expired", "deleted-user"],
)
def test_bad_tokens_are_refused(client, token):
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    assert client.get("/api/profile", headers=headers).status_code == 401
