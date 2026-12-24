"""Turn the words people use into the exact values the dataset uses."""

import re

# Centre of each city's restaurants in the dataset; the default delivery point.
CITY_CENTRES = {
    "Bengaluru": (12.9680, 77.5871),
    "Chennai": (13.0689, 80.2747),
    "Delhi": (28.6225, 77.2146),
    "Hyderabad": (17.3892, 78.4804),
    "Mumbai": (19.0590, 72.8782),
    "Pune": (18.5116, 73.8745),
}
CITY_ALIASES = {"bangalore": "Bengaluru", "new delhi": "Delhi", "bombay": "Mumbai", "madras": "Chennai"}

DIET_ALIASES = {
    "vegetarian": "veg",
    "egg": "eggetarian",
    "nonvegetarian": "nonveg",
}
DIETS = {"veg", "eggetarian", "nonveg", "jain"}

KNOWN_ALLERGENS = {"dairy", "egg", "gluten", "peanut", "shellfish", "soy", "tree_nut"}
ALLERGEN_ALIASES = {
    "peanuts": ["peanut"], "groundnut": ["peanut"], "groundnuts": ["peanut"],
    "tree_nuts": ["tree_nut"], "treenut": ["tree_nut"], "treenuts": ["tree_nut"],
    "cashew": ["tree_nut"], "cashews": ["tree_nut"], "almond": ["tree_nut"], "almonds": ["tree_nut"],
    # "nuts" is ambiguous, so take the safe reading and block both.
    "nut": ["peanut", "tree_nut"], "nuts": ["peanut", "tree_nut"],
    "milk": ["dairy"], "lactose": ["dairy"],
    "eggs": ["egg"],
    "wheat": ["gluten"],
    "soya": ["soy"], "soybean": ["soy"], "soybeans": ["soy"],
    "prawn": ["shellfish"], "prawns": ["shellfish"], "shrimp": ["shellfish"], "crab": ["shellfish"],
}


def normalize_diet(value: str) -> str:
    key = re.sub(r"[\s_-]", "", value.lower())
    diet = DIET_ALIASES.get(key, key)
    if diet not in DIETS:
        raise ValueError(f"diet must be one of: {', '.join(sorted(DIETS))}")
    return diet


def normalize_city(value: str) -> str:
    key = value.strip().lower()
    city = CITY_ALIASES.get(key, key.title())
    if city not in CITY_CENTRES:
        raise ValueError(f"city must be one of: {', '.join(CITY_CENTRES)}")
    return city


def normalize_allergens(values: list[str]) -> list[str]:
    """Allergens the dataset does not label are kept, so the user can be warned about them."""
    result: set[str] = set()
    for value in values:
        key = re.sub(r"[\s-]+", "_", value.strip().lower())
        if key:
            result.update(ALLERGEN_ALIASES.get(key, [key]))
    return sorted(result)
