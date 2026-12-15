"""Atomic JSON file persistence for recipes, weekly plan, history, grocery checkoffs & settings."""

from __future__ import annotations

import copy
import json
import os
from pathlib import Path
from typing import Any

from app.models import DEFAULT_SETTINGS, Recipe
from app.recipes_seed import build_seed_recipes

# Increment whenever built-in seed catalog gets major updates
SEED_VERSION = 5


class StateStore:
    """Manages local JSON persistence in data/state.json."""

    def __init__(self, data_dir: Path | str):
        self.data_dir = Path(data_dir)
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.state_path = self.data_dir / "state.json"
        self._state = self._load_or_init()

    def _load_or_init(self) -> dict[str, Any]:
        seed_recipes = build_seed_recipes()
        if not self.state_path.exists():
            state = {
                "version": 1,
                "seed_version": SEED_VERSION,
                "settings": copy.deepcopy(DEFAULT_SETTINGS),
                "recipes": [r.to_dict() for r in seed_recipes],
                "current_week": None,  # list of {slot_index, recipe_id, locked}
                "history": [],  # list of {id, date, label, recipe_ids, recipe_names, notes}
                "grocery_checked": [],
                "grocery_extras": [],
                "grocery_need_this_week": [],
            }
            self._save_dict(state)
            return state

        with self.state_path.open("r", encoding="utf-8") as f:
            state = json.load(f)

        # Ensure any newly added default settings exist
        merged_settings = copy.deepcopy(DEFAULT_SETTINGS)
        for k, v in state.get("settings", {}).items():
            if isinstance(v, dict) and isinstance(merged_settings.get(k), dict):
                merged_settings[k].update(v)
            else:
                merged_settings[k] = v
        if str(merged_settings.get("user_name", "")).strip().lower() == "you":
            merged_settings["user_name"] = "Phil"
        state["settings"] = merged_settings

        # Sync seed recipes: add missing ones, and if seed_version upgraded, refresh
        # built-in seed definitions while preserving user ratings, favorites & notes.
        dirty = False
        needs_seed_refresh = int(state.get("seed_version", 1)) < SEED_VERSION
        seed_by_id = {r.id: r.to_dict() for r in seed_recipes}
        existing_list = state.get("recipes", [])
        existing_ids = {r["id"] for r in existing_list}

        if needs_seed_refresh:
            refreshed = []
            for r in existing_list:
                rid = r["id"]
                if rid in seed_by_id and r.get("source") != "custom":
                    fresh = copy.deepcopy(seed_by_id[rid])
                    fresh["favorite"] = bool(r.get("favorite", False))
                    fresh["rating"] = int(r.get("rating", 0))
                    if r.get("notes"):
                        fresh["notes"] = r["notes"]
                    # Preserve custom user-uploaded or external photo if set
                    old_img = str(r.get("image", "")).strip()
                    if old_img and not old_img.startswith("/images/dishes/"):
                        fresh["image"] = old_img
                    refreshed.append(fresh)
                else:
                    refreshed.append(r)
            state["recipes"] = refreshed
            state["seed_version"] = SEED_VERSION
            dirty = True

        for r in seed_recipes:
            if r.id not in existing_ids:
                state.setdefault("recipes", []).append(r.to_dict())
                dirty = True
            else:
                # Backfill empty steps on any existing seed recipe even within same version
                for cur in state["recipes"]:
                    if cur["id"] == r.id and not cur.get("steps") and r.steps:
                        cur["steps"] = list(r.steps)
                        dirty = True
                        break
        if dirty:
            self._save_dict(state)

        state.setdefault("history", [])
        state.setdefault("grocery_checked", [])
        state.setdefault("grocery_extras", [])
        state.setdefault("grocery_need_this_week", [])
        return state

    def _save_dict(self, data: dict[str, Any]) -> None:
        tmp = self.state_path.with_suffix(".json.tmp")
        with tmp.open("w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)
        os.replace(tmp, self.state_path)

    def save(self) -> None:
        self._save_dict(self._state)

    def get_settings(self) -> dict[str, Any]:
        return copy.deepcopy(self._state["settings"])

    def update_settings(self, patch: dict[str, Any]) -> dict[str, Any]:
        for k, v in patch.items():
            if isinstance(v, dict) and isinstance(self._state["settings"].get(k), dict):
                self._state["settings"][k].update(v)
            else:
                self._state["settings"][k] = v
        self.save()
        return self.get_settings()

    def reset_settings(self) -> dict[str, Any]:
        self._state["settings"] = copy.deepcopy(DEFAULT_SETTINGS)
        self.save()
        return self.get_settings()

    def get_recipes(self) -> list[Recipe]:
        return [Recipe.from_dict(r) for r in self._state["recipes"]]

    def get_recipe(self, recipe_id: str) -> Recipe | None:
        for r in self._state["recipes"]:
            if r["id"] == recipe_id:
                return Recipe.from_dict(r)
        return None

    def upsert_recipe(self, recipe: Recipe) -> Recipe:
        d = recipe.to_dict()
        for idx, existing in enumerate(self._state["recipes"]):
            if existing["id"] == recipe.id:
                self._state["recipes"][idx] = d
                self.save()
                return recipe
        self._state["recipes"].append(d)
        self.save()
        return recipe

    def delete_recipe(self, recipe_id: str) -> bool:
        before = len(self._state["recipes"])
        self._state["recipes"] = [r for r in self._state["recipes"] if r["id"] != recipe_id]
        if len(self._state["recipes"]) != before:
            self.save()
            return True
        return False

    def get_current_week_refs(self) -> list[dict[str, Any]] | None:
        return copy.deepcopy(self._state.get("current_week"))

    def set_current_week_refs(self, refs: list[dict[str, Any]]) -> None:
        self._state["current_week"] = refs
        self.save()

    def get_history(self) -> list[dict[str, Any]]:
        return copy.deepcopy(self._state.get("history", []))

    def add_history_entry(self, entry: dict[str, Any]) -> list[dict[str, Any]]:
        self._state["history"].insert(0, entry)
        self.save()
        return self.get_history()

    def delete_history_entry(self, entry_id: str) -> bool:
        before = len(self._state["history"])
        self._state["history"] = [h for h in self._state["history"] if h.get("id") != entry_id]
        if len(self._state["history"]) != before:
            self.save()
            return True
        return False

    def get_grocery_checked(self) -> list[str]:
        return list(self._state.get("grocery_checked", []))

    def set_grocery_checked(self, keys: list[str]) -> list[str]:
        self._state["grocery_checked"] = sorted(set(keys))
        self.save()
        return self.get_grocery_checked()

    def get_grocery_extras(self) -> list[dict[str, Any]]:
        return copy.deepcopy(self._state.get("grocery_extras", []))

    def set_grocery_extras(self, extras: list[dict[str, Any]]) -> list[dict[str, Any]]:
        self._state["grocery_extras"] = extras
        self.save()
        return self.get_grocery_extras()

    def get_grocery_need_this_week(self) -> list[str]:
        return list(self._state.get("grocery_need_this_week", []))

    def set_grocery_need_this_week(self, names: list[str]) -> list[str]:
        self._state["grocery_need_this_week"] = sorted(set(names))
        self.save()
        return self.get_grocery_need_this_week()
