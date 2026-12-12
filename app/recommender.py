"""Smart weekly 3-dish recommender with lock/swap, variety, history cooldown, and Steak-Night mode."""

from __future__ import annotations

import random
from typing import Any

from app.models import Recipe, DEFAULT_SETTINGS
from app.portion_engine import calculate_dual_portions


SLOT_LABELS = {
    "chicken": "Chicken Lunch",
    "vegetarian": "Veggie Lunch",
    "red_meat_fish": "Fish / Red Meat Lunch",
    "steak_night": "Steak Night (Split Protein)",
}


def _recent_recipe_ids(history: list[dict[str, Any]], cooldown_weeks: int) -> dict[str, int]:
    """Return map of recipe_id -> weeks_ago (1 = most recent week)."""
    recent: dict[str, int] = {}
    for idx, entry in enumerate(history[:max(0, cooldown_weeks)]):
        weeks_ago = idx + 1
        for rid in entry.get("recipe_ids", []):
            if rid not in recent:
                recent[rid] = weeks_ago
    return recent


def _should_trigger_steak_night(
    settings: dict[str, Any],
    history: list[dict[str, Any]],
    recipes_by_id: dict[str, Recipe],
) -> bool:
    if settings.get("all_veggie_week"):
        return False
    mode = settings.get("steak_night_mode", "auto")
    if mode == "force":
        return True
    if mode == "off":
        return False
    # Auto mode: trigger roughly every 3 weeks (if none of the last 2 weeks had a steak night)
    if len(history) == 0:
        return False
    recent_two = history[:2]
    for week in recent_two:
        for rid in week.get("recipe_ids", []):
            r = recipes_by_id.get(rid)
            if r and r.steak_night:
                return False
    # Trigger if at least 2 weeks have passed since last steak night
    return len(history) >= 2


def _not_disliked(recipe: Recipe, settings: dict[str, Any]) -> bool:
    exclude_max = int(settings.get("exclude_max_rating", 2))
    return not (exclude_max > 0 and 0 < recipe.rating <= exclude_max)


def _eligible_for_filters(recipe: Recipe, settings: dict[str, Any]) -> bool:
    if not _not_disliked(recipe, settings):
        return False
    max_prep = int(settings.get("max_lunch_prep_min", 45))
    if max_prep > 0 and recipe.prep_time_min > max_prep:
        return False
    if settings.get("packable_only") and recipe.packability == "fresh_best":
        return False
    return True


def _matches_slot(recipe: Recipe, slot_type: str) -> bool:
    if slot_type == "steak_night":
        return recipe.steak_night
    if slot_type == "red_meat_fish":
        return recipe.slot == "red_meat_fish" and not recipe.steak_night
    return recipe.slot == slot_type


def _score_candidate(
    recipe: Recipe,
    *,
    chosen_so_far: list[Recipe],
    recent_map: dict[str, int],
    settings: dict[str, Any],
    want_curated: bool | None,
    rng: random.Random,
    jitter: float = 1.6,
) -> tuple[float, list[str]]:
    """Score a candidate recipe and generate human-readable pick reasons."""
    score = 0.0
    reasons: list[str] = []

    # Health / fiber / protein weighting
    health_prio = settings.get("health_priority", "high")
    health_weight = 1.35 if health_prio == "high" else 0.75
    score += recipe.health_score * health_weight

    # Check actual Cristina fiber & protein from portion engine
    dual = calculate_dual_portions(recipe, settings)
    p_macros = dual["partner_macros"]
    if p_macros["fiber_g"] >= 10:
        score += 3.0 if health_prio == "high" else 1.5
        reasons.append(f"{p_macros['fiber_g']:.0f}g fiber")
    if p_macros["protein_g"] >= 33:
        score += 2.5 if health_prio == "high" else 1.2
        reasons.append(f"{p_macros['protein_g']:.0f}g protein")

    # Packability bonus
    if recipe.packability == "excellent":
        score += 2.2
        reasons.append("Great work lunch")
    elif recipe.packability == "good":
        score += 0.8
    else:
        score -= 1.8

    # Fast lunch bonus
    if recipe.prep_time_min <= 25:
        score += 1.5
        reasons.append(f"Fast {recipe.prep_time_min}m")
    elif recipe.prep_time_min <= 35:
        score += 0.6

    # Favorites & user star ratings
    if recipe.favorite:
        score += 2.0
        reasons.append("Favorite")
    if recipe.rating == 5:
        score += 4.5
        reasons.append("5★ Favorite")
    elif recipe.rating == 4:
        score += 2.5
        reasons.append("4★ Liked")
    elif recipe.rating in (1, 2):
        score -= 12.0

    # Source mix preference (user vs curated internet recipe)
    is_curated = recipe.source == "curated"
    if want_curated is True:
        score += 14.0 if is_curated else -6.0
    elif want_curated is False:
        score += 10.0 if not is_curated else -10.0
    if is_curated:
        reasons.append("New healthy pick")
    if recipe.steak_night:
        reasons.append("Steak Night split")

    # Strongly avoid non-split pure steak if user doesn't like steak
    if not recipe.steak_night and any(
        "steak" in i.name.lower() for i in recipe.ingredients
    ):
        score -= 5.0

    # Variety across the 3 weekly dishes (carbs + cuisine)
    chosen_carbs = {r.carbs for r in chosen_so_far if r.carbs and r.carbs != "None"}
    chosen_cats = {r.category for r in chosen_so_far}
    if recipe.carbs in chosen_carbs:
        score -= 6.5
    else:
        score += 2.0
    if recipe.category in chosen_cats:
        score -= 5.0
    else:
        score += 1.5

    # Repeat cooldown from history
    if recipe.id in recent_map:
        weeks_ago = recent_map[recipe.id]
        # Strong penalty for dishes cooked recently
        score -= 18.0 / weeks_ago

    # Controlled randomness so Regenerate produces genuinely fresh weeks
    if jitter > 0:
        score += rng.uniform(0.0, jitter)

    return score, reasons[:3]


def generate_weekly_plan(
    recipes: list[Recipe],
    settings: dict[str, Any] | None = None,
    history: list[dict[str, Any]] | None = None,
    locked_slots: dict[int, str] | None = None,
    exclude_ids: set[str] | None = None,
    seed: int | None = None,
) -> dict[str, Any]:
    """Generate a balanced 3-lunch weekly plan honoring all constraints & locked slots."""
    cfg = {**DEFAULT_SETTINGS, **(settings or {})}
    hist = history or []
    locked = locked_slots or {}
    excluded = set(exclude_ids or set())
    rng = random.Random(seed)

    recipes_by_id = {r.id: r for r in recipes}
    recent_map = _recent_recipe_ids(hist, int(cfg.get("repeat_cooldown_weeks", 4)))

    all_veggie = bool(cfg.get("all_veggie_week", False))
    steak_active = _should_trigger_steak_night(cfg, hist, recipes_by_id)

    if all_veggie:
        slot_types = ["vegetarian", "vegetarian", "vegetarian"]
    else:
        slot_types = ["chicken", "vegetarian", "steak_night" if steak_active else "red_meat_fish"]

    # Determine which unlocked slots should pull from curated internet recipes
    desired_new = max(0, min(3, int(cfg.get("new_recipes_per_week", 1))))
    # Count curated recipes already locked in
    locked_curated = 0
    for idx, rid in locked.items():
        r = recipes_by_id.get(rid)
        if r and r.source == "curated":
            locked_curated += 1

    # Note: steak_night recipes are curated, so account for that if slot 2 is steak_night and unlocked
    need_curated = max(0, desired_new - locked_curated)
    unlocked_indices = [i for i in range(3) if i not in locked]
    curated_slot_set: set[int] = set()
    if steak_active and 2 in unlocked_indices:
        curated_slot_set.add(2)
        need_curated = max(0, need_curated - 1)
    remaining_unlocked = [i for i in unlocked_indices if i not in curated_slot_set]
    if need_curated > 0 and remaining_unlocked:
        picked = rng.sample(remaining_unlocked, k=min(need_curated, len(remaining_unlocked)))
        curated_slot_set.update(picked)

    chosen: list[Recipe | None] = [None, None, None]
    slot_reasons: list[list[str]] = [[], [], []]

    # Place locked slots first
    for idx, rid in locked.items():
        if 0 <= idx < 3 and rid in recipes_by_id:
            chosen[idx] = recipes_by_id[rid]
            slot_reasons[idx] = ["Locked"]

    chosen_ids = {r.id for r in chosen if r is not None}

    for idx in range(3):
        if chosen[idx] is not None:
            continue
        stype = slot_types[idx]
        want_curated: bool | None = True if idx in curated_slot_set else False
        if stype == "steak_night":
            want_curated = True

        # Strict pass: matches slot + all filters + not already chosen + not excluded
        pool = [
            r for r in recipes
            if r.id not in chosen_ids
            and r.id not in excluded
            and _matches_slot(r, stype)
            and _eligible_for_filters(r, cfg)
        ]
        # Relaxation 1: ignore exclude_ids (used when user clicks regenerate repeatedly)
        if not pool:
            pool = [
                r for r in recipes
                if r.id not in chosen_ids
                and _matches_slot(r, stype)
                and _eligible_for_filters(r, cfg)
            ]
        # Relaxation 2: relax prep/packability but still respect disliked rating filter
        if not pool:
            pool = [r for r in recipes if r.id not in chosen_ids and _matches_slot(r, stype) and _not_disliked(r, cfg)]
        # Final fallback: any recipe not yet chosen
        if not pool:
            pool = [r for r in recipes if r.id not in chosen_ids and _not_disliked(r, cfg)]
        if not pool:
            pool = [r for r in recipes if r.id not in chosen_ids]

        already = [r for r in chosen if r is not None]
        scored = [
            (
                _score_candidate(
                    r,
                    chosen_so_far=already,
                    recent_map=recent_map,
                    settings=cfg,
                    want_curated=want_curated,
                    rng=rng,
                    jitter=2.8,
                ),
                r,
            )
            for r in pool
        ]
        scored.sort(key=lambda item: item[0][0], reverse=True)
        best_reasons, best_recipe = scored[0][0][1], scored[0][1]
        chosen[idx] = best_recipe
        slot_reasons[idx] = best_reasons
        chosen_ids.add(best_recipe.id)

    slots_payload = []
    for idx in range(3):
        r = chosen[idx]
        assert r is not None
        stype = slot_types[idx]
        dual = calculate_dual_portions(r, cfg)
        slots_payload.append({
            "slot_index": idx,
            "slot_type": stype,
            "slot_label": SLOT_LABELS.get(stype, "Lunch"),
            "locked": idx in locked,
            "reasons": slot_reasons[idx],
            "recipe": r.to_dict(),
            "portions": dual,
        })

    # Weekly summary stats
    avg_p_kcal = round(sum(s["portions"]["partner_macros"]["kcal"] for s in slots_payload) / 3)
    avg_p_prot = round(sum(s["portions"]["partner_macros"]["protein_g"] for s in slots_payload) / 3, 1)
    avg_p_fib = round(sum(s["portions"]["partner_macros"]["fiber_g"] for s in slots_payload) / 3, 1)
    avg_u_kcal = round(sum(s["portions"]["user_macros"]["kcal"] for s in slots_payload) / 3)
    avg_u_prot = round(sum(s["portions"]["user_macros"]["protein_g"] for s in slots_payload) / 3, 1)
    avg_u_fib = round(sum(s["portions"]["user_macros"]["fiber_g"] for s in slots_payload) / 3, 1)

    return {
        "slots": slots_payload,
        "steak_night_active": any(s["recipe"]["steak_night"] for s in slots_payload),
        "all_veggie_week": all_veggie,
        "summary": {
            "partner_avg": {"kcal": avg_p_kcal, "protein_g": avg_p_prot, "fiber_g": avg_p_fib},
            "user_avg": {"kcal": avg_u_kcal, "protein_g": avg_u_prot, "fiber_g": avg_u_fib},
            "total_lunches": 3 * int(cfg.get("days_per_dish", 2)) * 2,
            "unique_carbs": sorted({s["recipe"]["carbs"] for s in slots_payload if s["recipe"]["carbs"] != "None"}),
            "unique_cuisines": sorted({s["recipe"]["category"] for s in slots_payload}),
            "new_recipes_count": sum(1 for s in slots_payload if s["recipe"]["source"] == "curated"),
        },
    }


def get_swap_candidates(
    recipes: list[Recipe],
    slot_type: str,
    other_recipe_ids: list[str],
    current_recipe_id: str,
    settings: dict[str, Any] | None = None,
    history: list[dict[str, Any]] | None = None,
    limit: int = 12,
) -> list[dict[str, Any]]:
    """Return ranked swap alternatives for a specific weekly slot."""
    cfg = {**DEFAULT_SETTINGS, **(settings or {})}
    recent_map = _recent_recipe_ids(history or [], int(cfg.get("repeat_cooldown_weeks", 4)))
    by_id = {r.id: r for r in recipes}
    others = [by_id[rid] for rid in other_recipe_ids if rid in by_id]
    excluded = set(other_recipe_ids) | {current_recipe_id}

    # For red_meat_fish slot, allow both normal red_meat_fish AND steak_night if steak_night_mode != off
    def match(r: Recipe) -> bool:
        if slot_type == "steak_night":
            return r.steak_night or r.slot == "red_meat_fish"
        if slot_type == "red_meat_fish":
            if cfg.get("steak_night_mode") != "off":
                return r.slot == "red_meat_fish"
            return r.slot == "red_meat_fish" and not r.steak_night
        return r.slot == slot_type

    pool = [r for r in recipes if r.id not in excluded and match(r) and _eligible_for_filters(r, cfg)]
    if len(pool) < 4:
        pool = [r for r in recipes if r.id not in excluded and match(r) and _not_disliked(r, cfg)]
    if not pool:
        pool = [r for r in recipes if r.id not in excluded and match(r)]

    rng = random.Random(42)
    scored = [
        (
            _score_candidate(
                r,
                chosen_so_far=others,
                recent_map=recent_map,
                settings=cfg,
                want_curated=None,
                rng=rng,
                jitter=0.0,
            ),
            r,
        )
        for r in pool
    ]
    scored.sort(key=lambda item: item[0][0], reverse=True)

    results = []
    for (_, reasons), r in scored[:limit]:
        dual = calculate_dual_portions(r, cfg)
        results.append({
            "recipe": r.to_dict(),
            "reasons": reasons,
            "partner_macros": dual["partner_macros"],
            "user_macros": dual["user_macros"],
            "recently_cooked_weeks_ago": recent_map.get(r.id),
        })
    return results
