"""Dual-portion nutrition solver for cooking ONE meal with two calorie/macro goals.

Solves realistic kitchen quantities for Cristina (e.g. ~500 kcal weight-loss target with
high protein & fiber) and You (e.g. ~850 kcal higher-calorie target), plus exact 4-portion
(2 days x 2 people) cooking & grocery totals.
"""

from __future__ import annotations

from typing import Any
from app.models import Recipe, Ingredient, DEFAULT_SETTINGS

# Dry-to-cooked weight multipliers for grains, rice, pasta, and dried noodles.
# Grocery list & "Cook Total (4x)" stay in dry weight (what you buy & put in the pot),
# while Cristina's & Your per-lunch plating columns show cooked weight for easy scooping!
COOKED_YIELD_MULTIPLIER: dict[str, float] = {
    "basmati rice": 2.8,
    "brown basmati rice": 2.8,
    "rice": 2.8,
    "risotto rice": 2.9,
    "quinoa": 2.9,
    "wholewheat couscous": 2.5,
    "bulgur": 2.5,
    "farro": 2.5,
    "buckwheat": 2.5,
    "pearl barley": 2.8,
    "polenta": 3.5,
    "spaghetti": 2.3,
    "wholewheat pasta": 2.3,
    "red lentil pasta": 2.3,
    "chickpea pasta": 2.3,
    "fusilli": 2.3,
    "tagliatelle": 2.3,
    "risoni noodles": 2.3,
    "wholewheat orzo": 2.3,
    "noodles": 2.3,
    "lasagne noodles": 2.3,
    "jjajangmyeon noodles": 2.3,
    "soba noodles": 2.4,
    "vermicelli rice noodles": 2.6,
    "sweet potato noodles": 2.6,
}


def _round_kitchen(amount: float, unit: str) -> float:
    """Round ingredient amounts to practical home-cooking increments."""
    if amount <= 0:
        return 0.0
    if unit in ("pcs", "cloves", "cans"):
        if amount < 0.75:
            return 0.5
        return round(amount * 2) / 2.0
    if unit in ("tsp", "tbsp"):
        return max(0.5, round(amount * 2) / 2.0)
    # Grams / milliliters
    if amount >= 100:
        return float(round(amount / 5.0) * 5)
    if amount >= 25:
        return float(round(amount / 5.0) * 5)
    if amount >= 10:
        return float(round(amount))
    return round(amount, 1)


def _macros_for(ing: Ingredient, amount: float) -> dict[str, float]:
    return {
        "kcal": amount * ing.kcal_per_unit,
        "protein_g": amount * ing.protein_per_unit,
        "fiber_g": amount * ing.fiber_per_unit,
        "carbs_g": amount * ing.carbs_per_unit,
        "fat_g": amount * ing.fat_per_unit,
    }


def _classify_bucket(ing: Ingredient, person: str) -> str:
    """Group ingredients into levers for independent portion scaling."""
    if ing.for_person != "both":
        return "exclusive" if ing.for_person == person else "none"
    if not ing.plate_separately:
        return "pot"
    if ing.role == "carb":
        return "sep_carb"
    if ing.role == "fat_sauce":
        return "sep_fat"
    if ing.role == "protein":
        return "sep_protein"
    if ing.role == "veg":
        return "sep_veg"
    return "pot"


def _solve_multipliers(
    bucket_kcal: dict[str, float],
    target_kcal: float,
    is_partner: bool,
) -> dict[str, float]:
    """Compute realistic per-bucket multipliers to hit target_kcal.

    For Cristina (is_partner=True): protects protein & veggies, adjusts carbs & rich fats first,
    then shared pot ladle size if needed.
    For User (is_partner=False): boosts carbs & healthy fats first, then shared pot & protein.
    """
    if is_partner:
        # Start from moderate deficit-friendly baseline
        m = {
            "exclusive": 1.0,
            "pot": 0.90,
            "sep_protein": 0.95,
            "sep_carb": 0.65,
            "sep_fat": 0.65,
            "sep_veg": 1.10,
        }
        bounds = {
            "exclusive": (0.85, 1.15),
            "sep_carb": (0.38, 1.10),
            "sep_fat": (0.35, 1.05),
            "pot": (0.62, 1.15),
            "sep_protein": (0.85, 1.15),
            "sep_veg": (1.00, 1.30),
        }
        # Adjustment priority: carbs & fats first, then pot ladle, then protein last
        adjust_order = ["sep_carb", "sep_fat", "pot", "sep_protein", "exclusive"]
    else:
        m = {
            "exclusive": 1.10,
            "pot": 1.18,
            "sep_protein": 1.18,
            "sep_carb": 1.45,
            "sep_fat": 1.40,
            "sep_veg": 1.05,
        }
        bounds = {
            "exclusive": (0.95, 1.35),
            "sep_carb": (1.05, 1.90),
            "sep_fat": (1.05, 2.00),
            "pot": (0.95, 1.48),
            "sep_protein": (1.00, 1.45),
            "sep_veg": (0.95, 1.25),
        }
        adjust_order = ["sep_carb", "sep_fat", "pot", "sep_protein", "exclusive"]

    def current_kcal() -> float:
        return sum(bucket_kcal.get(b, 0.0) * m[b] for b in m)

    # Coordinate refinement (2 passes smoothly hits target within bounds)
    for _ in range(3):
        diff = target_kcal - current_kcal()
        if abs(diff) <= 12:
            break
        for b in adjust_order:
            bk = bucket_kcal.get(b, 0.0)
            if bk <= 5.0:
                continue
            lo, hi = bounds[b]
            desired = m[b] + diff / bk
            clamped = max(lo, min(hi, desired))
            applied = (clamped - m[b]) * bk
            m[b] = clamped
            diff -= applied
            if abs(diff) <= 10:
                break

    return m


def calculate_dual_portions(
    recipe: Recipe,
    settings: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Compute exact per-lunch quantities, macros, and 4-portion cooking totals."""
    cfg = {**DEFAULT_SETTINGS, **(settings or {})}
    partner_target = cfg["partner_target"]
    user_target = cfg["user_target"]
    days = int(recipe.days_per_dish or cfg.get("days_per_dish", 2))

    # Measure base calories in each bucket for partner & user
    p_buckets: dict[str, float] = {}
    u_buckets: dict[str, float] = {}
    for ing in recipe.ingredients:
        base_k = ing.amount * ing.kcal_per_unit
        pb = _classify_bucket(ing, "partner")
        if pb != "none":
            p_buckets[pb] = p_buckets.get(pb, 0.0) + base_k
        ub = _classify_bucket(ing, "user")
        if ub != "none":
            u_buckets[ub] = u_buckets.get(ub, 0.0) + base_k

    p_mult = _solve_multipliers(p_buckets, float(partner_target["kcal"]), is_partner=True)
    u_mult = _solve_multipliers(u_buckets, float(user_target["kcal"]), is_partner=False)

    p_totals = {"kcal": 0.0, "protein_g": 0.0, "fiber_g": 0.0, "carbs_g": 0.0, "fat_g": 0.0}
    u_totals = {"kcal": 0.0, "protein_g": 0.0, "fiber_g": 0.0, "carbs_g": 0.0, "fat_g": 0.0}
    line_items: list[dict[str, Any]] = []

    for ing in recipe.ingredients:
        pb = _classify_bucket(ing, "partner")
        ub = _classify_bucket(ing, "user")

        p_raw = 0.0 if pb == "none" else ing.amount * p_mult[pb]
        u_raw = 0.0 if ub == "none" else ing.amount * u_mult[ub]

        p_amt = _round_kitchen(p_raw, ing.unit) if p_raw > 0 else 0.0
        u_amt = _round_kitchen(u_raw, ing.unit) if u_raw > 0 else 0.0
        cook_total = _round_kitchen((p_amt + u_amt) * days, ing.unit)

        pm = _macros_for(ing, p_amt)
        um = _macros_for(ing, u_amt)
        for k in p_totals:
            p_totals[k] += pm[k]
            u_totals[k] += um[k]

        yield_mult = COOKED_YIELD_MULTIPLIER.get(ing.name.lower().strip())
        is_dry_grain = yield_mult is not None and ing.unit == "g"
        p_cooked = _round_kitchen(p_amt * yield_mult, "g") if (is_dry_grain and p_amt > 0) else None
        u_cooked = _round_kitchen(u_amt * yield_mult, "g") if (is_dry_grain and u_amt > 0) else None
        total_cooked = _round_kitchen(cook_total * yield_mult, "g") if (is_dry_grain and cook_total > 0) else None

        line_items.append({
            "name": ing.name,
            "unit": ing.unit,
            "role": ing.role,
            "aisle": ing.aisle,
            "for_person": ing.for_person,
            "plate_separately": ing.plate_separately,
            "partner_per_lunch": p_amt,
            "user_per_lunch": u_amt,
            "cook_total": cook_total,
            "is_dry_grain": is_dry_grain,
            "partner_cooked": p_cooked,
            "user_cooked": u_cooked,
            "cook_total_cooked": total_cooked,
            "partner_kcal": round(pm["kcal"]),
            "user_kcal": round(um["kcal"]),
        })

    # Compute serving-time split percentages for easy real-world plating!
    pot_denom = p_mult["pot"] + u_mult["pot"]
    pot_partner_pct = round(100 * p_mult["pot"] / pot_denom) if pot_denom > 0 else 45
    pot_user_pct = 100 - pot_partner_pct

    carb_denom = p_mult["sep_carb"] + u_mult["sep_carb"]
    has_sep_carb = p_buckets.get("sep_carb", 0) > 0 or u_buckets.get("sep_carb", 0) > 0
    carb_partner_pct = round(100 * p_mult["sep_carb"] / carb_denom) if (has_sep_carb and carb_denom > 0) else None
    carb_user_pct = (100 - carb_partner_pct) if carb_partner_pct is not None else None

    p_rounded = {k: round(v, 1) if k != "kcal" else round(v) for k, v in p_totals.items()}
    u_rounded = {k: round(v, 1) if k != "kcal" else round(v) for k, v in u_totals.items()}

    partner_kcal_delta = p_rounded["kcal"] - int(partner_target["kcal"])
    user_kcal_gap = int(user_target["kcal"]) - u_rounded["kcal"]

    # Build concise, actionable plating cues
    plating_guide: list[str] = []
    if recipe.steak_night:
        if recipe.partner_protein_note:
            plating_guide.append(recipe.partner_protein_note)
        if recipe.user_protein_note:
            plating_guide.append(recipe.user_protein_note)
    plating_guide.append(
        f"Shared pot/pan split: plate ~{pot_partner_pct}% for {cfg['partner_name']} "
        f"and ~{pot_user_pct}% for {cfg['user_name']} (cook {days * 2} portions total, "
        f"pack half directly into work lunch boxes)."
    )
    if carb_partner_pct is not None:
        dry_carb_item = next(
            (i for i in line_items if i["role"] == "carb" and i["plate_separately"] and i["is_dry_grain"]),
            None,
        )
        if dry_carb_item:
            plating_guide.append(
                f"{dry_carb_item['name'].capitalize()}: cook {int(dry_carb_item['cook_total'])} g dry "
                f"(~{int(dry_carb_item['cook_total_cooked'])} g cooked) -> plate "
                f"{int(dry_carb_item['partner_cooked'])} g cooked for {cfg['partner_name']} "
                f"and {int(dry_carb_item['user_cooked'])} g cooked for {cfg['user_name']}."
            )
        else:
            plating_guide.append(
                f"Carb pot split ({recipe.carbs}): scoop ~{carb_partner_pct}% for {cfg['partner_name']} "
                f"and ~{carb_user_pct}% for {cfg['user_name']}."
            )
    if user_kcal_gap >= 75 and recipe.user_booster:
        plating_guide.append(
            f"{cfg['user_name']}'s calorie top-up (~+{user_kcal_gap} kcal gap): {recipe.user_booster}"
        )

    # Goal status badge for Cristina
    if abs(partner_kcal_delta) <= 55:
        partner_status = "on_target"
    elif partner_kcal_delta < -55:
        partner_status = "under"
    else:
        partner_status = "slightly_over"

    return {
        "days_per_dish": days,
        "total_portions": days * 2,
        "partner_name": cfg["partner_name"],
        "user_name": cfg["user_name"],
        "partner_target": partner_target,
        "user_target": user_target,
        "partner_macros": p_rounded,
        "user_macros": u_rounded,
        "partner_kcal_delta": partner_kcal_delta,
        "partner_status": partner_status,
        "user_kcal_gap": max(0, user_kcal_gap),
        "pot_split": {"partner_pct": pot_partner_pct, "user_pct": pot_user_pct},
        "carb_split": (
            {"partner_pct": carb_partner_pct, "user_pct": carb_user_pct}
            if carb_partner_pct is not None
            else None
        ),
        "plating_guide": plating_guide,
        "ingredients": line_items,
    }
