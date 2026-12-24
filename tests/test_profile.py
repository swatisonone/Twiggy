import pytest


def test_eval_token_matches_the_published_contract(client):
    body = {"diet": "veg", "allergens": ["peanuts"], "city": "Pune", "budget": 500}
    response = client.post("/api/eval/token", json=body)
    assert response.status_code == 200
    assert list(response.json()) == ["token"]


@pytest.mark.parametrize("diet", ["veg", "jain", "eggetarian", "nonveg"])
def test_every_contract_diet_is_accepted(client, new_token, diet):
    assert client.get("/api/profile", headers=new_token(diet=diet)).json()["diet"] == diet


def test_every_supplied_intent_profile_is_accepted(new_token):
    import json
    from pathlib import Path

    for intent in json.loads(Path("data/intents.json").read_text(encoding="utf-8")):
        new_token(**intent["profile"])


def test_each_eval_token_is_a_separate_user(client, new_token):
    first, second = new_token(), new_token()
    client.patch("/api/profile", headers=first, json={"diet": "jain"})
    assert client.get("/api/profile", headers=second).json()["diet"] == "veg"


@pytest.mark.parametrize(
    "sent, stored",
    [
        (["Peanuts"], ["peanut"]),
        (["nuts"], ["peanut", "tree_nut"]),
        (["Tree Nuts", "milk"], ["dairy", "tree_nut"]),
        (["sesame"], ["sesame"]),
        ([" ", "soy", "soya"], ["soy"]),
        (None, []),
    ],
)
def test_allergens_are_normalised(client, new_token, sent, stored):
    assert client.get("/api/profile", headers=new_token(allergens=sent)).json()["allergens"] == stored


@pytest.mark.parametrize("bad", [{"diet": "keto"}, {"city": "Paris"}, {"budget": 0}])
def test_invalid_profiles_are_refused(client, bad):
    body = {"diet": "veg", "allergens": [], "city": "Pune"} | bad
    assert client.post("/api/eval/token", json=body).status_code == 422


def test_changing_city_moves_the_address(client, new_token):
    headers = new_token(city="Pune")
    updated = client.patch("/api/profile", headers=headers, json={"city": "Bangalore"}).json()
    assert updated["city"] == "Bengaluru"
    assert updated["address"] == "City centre, Bengaluru"
    assert updated["lat"] == pytest.approx(12.968)


def test_patch_changes_only_what_is_sent(client, new_token):
    headers = new_token(allergens=["soy"], budget=400)
    updated = client.patch("/api/profile", headers=headers, json={"budget": None}).json()
    assert updated["budget"] is None
    assert updated["allergens"] == ["soy"]
    assert client.patch("/api/profile", headers=headers, json={"diet": None}).status_code == 422
