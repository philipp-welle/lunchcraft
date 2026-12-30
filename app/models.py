"""Core domain models, constants, and default settings for the Cooking Recommender."""

from __future__ import annotations

from dataclasses import dataclass, field, asdict
from typing import Any

# Ingredient culinary roles drive dual-portion scaling:
# - protein: kept strong for both (Cristina needs high protein for satiety while losing weight)
# - carb: primary calorie lever (smaller portion for Cristina, generous for User)
# - veg: fiber & volume lever (generous for Cristina, strong for User)
# - fat_sauce: calorie-dense lever (moderate/measured for Cristina, boosted for User)
# - aromatics: herbs, spices, garlic, onion, stock, sauces in shared pot
VALID_ROLES = {"protein", "carb", "veg", "fat_sauce", "aromatics"}

# Protein slots for the 3-lunch weekly balance
# Slot 0: chicken (or veg if all_veggie)
# Slot 1: vegetarian
# Slot 2: red_meat_fish (or steak_split when steak_night, or veg if all_veggie)
MAIN_TO_SLOT = {
    "chicken": "chicken",
    "vegetarian": "vegetarian",
    "beef": "red_meat_fish",
    "fish": "red_meat_fish",
    "shrimp": "red_meat_fish",
    "pork": "red_meat_fish",
    "bacon/ham": "red_meat_fish",
    "sausage": "red_meat_fish",
    "steak_split": "red_meat_fish",
}

AISLE_ORDER = [
    "Produce & Herbs",
    "Meat & Seafood",
    "Dairy & Eggs",
    "Pantry & Grains",
    "Canned & Legumes",
    "Spices & Sauces",
    "Bakery & Frozen",
]

DEFAULT_PANTRY_STAPLES: list[str] = [
    "balsamic vinegar",
    "basmati rice",
    "coconut sugar",
    "coriander",
    "curry leaves",
    "dill",
    "gochujang paste",
    "honey",
    "lemon juice",
    "maple syrup",
    "milk",
    "olive oil",
    "parsley",
    "rice vinegar",
    "rosemary",
    "soy sauce",
    "spices",
    "sugar",
    "thai basil",
    "vinegar",
]

DEFAULT_SETTINGS: dict[str, Any] = {
    "user_name": "Phil",
    "partner_name": "Cristina",
    "user_target": {
        "kcal": 850,
        "protein_g": 45,
        "fiber_g": 12,
    },
    "partner_target": {
        "kcal": 500,
        "protein_g": 35,
        "fiber_g": 10,
    },
    "days_per_dish": 2,  # 2 days x 2 people = 4 portions per dish
    "dishes_per_week": 3,
    "max_lunch_prep_min": 45,
    "repeat_cooldown_weeks": 4,
    "new_recipes_per_week": 1,  # 0, 1, or 2 curated internet recipes mixed in
    "all_veggie_week": False,
    "steak_night_mode": "auto",  # "off", "auto" (every ~3 weeks), "force" (include this week)
    "packable_only": False,
    "health_priority": "high",  # "balanced" or "high"
    "exclude_max_rating": 2,  # Exclude rated dishes <= this star count (0 = off, 2 = hide 1-2 star dislikes; unrated 0 always allowed)
    "pantry_staples": list(DEFAULT_PANTRY_STAPLES),
}


@dataclass
class Ingredient:
    name: str
    amount: float  # Base amount for ONE standard reference serving (before dual scaling)
    unit: str  # g, ml, pcs, tbsp, tsp, cloves, cans
    role: str  # protein | carb | veg | fat_sauce | aromatics
    aisle: str = "Pantry & Grains"
    kcal_per_unit: float = 0.0
    protein_per_unit: float = 0.0
    fiber_per_unit: float = 0.0
    carbs_per_unit: float = 0.0
    fat_per_unit: float = 0.0
    for_person: str = "both"  # "both", "partner" (Cristina), "user" (for steak-split dishes)
    plate_separately: bool = False  # True if easy to plate different amounts (e.g. rice, cheese, avocado, steak)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Ingredient":
        return cls(
            name=str(data.get("name", "")).strip(),
            amount=float(data.get("amount", 0)),
            unit=str(data.get("unit", "g")).strip(),
            role=str(data.get("role", "aromatics")),
            aisle=str(data.get("aisle", "Pantry & Grains")),
            kcal_per_unit=float(data.get("kcal_per_unit", 0)),
            protein_per_unit=float(data.get("protein_per_unit", 0)),
            fiber_per_unit=float(data.get("fiber_per_unit", 0)),
            carbs_per_unit=float(data.get("carbs_per_unit", 0)),
            fat_per_unit=float(data.get("fat_per_unit", 0)),
            for_person=str(data.get("for_person", "both")),
            plate_separately=bool(data.get("plate_separately", False)),
        )


@dataclass
class Recipe:
    id: str
    name: str
    main: str  # chicken, vegetarian, beef, fish, shrimp, pork, bacon/ham, sausage, steak_split
    carbs: str  # Rice, Noodle, Potato, Bread, Quinoa/Couscous, None
    category: str  # German, Thai, Indian, Italian, Mexican, Korean, Japanese, Mediterranean, European, Middle Eastern
    source: str  # "user" (your usual list), "curated" (internet healthy mix), "custom" (added in app)
    prep_time_min: int
    packability: str  # "excellent", "good", "fresh_best"
    packability_tip: str
    ingredients: list[Ingredient] = field(default_factory=list)
    url: str = ""
    equipment: list[str] = field(default_factory=list)
    health_score: int = 7  # 1-10 overall healthy/fiber/protein score
    healthy_tweaks: list[str] = field(default_factory=list)
    user_booster: str = ""  # Optional easy calorie booster for User's plate
    steak_night: bool = False
    partner_protein_note: str = ""  # For steak-split dishes
    user_protein_note: str = ""  # For steak-split dishes
    notes: str = ""
    favorite: bool = False
    rating: int = 0  # 0 (unrated) to 5
    steps: list[str] = field(default_factory=list)
    image: str = ""  # Local path (/images/dishes/<id>.jpg or /uploads/...) or URL
    days_per_dish: int | None = None  # Optional override (e.g. 3 days = 6 portions for batch dishes like Lasagne)

    @property
    def slot(self) -> str:
        return MAIN_TO_SLOT.get(self.main.lower(), "red_meat_fish")

    def to_dict(self) -> dict[str, Any]:
        d = asdict(self)
        d["slot"] = self.slot
        return d

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "Recipe":
        ings = [
            ing if isinstance(ing, Ingredient) else Ingredient.from_dict(ing)
            for ing in data.get("ingredients", [])
        ]
        return cls(
            id=str(data["id"]),
            name=str(data["name"]).strip(),
            main=str(data.get("main", "vegetarian")).lower().strip(),
            carbs=str(data.get("carbs", "None")).strip() or "None",
            category=str(data.get("category", "European")).strip(),
            source=str(data.get("source", "custom")).strip(),
            prep_time_min=int(data.get("prep_time_min", 35)),
            packability=str(data.get("packability", "good")).strip(),
            packability_tip=str(data.get("packability_tip", "")).strip(),
            ingredients=ings,
            url=str(data.get("url", "")).strip(),
            equipment=list(data.get("equipment", [])),
            health_score=int(data.get("health_score", 7)),
            healthy_tweaks=list(data.get("healthy_tweaks", [])),
            user_booster=str(data.get("user_booster", "")).strip(),
            steak_night=bool(data.get("steak_night", False)),
            partner_protein_note=str(data.get("partner_protein_note", "")).strip(),
            user_protein_note=str(data.get("user_protein_note", "")).strip(),
            notes=str(data.get("notes", "")).strip(),
            favorite=bool(data.get("favorite", False)),
            rating=int(data.get("rating", 0)),
            steps=list(data.get("steps", [])),
            image=str(data.get("image", "")).strip(),
            days_per_dish=int(data["days_per_dish"]) if data.get("days_per_dish") else None,
        )
