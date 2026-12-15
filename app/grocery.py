"""Combined weekly grocery list generator (4 portions x 3 dishes, aisle-grouped)."""

from __future__ import annotations

from collections import defaultdict
from typing import Any

from app.models import AISLE_ORDER, DEFAULT_PANTRY_STAPLES, Recipe
from app.portion_engine import calculate_dual_portions, _round_kitchen


# Normalize slight name variants so onions/rice/tomatoes merge cleanly across dishes
MERGE_ALIASES = {
    "baby potatoes": "potatoes",
    "sweet potatoes": "sweet potato",
    "bell pepper": "paprika",
    "prawns": "shrimps",
    "peas": "frozen peas",
    "rice": "basmati rice",
}

PANTRY_ALIASES = {
    **MERGE_ALIASES,
    "gochujang": "gochujang paste",
    "gojujang": "gochujang paste",
    "maple sirup": "maple syrup",
    "lemonjuice": "lemon juice",
}


def normalize_pantry_name(name: str) -> str:
    clean = " ".join(str(name or "").strip().lower().split())
    return PANTRY_ALIASES.get(clean, clean)


def build_grocery_list(
    recipes: list[Recipe],
    settings: dict[str, Any] | None = None,
    checked_keys: list[str] | None = None,
    extra_items: list[dict[str, Any]] | None = None,
    need_this_week: list[str] | None = None,
) -> dict[str, Any]:
    """Aggregate exact 4-portion dual-scaled ingredients across the weekly dishes."""
    checked = set(checked_keys or [])
    raw_staples = (
        settings.get("pantry_staples", DEFAULT_PANTRY_STAPLES)
        if isinstance(settings, dict)
        else DEFAULT_PANTRY_STAPLES
    )
    pantry_set = {normalize_pantry_name(s) for s in (raw_staples or []) if str(s).strip()}
    need_set = {normalize_pantry_name(s) for s in (need_this_week or []) if str(s).strip()}
    aggregated: dict[tuple[str, str], dict[str, Any]] = {}

    for recipe in recipes:
        dual = calculate_dual_portions(recipe, settings)
        for item in dual["ingredients"]:
            amt = float(item["cook_total"])
            if amt <= 0:
                continue
            raw_name = item["name"].strip().lower()
            canonical = MERGE_ALIASES.get(raw_name, raw_name)
            unit = item["unit"].strip().lower()
            key = (canonical, unit)

            if key not in aggregated:
                aggregated[key] = {
                    "key": f"{canonical}|{unit}",
                    "canonical": canonical,
                    "name": canonical.title(),
                    "amount": 0.0,
                    "unit": unit,
                    "aisle": item["aisle"],
                    "dishes": [],
                    "for_person_notes": set(),
                }
            entry = aggregated[key]
            entry["amount"] += amt
            if recipe.name not in entry["dishes"]:
                entry["dishes"].append(recipe.name)
            if item["for_person"] == "partner":
                entry["for_person_notes"].add(dual["partner_name"])
            elif item["for_person"] == "user":
                entry["for_person_notes"].add(dual["user_name"])

    by_aisle: dict[str, list[dict[str, Any]]] = defaultdict(list)
    pantry_items: list[dict[str, Any]] = []
    for entry in aggregated.values():
        rounded_amt = _round_kitchen(entry["amount"], entry["unit"])
        person_note = ""
        if len(entry["for_person_notes"]) == 1:
            person_note = f"({next(iter(entry['for_person_notes']))} only)"
        norm_pantry = normalize_pantry_name(entry["canonical"])
        is_staple = norm_pantry in pantry_set
        from_pantry = is_staple and norm_pantry in need_set
        payload = {
            "key": entry["key"],
            "canonical": norm_pantry,
            "name": entry["name"],
            "amount": rounded_amt,
            "unit": entry["unit"],
            "aisle": entry["aisle"],
            "dishes": entry["dishes"],
            "person_note": person_note,
            "checked": entry["key"] in checked,
            "extra": False,
            "is_pantry": is_staple,
            "from_pantry": from_pantry,
        }
        if is_staple and not from_pantry:
            pantry_items.append(payload)
        else:
            by_aisle[entry["aisle"]].append(payload)

    # Add user's custom extra grocery items
    for ex in extra_items or []:
        ex_key = ex.get("key") or f"extra|{ex.get('name', '').lower()}"
        by_aisle[ex.get("aisle", "Pantry & Grains")].append({
            "key": ex_key,
            "canonical": normalize_pantry_name(ex.get("name", "")),
            "name": ex.get("name", ""),
            "amount": ex.get("amount", 1),
            "unit": ex.get("unit", "pcs"),
            "aisle": ex.get("aisle", "Pantry & Grains"),
            "dishes": ["Extra"],
            "person_note": "",
            "checked": ex_key in checked,
            "extra": True,
            "is_pantry": False,
            "from_pantry": False,
        })

    ordered_aisles = []
    seen = set()
    for aisle in AISLE_ORDER:
        if aisle in by_aisle:
            items = sorted(by_aisle[aisle], key=lambda x: x["name"])
            ordered_aisles.append({"aisle": aisle, "items": items})
            seen.add(aisle)
    for aisle, items in by_aisle.items():
        if aisle not in seen:
            ordered_aisles.append({
                "aisle": aisle,
                "items": sorted(items, key=lambda x: x["name"]),
            })

    pantry_items.sort(key=lambda x: x["name"])
    total_items = sum(len(a["items"]) for a in ordered_aisles)
    checked_count = sum(1 for a in ordered_aisles for i in a["items"] if i["checked"])

    return {
        "aisles": ordered_aisles,
        "pantry_items": pantry_items,
        "pantry_count": len(pantry_items),
        "total_items": total_items,
        "checked_count": checked_count,
        "dishes": [r.name for r in recipes],
    }
