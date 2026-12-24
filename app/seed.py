"""Load the dataset. Safe to repeat: existing rows are updated, never duplicated."""

import json
from pathlib import Path

from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.orm import Session

from app.db import SessionLocal
from app.models import Dish, Restaurant

DATA = Path(__file__).parent.parent / "data"


def upsert(db: Session, model, rows: list[dict]) -> None:
    statement = insert(model)
    updates = {column: statement.excluded[column] for column in rows[0] if column != "id"}
    db.execute(statement.on_conflict_do_update(index_elements=["id"], set_=updates), rows)


def seed(db: Session) -> tuple[int, int]:
    restaurants = json.loads((DATA / "restaurants.json").read_text(encoding="utf-8"))
    dishes = json.loads((DATA / "dishes.json").read_text(encoding="utf-8"))
    for restaurant in restaurants:
        restaurant["raw_description"] = restaurant.pop("description")
    upsert(db, Restaurant, restaurants)
    upsert(db, Dish, dishes)
    db.commit()
    return len(restaurants), len(dishes)


if __name__ == "__main__":
    with SessionLocal() as session:
        print("Seeded %d restaurants and %d dishes" % seed(session))
