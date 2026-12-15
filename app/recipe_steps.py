"""Attach detailed, chronological 5-7 step cooking instructions to all 200 recipes."""

from __future__ import annotations

import json
from pathlib import Path

from app.models import Recipe
from app.steps_user import USER_RECIPE_STEPS
from app.steps_curated import CURATED_EXTRA_STEPS

_DETAILED_JSON = Path(__file__).resolve().parent / "detailed_steps.json"
DETAILED_STEPS: dict[str, list[str]] = (
    json.loads(_DETAILED_JSON.read_text(encoding="utf-8"))
    if _DETAILED_JSON.is_file()
    else {}
)

ALL_RECIPE_STEPS: dict[str, list[str]] = {
    **USER_RECIPE_STEPS,
    **CURATED_EXTRA_STEPS,
    **DETAILED_STEPS,
}


def attach_seed_steps(recipes: list[Recipe]) -> list[Recipe]:
    """Populate `steps` on all seeded recipes with the upgraded detailed instructions."""
    for recipe in recipes:
        if recipe.id in DETAILED_STEPS:
            recipe.steps = list(DETAILED_STEPS[recipe.id])
        elif not recipe.steps and recipe.id in ALL_RECIPE_STEPS:
            recipe.steps = list(ALL_RECIPE_STEPS[recipe.id])
    return recipes


def generate_fallback_steps(recipe: Recipe) -> list[str]:
    """Generate clear step-by-step instructions for user-added custom recipes with blank steps."""
    carbs = [i.name for i in recipe.ingredients if i.role == "carb" and i.plate_separately]
    proteins = [i.name for i in recipe.ingredients if i.role == "protein"]
    vegs = [i.name for i in recipe.ingredients if i.role == "veg"]
    steps: list[str] = []
    if carbs:
        steps.append(
            f"Start cooking {', '.join(carbs[:2])} first using the full 4-portion dry total so it finishes right with the rest of the dish."
        )
    if vegs:
        steps.append(
            f"While the base cooks, wash and chop {', '.join(vegs[:4])} along with any aromatics or herbs so everything is ready by the stove."
        )
    if proteins:
        steps.append(
            f"Heat a pan over medium-high heat, season {', '.join(proteins[:2])}, and sear until golden and cooked through."
        )
    if vegs:
        steps.append(
            f"Cook {', '.join(vegs[:4])} with the aromatics and sauces over medium heat until tender-crisp and well combined."
        )
    steps.append(
        "Taste and adjust salt, pepper, or acidity. Plate Cristina's and Phil's portions using the cooked split weights above, and pack half straight into tomorrow's work lunch boxes."
    )
    return steps
