from fastapi import FastAPI

from app.routes import auth, profile

app = FastAPI(title="Twiggy Genie")
app.include_router(auth.router)
app.include_router(profile.router)


@app.get("/healthz")
def healthz() -> dict[str, str]:
    """Does not touch the database, so uptime pings let Neon stay suspended."""
    return {"status": "ok"}
