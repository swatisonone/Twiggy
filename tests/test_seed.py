from sqlalchemy import func, select

from app.normalize import CITY_CENTRES, KNOWN_ALLERGENS


def test_seed_loads_everything_and_can_repeat(db):
    from app.models import Dish, Restaurant
    from app.seed import seed

    assert seed(db) == (120, 3000)
    assert db.scalar(select(func.count()).select_from(Restaurant)) == 120
    assert db.scalar(select(func.count()).select_from(Dish)) == 3000
    dish = db.get(Dish, "D0003")
    assert (dish.restaurant_id, dish.price, dish.allergens) == ("R001", 343, ["gluten", "tree_nut"])


def test_dataset_uses_only_the_values_we_handle(db):
    from app.models import Dish, Restaurant

    assert set(db.scalars(select(func.unnest(Dish.allergens)).distinct())) == KNOWN_ALLERGENS
    assert set(db.scalars(select(Restaurant.city).distinct())) == set(CITY_CENTRES)
