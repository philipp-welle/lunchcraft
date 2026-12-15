"""Local HTTP server for the Cooking Recommender web app (zero external dependencies).

Run with:
    python server.py
Optional flags:
    --port 8765 --host 127.0.0.1 --open
Use --host 0.0.0.0 to open the app on your phone over your home Wi-Fi!
"""

from __future__ import annotations

import argparse
import base64
import datetime
import json
import mimetypes
import re
import threading
import time
import urllib.parse
import uuid
import webbrowser
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from app.grocery import build_grocery_list, normalize_pantry_name
from app.models import DEFAULT_PANTRY_STAPLES, Recipe
from app.nutrition_db import make_ingredient
from app.portion_engine import calculate_dual_portions
from app.recipe_steps import generate_fallback_steps
from app.recommender import SLOT_LABELS, generate_weekly_plan, get_swap_candidates
from app.storage import StateStore

ROOT_DIR = Path(__file__).resolve().parent
STATIC_DIR = ROOT_DIR / "static"
DATA_DIR = ROOT_DIR / "data"


class CookingAppService:
    """Thread-safe application service wrapping storage, planner, portions, and grocery."""

    def __init__(self, data_dir: Path | str = DATA_DIR):
        self.data_dir = Path(data_dir)
        self.uploads_dir = self.data_dir / "uploads"
        self.uploads_dir.mkdir(parents=True, exist_ok=True)
        self.store = StateStore(self.data_dir)
        self._lock = threading.RLock()

    def _with_image_version(self, recipe_dict: dict[str, Any]) -> dict[str, Any]:
        """Append file mtime cache-buster to local /images/dishes/ URLs so new Nano Banana photos show immediately."""
        img = str(recipe_dict.get("image", "") or "")
        if img.startswith("/images/dishes/") and "?" not in img:
            fpath = STATIC_DIR / img.lstrip("/")
            if fpath.is_file():
                recipe_dict["image"] = f"{img}?v={int(fpath.stat().st_mtime)}"
        return recipe_dict

    def _hydrate_current_week(self) -> dict[str, Any]:
        recipes = self.store.get_recipes()
        by_id = {r.id: r for r in recipes}
        settings = self.store.get_settings()
        refs = self.store.get_current_week_refs()

        if not refs or len(refs) != 3 or any(ref["recipe_id"] not in by_id for ref in refs):
            plan = generate_weekly_plan(
                recipes=recipes,
                settings=settings,
                history=self.store.get_history(),
            )
            self._save_week_refs(plan)
            for s in plan["slots"]:
                self._with_image_version(s["recipe"])
            return plan

        slots_payload = []
        for idx, ref in enumerate(refs):
            r = by_id[ref["recipe_id"]]
            stype = ref.get("slot_type") or ("steak_night" if r.steak_night else r.slot)
            dual = calculate_dual_portions(r, settings)
            slots_payload.append({
                "slot_index": idx,
                "slot_type": stype,
                "slot_label": SLOT_LABELS.get(stype, "Lunch"),
                "locked": bool(ref.get("locked", False)),
                "reasons": list(ref.get("reasons", [])),
                "recipe": self._with_image_version(r.to_dict()),
                "portions": dual,
            })

        avg_p_kcal = round(sum(s["portions"]["partner_macros"]["kcal"] for s in slots_payload) / 3)
        avg_p_prot = round(sum(s["portions"]["partner_macros"]["protein_g"] for s in slots_payload) / 3, 1)
        avg_p_fib = round(sum(s["portions"]["partner_macros"]["fiber_g"] for s in slots_payload) / 3, 1)
        avg_u_kcal = round(sum(s["portions"]["user_macros"]["kcal"] for s in slots_payload) / 3)
        avg_u_prot = round(sum(s["portions"]["user_macros"]["protein_g"] for s in slots_payload) / 3, 1)
        avg_u_fib = round(sum(s["portions"]["user_macros"]["fiber_g"] for s in slots_payload) / 3, 1)

        return {
            "slots": slots_payload,
            "steak_night_active": any(s["recipe"]["steak_night"] for s in slots_payload),
            "all_veggie_week": bool(settings.get("all_veggie_week", False)),
            "summary": {
                "partner_avg": {"kcal": avg_p_kcal, "protein_g": avg_p_prot, "fiber_g": avg_p_fib},
                "user_avg": {"kcal": avg_u_kcal, "protein_g": avg_u_prot, "fiber_g": avg_u_fib},
                "total_lunches": 3 * int(settings.get("days_per_dish", 2)) * 2,
                "unique_carbs": sorted({s["recipe"]["carbs"] for s in slots_payload if s["recipe"]["carbs"] != "None"}),
                "unique_cuisines": sorted({s["recipe"]["category"] for s in slots_payload}),
                "new_recipes_count": sum(1 for s in slots_payload if s["recipe"]["source"] == "curated"),
            },
        }

    def _save_week_refs(self, plan: dict[str, Any]) -> None:
        refs = [
            {
                "slot_index": s["slot_index"],
                "slot_type": s["slot_type"],
                "recipe_id": s["recipe"]["id"],
                "locked": bool(s.get("locked", False)),
                "reasons": list(s.get("reasons", [])),
            }
            for s in plan["slots"]
        ]
        self.store.set_current_week_refs(refs)

    def _build_current_grocery(self, week: dict[str, Any]) -> dict[str, Any]:
        recipes = [Recipe.from_dict(s["recipe"]) for s in week["slots"]]
        return build_grocery_list(
            recipes=recipes,
            settings=self.store.get_settings(),
            checked_keys=self.store.get_grocery_checked(),
            extra_items=self.store.get_grocery_extras(),
            need_this_week=self.store.get_grocery_need_this_week(),
        )

    def bootstrap(self) -> dict[str, Any]:
        with self._lock:
            week = self._hydrate_current_week()
            grocery = self._build_current_grocery(week)
            return {
                "settings": self.store.get_settings(),
                "week": week,
                "grocery": grocery,
                "recipes": self.list_recipes(),
                "history": self.store.get_history(),
            }

    def list_recipes(self) -> list[dict[str, Any]]:
        with self._lock:
            settings = self.store.get_settings()
            history = self.store.get_history()
            last_cooked: dict[str, str] = {}
            for entry in history:
                for rid in entry.get("recipe_ids", []):
                    if rid not in last_cooked:
                        last_cooked[rid] = entry.get("date", "")
            out = []
            for r in self.store.get_recipes():
                dual = calculate_dual_portions(r, settings)
                d = self._with_image_version(r.to_dict())
                d["partner_macros"] = dual["partner_macros"]
                d["user_macros"] = dual["user_macros"]
                d["last_cooked"] = last_cooked.get(r.id)
                out.append(d)
            return out

    def get_recipe_detail(self, recipe_id: str) -> dict[str, Any] | None:
        with self._lock:
            r = self.store.get_recipe(recipe_id)
            if not r:
                return None
            if not r.steps:
                r.steps = generate_fallback_steps(r)
            settings = self.store.get_settings()
            return {
                "recipe": self._with_image_version(r.to_dict()),
                "portions": calculate_dual_portions(r, settings),
            }

    def regenerate_week(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            # Persist any quick toggle overrides sent along with regenerate
            toggle_keys = {
                "all_veggie_week",
                "steak_night_mode",
                "packable_only",
                "max_lunch_prep_min",
                "new_recipes_per_week",
                "health_priority",
                "exclude_max_rating",
            }
            patch = {k: payload[k] for k in toggle_keys if k in payload}
            if patch:
                self.store.update_settings(patch)

            settings = self.store.get_settings()
            refs = self.store.get_current_week_refs() or []
            locked_slots: dict[int, str] = {}
            exclude_ids: set[str] = set()
            for ref in refs:
                if ref.get("locked"):
                    locked_slots[int(ref["slot_index"])] = ref["recipe_id"]
                else:
                    # Prefer fresh picks when clicking regenerate
                    exclude_ids.add(ref["recipe_id"])

            plan = generate_weekly_plan(
                recipes=self.store.get_recipes(),
                settings=settings,
                history=self.store.get_history(),
                locked_slots=locked_slots,
                exclude_ids=exclude_ids if payload.get("avoid_current", True) else set(),
            )
            self._save_week_refs(plan)
            for s in plan["slots"]:
                self._with_image_version(s["recipe"])
            self.store.set_grocery_checked([])
            self.store.set_grocery_need_this_week([])
            grocery = self._build_current_grocery(plan)
            return {"week": plan, "grocery": grocery, "settings": settings}

    def toggle_lock(self, slot_index: int, locked: bool) -> dict[str, Any]:
        with self._lock:
            week = self._hydrate_current_week()
            refs = self.store.get_current_week_refs() or []
            for ref in refs:
                if int(ref["slot_index"]) == int(slot_index):
                    ref["locked"] = bool(locked)
            self.store.set_current_week_refs(refs)
            return {"week": self._hydrate_current_week()}

    def swap_options(self, slot_index: int) -> dict[str, Any]:
        with self._lock:
            week = self._hydrate_current_week()
            slot = week["slots"][int(slot_index)]
            others = [s["recipe"]["id"] for s in week["slots"] if s["slot_index"] != int(slot_index)]
            cands = get_swap_candidates(
                recipes=self.store.get_recipes(),
                slot_type=slot["slot_type"],
                other_recipe_ids=others,
                current_recipe_id=slot["recipe"]["id"],
                settings=self.store.get_settings(),
                history=self.store.get_history(),
                limit=15,
            )
            for c in cands:
                self._with_image_version(c["recipe"])
            return {"slot_index": int(slot_index), "slot_type": slot["slot_type"], "candidates": cands}

    def set_slot(self, slot_index: int, recipe_id: str) -> dict[str, Any]:
        with self._lock:
            recipe = self.store.get_recipe(recipe_id)
            if not recipe:
                raise ValueError(f"Unknown recipe: {recipe_id}")
            self._hydrate_current_week()
            refs = self.store.get_current_week_refs() or []
            idx = int(slot_index)
            if not (0 <= idx < len(refs)):
                raise ValueError("Invalid slot_index")
            refs[idx]["recipe_id"] = recipe.id
            refs[idx]["slot_type"] = "steak_night" if recipe.steak_night else refs[idx].get("slot_type", recipe.slot)
            refs[idx]["reasons"] = ["Custom pick"]
            self.store.set_current_week_refs(refs)
            week = self._hydrate_current_week()
            grocery = self._build_current_grocery(week)
            return {"week": week, "grocery": grocery}

    def commit_week(self, notes: str = "", label: str = "") -> dict[str, Any]:
        with self._lock:
            week = self._hydrate_current_week()
            today = datetime.date.today()
            iso_year, iso_week, _ = today.isocalendar()
            entry = {
                "id": f"hist-{uuid.uuid4().hex[:8]}",
                "date": today.isoformat(),
                "label": label.strip() or f"Week {iso_week}, {iso_year}",
                "recipe_ids": [s["recipe"]["id"] for s in week["slots"]],
                "recipe_names": [s["recipe"]["name"] for s in week["slots"]],
                "steak_night": week["steak_night_active"],
                "all_veggie": week["all_veggie_week"],
                "notes": notes.strip(),
            }
            history = self.store.add_history_entry(entry)
            return {"history": history, "entry": entry, "recipes": self.list_recipes()}

    def load_history_week(self, entry_id: str) -> dict[str, Any]:
        with self._lock:
            history = self.store.get_history()
            target = next((h for h in history if h.get("id") == entry_id), None)
            if not target:
                raise ValueError("History entry not found")
            by_id = {r.id: r for r in self.store.get_recipes()}
            refs = []
            for idx, rid in enumerate(target.get("recipe_ids", [])[:3]):
                if rid not in by_id:
                    raise ValueError(f"Recipe {rid} no longer exists")
                r = by_id[rid]
                refs.append({
                    "slot_index": idx,
                    "slot_type": "steak_night" if r.steak_night else r.slot,
                    "recipe_id": r.id,
                    "locked": False,
                    "reasons": [f"From {target.get('label', 'history')}"],
                })
            if len(refs) == 3:
                self.store.set_current_week_refs(refs)
            week = self._hydrate_current_week()
            grocery = self._build_current_grocery(week)
            return {"week": week, "grocery": grocery}

    def delete_history(self, entry_id: str) -> dict[str, Any]:
        with self._lock:
            self.store.delete_history_entry(entry_id)
            return {"history": self.store.get_history(), "recipes": self.list_recipes()}

    def upsert_recipe(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            name = str(payload.get("name", "")).strip()
            if not name:
                raise ValueError("Recipe name is required")
            rid = str(payload.get("id", "")).strip()
            if not rid:
                slug = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")[:32]
                rid = f"custom-{slug}-{uuid.uuid4().hex[:4]}"

            # Parse ingredients (accepts structured list OR comma/newline text!)
            raw_ings = payload.get("ingredients", [])
            parsed_ings = []
            if isinstance(raw_ings, str):
                for chunk in re.split(r"[\n,]+", raw_ings):
                    chunk = chunk.strip()
                    if not chunk:
                        continue
                    for_person = "both"
                    tag_m = re.search(r"\s*\[(partner|user)\]\s*$", chunk, re.I)
                    if tag_m:
                        for_person = tag_m.group(1).lower()
                        chunk = chunk[: tag_m.start()].strip()
                    # Match optional "150g chicken thighs" or "chicken thighs: 150g"
                    m1 = re.match(r"^(\d+(?:\.\d+)?)\s*(g|ml|pcs|tbsp|tsp|cloves|cans)?\s+(.+)$", chunk, re.I)
                    m2 = re.match(r"^(.+?)\s*[:\-]\s*(\d+(?:\.\d+)?)\s*(g|ml|pcs|tbsp|tsp|cloves|cans)?$", chunk, re.I)
                    if m1:
                        amt, unit, iname = float(m1.group(1)), (m1.group(2) or "g").lower(), m1.group(3).strip()
                        parsed_ings.append(make_ingredient(iname, amt, unit, for_person=for_person))
                    elif m2:
                        iname, amt, unit = m2.group(1).strip(), float(m2.group(2)), (m2.group(3) or "g").lower()
                        parsed_ings.append(make_ingredient(iname, amt, unit, for_person=for_person))
                    else:
                        parsed_ings.append(make_ingredient(chunk, 80, for_person=for_person))
            elif isinstance(raw_ings, list):
                for item in raw_ings:
                    if not isinstance(item, dict) or not str(item.get("name", "")).strip():
                        continue
                    iname = str(item["name"]).strip()
                    amt = float(item.get("amount", 80) or 80)
                    unit = str(item.get("unit", "")).strip() or None
                    role = str(item.get("role", "")).strip() or None
                    for_person = str(item.get("for_person", "both")).strip() or "both"
                    plate_sep = item.get("plate_separately")
                    parsed_ings.append(
                        make_ingredient(
                            iname,
                            amt,
                            unit,
                            role=role,
                            for_person=for_person,
                            plate_separately=plate_sep if isinstance(plate_sep, bool) else None,
                        )
                    )

            existing = self.store.get_recipe(rid)
            recipe = Recipe(
                id=rid,
                name=name,
                main=str(payload.get("main", existing.main if existing else "vegetarian")).lower().strip(),
                carbs=str(payload.get("carbs", existing.carbs if existing else "Rice")).strip() or "None",
                category=str(payload.get("category", existing.category if existing else "European")).strip(),
                source=str(payload.get("source", existing.source if existing else "custom")).strip(),
                prep_time_min=int(payload.get("prep_time_min", existing.prep_time_min if existing else 30)),
                packability=str(payload.get("packability", existing.packability if existing else "good")).strip(),
                packability_tip=str(
                    payload.get("packability_tip", existing.packability_tip if existing else "Pack in an airtight container; reheat 2 min.")
                ).strip(),
                ingredients=parsed_ings if parsed_ings else (existing.ingredients if existing else [make_ingredient("mixed vegetables", 150)]),
                url=str(payload.get("url", existing.url if existing else "")).strip(),
                equipment=list(payload.get("equipment", existing.equipment if existing else ["stainless pan", "pot"])),
                health_score=max(1, min(10, int(payload.get("health_score", existing.health_score if existing else 8)))),
                healthy_tweaks=[t.strip() for t in payload.get("healthy_tweaks", existing.healthy_tweaks if existing else []) if str(t).strip()],
                user_booster=str(payload.get("user_booster", existing.user_booster if existing else "")).strip(),
                steak_night=bool(payload.get("steak_night", existing.steak_night if existing else False)),
                partner_protein_note=str(payload.get("partner_protein_note", existing.partner_protein_note if existing else "")).strip(),
                user_protein_note=str(payload.get("user_protein_note", existing.user_protein_note if existing else "")).strip(),
                notes=str(payload.get("notes", existing.notes if existing else "")).strip(),
                favorite=bool(payload.get("favorite", existing.favorite if existing else False)),
                rating=int(payload.get("rating", existing.rating if existing else 0)),
                steps=[s.strip() for s in payload.get("steps", existing.steps if existing else []) if str(s).strip()],
                image=str(payload.get("image", existing.image if existing else "")).strip(),
            )
            self.store.upsert_recipe(recipe)
            week = self._hydrate_current_week()
            grocery = self._build_current_grocery(week)
            return {
                "recipe": recipe.to_dict(),
                "recipes": self.list_recipes(),
                "week": week,
                "grocery": grocery,
            }

    def update_recipe_meta(self, recipe_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            r = self.store.get_recipe(recipe_id)
            if not r:
                raise ValueError("Recipe not found")
            if "favorite" in payload:
                r.favorite = bool(payload["favorite"])
            if "rating" in payload:
                r.rating = max(0, min(5, int(payload["rating"])))
            self.store.upsert_recipe(r)
            return {
                "recipe": r.to_dict(),
                "recipes": self.list_recipes(),
                "week": self._hydrate_current_week(),
            }

    def update_recipe_photo(self, recipe_id: str, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            r = self.store.get_recipe(recipe_id)
            if not r:
                raise ValueError("Recipe not found")
            if payload.get("reset"):
                r.image = f"/images/dishes/{r.id}.jpg" if r.source != "custom" else ""
            elif payload.get("data_url"):
                data_url = str(payload["data_url"]).strip()
                m = re.match(r"^data:image/(jpeg|jpg|png|webp);base64,(.+)$", data_url, re.I | re.S)
                if not m:
                    raise ValueError("Unsupported image format (use JPG, PNG, or WebP)")
                ext = "jpg" if m.group(1).lower() in ("jpeg", "jpg") else m.group(1).lower()
                raw = base64.b64decode(m.group(2))
                if len(raw) > 8 * 1024 * 1024:
                    raise ValueError("Image too large (max 8 MB)")
                safe_id = re.sub(r"[^a-zA-Z0-9_-]", "_", r.id)
                filename = f"{safe_id}.{ext}"
                (self.uploads_dir / filename).write_bytes(raw)
                r.image = f"/uploads/{filename}?v={int(time.time())}"
            elif "image_url" in payload:
                r.image = str(payload["image_url"]).strip()
            else:
                raise ValueError("Provide data_url, image_url, or reset")
            self.store.upsert_recipe(r)
            return {
                "recipe": r.to_dict(),
                "recipes": self.list_recipes(),
                "week": self._hydrate_current_week(),
            }

    def delete_recipe(self, recipe_id: str) -> dict[str, Any]:
        with self._lock:
            self.store.delete_recipe(recipe_id)
            week = self._hydrate_current_week()
            grocery = self._build_current_grocery(week)
            return {"recipes": self.list_recipes(), "week": week, "grocery": grocery}

    def update_grocery_check(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            if payload.get("reset"):
                self.store.set_grocery_checked([])
            else:
                checked = set(self.store.get_grocery_checked())
                key = str(payload.get("key", ""))
                if payload.get("checked"):
                    checked.add(key)
                else:
                    checked.discard(key)
                self.store.set_grocery_checked(list(checked))
            week = self._hydrate_current_week()
            return {"grocery": self._build_current_grocery(week)}

    def update_grocery_extra(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            extras = self.store.get_grocery_extras()
            action = payload.get("action", "add")
            if action == "remove":
                key = str(payload.get("key", ""))
                extras = [e for e in extras if e.get("key") != key]
            elif action == "clear":
                extras = []
            else:
                name = str(payload.get("name", "")).strip()
                if name:
                    extras.append({
                        "key": f"extra|{uuid.uuid4().hex[:6]}",
                        "name": name,
                        "amount": float(payload.get("amount", 1) or 1),
                        "unit": str(payload.get("unit", "pcs") or "pcs").strip(),
                        "aisle": str(payload.get("aisle", "Pantry & Grains")).strip(),
                    })
            self.store.set_grocery_extras(extras)
            week = self._hydrate_current_week()
            return {"grocery": self._build_current_grocery(week)}

    def update_grocery_pantry(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            action = str(payload.get("action", "")).strip()
            settings = self.store.get_settings()
            staples = [normalize_pantry_name(s) for s in settings.get("pantry_staples", DEFAULT_PANTRY_STAPLES)]
            staple_set = {s for s in staples if s}
            need_set = {normalize_pantry_name(s) for s in self.store.get_grocery_need_this_week() if s}
            norm = normalize_pantry_name(payload.get("name", ""))

            if action == "add_staple" and norm:
                staple_set.add(norm)
                need_set.discard(norm)
            elif action == "remove_staple" and norm:
                staple_set.discard(norm)
                need_set.discard(norm)
            elif action == "need_this_week" and norm:
                if payload.get("needed", True):
                    need_set.add(norm)
                else:
                    need_set.discard(norm)
            elif action == "reset_defaults":
                staple_set = set(DEFAULT_PANTRY_STAPLES)
                need_set.clear()

            settings = self.store.update_settings({"pantry_staples": sorted(staple_set)})
            self.store.set_grocery_need_this_week(sorted(need_set))
            week = self._hydrate_current_week()
            return {"settings": settings, "grocery": self._build_current_grocery(week)}

    def update_settings(self, payload: dict[str, Any]) -> dict[str, Any]:
        with self._lock:
            settings = self.store.update_settings(payload)
            week = self._hydrate_current_week()
            grocery = self._build_current_grocery(week)
            return {
                "settings": settings,
                "week": week,
                "grocery": grocery,
                "recipes": self.list_recipes(),
            }

    def reset_settings(self) -> dict[str, Any]:
        with self._lock:
            settings = self.store.reset_settings()
            week = self._hydrate_current_week()
            grocery = self._build_current_grocery(week)
            return {
                "settings": settings,
                "week": week,
                "grocery": grocery,
                "recipes": self.list_recipes(),
            }


def make_handler(service: CookingAppService) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            # Concise server logs
            pass

        def _send_json(self, data: Any, status: int = 200) -> None:
            body = json.dumps(data, ensure_ascii=False).encode("utf-8")
            self.send_response(status)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _read_json(self) -> dict[str, Any]:
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length <= 0:
                return {}
            raw = self.rfile.read(length).decode("utf-8")
            return json.loads(raw) if raw.strip() else {}

        def _serve_file(self, target: Path, root: Path, fallback_index: bool = False) -> None:
            resolved = target.resolve()
            if not str(resolved).startswith(str(root.resolve())) or not resolved.is_file():
                if fallback_index:
                    resolved = STATIC_DIR / "index.html"
                else:
                    return self._send_json({"error": "File not found"}, 404)
            content = resolved.read_bytes()
            mime, _ = mimetypes.guess_type(str(resolved))
            is_text = (mime or "").startswith("text/") or mime == "application/javascript"
            self.send_response(HTTPStatus.OK)
            self.send_header(
                "Content-Type",
                f"{mime}; charset=utf-8" if is_text else (mime or "application/octet-stream"),
            )
            self.send_header("Content-Length", str(len(content)))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            self.wfile.write(content)

        def _serve_static(self, rel_path: str) -> None:
            rel = rel_path.lstrip("/") or "index.html"
            if rel.startswith("uploads/"):
                return self._serve_file(service.uploads_dir / rel[len("uploads/"):], service.uploads_dir, fallback_index=False)
            return self._serve_file(STATIC_DIR / rel, STATIC_DIR, fallback_index=not rel.startswith("images/"))

        def do_GET(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            try:
                if path == "/api/bootstrap":
                    return self._send_json(service.bootstrap())
                if path == "/api/recipes":
                    return self._send_json({"recipes": service.list_recipes()})
                if path.startswith("/api/recipes/"):
                    rid = urllib.parse.unquote(path[len("/api/recipes/"):])
                    detail = service.get_recipe_detail(rid)
                    if not detail:
                        return self._send_json({"error": "Not found"}, 404)
                    return self._send_json(detail)
                if path == "/api/health":
                    return self._send_json({"ok": True})
                return self._serve_static(path)
            except Exception as exc:
                return self._send_json({"error": str(exc)}, 500)

        def do_POST(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            try:
                body = self._read_json()
                if path == "/api/week/generate":
                    return self._send_json(service.regenerate_week(body))
                if path == "/api/week/lock":
                    return self._send_json(service.toggle_lock(body["slot_index"], body["locked"]))
                if path == "/api/week/swap-options":
                    return self._send_json(service.swap_options(body["slot_index"]))
                if path == "/api/week/set-slot":
                    return self._send_json(service.set_slot(body["slot_index"], body["recipe_id"]))
                if path == "/api/week/commit":
                    return self._send_json(service.commit_week(body.get("notes", ""), body.get("label", "")))
                if path == "/api/recipes":
                    return self._send_json(service.upsert_recipe(body))
                if path.startswith("/api/recipes/") and path.endswith("/meta"):
                    rid = urllib.parse.unquote(path[len("/api/recipes/"):-len("/meta")])
                    return self._send_json(service.update_recipe_meta(rid, body))
                if path.startswith("/api/recipes/") and path.endswith("/photo"):
                    rid = urllib.parse.unquote(path[len("/api/recipes/"):-len("/photo")])
                    return self._send_json(service.update_recipe_photo(rid, body))
                if path == "/api/grocery/check":
                    return self._send_json(service.update_grocery_check(body))
                if path == "/api/grocery/extra":
                    return self._send_json(service.update_grocery_extra(body))
                if path == "/api/grocery/pantry":
                    return self._send_json(service.update_grocery_pantry(body))
                if path == "/api/settings":
                    return self._send_json(service.update_settings(body))
                if path == "/api/settings/reset":
                    return self._send_json(service.reset_settings())
                if path.startswith("/api/history/") and path.endswith("/load"):
                    hid = urllib.parse.unquote(path[len("/api/history/"):-len("/load")])
                    return self._send_json(service.load_history_week(hid))
                return self._send_json({"error": "Unknown endpoint"}, 404)
            except ValueError as exc:
                return self._send_json({"error": str(exc)}, 400)
            except Exception as exc:
                return self._send_json({"error": str(exc)}, 500)

        def do_DELETE(self) -> None:
            parsed = urllib.parse.urlparse(self.path)
            path = parsed.path
            try:
                if path.startswith("/api/recipes/"):
                    rid = urllib.parse.unquote(path[len("/api/recipes/"):])
                    return self._send_json(service.delete_recipe(rid))
                if path.startswith("/api/history/"):
                    hid = urllib.parse.unquote(path[len("/api/history/"):])
                    return self._send_json(service.delete_history(hid))
                return self._send_json({"error": "Unknown endpoint"}, 404)
            except Exception as exc:
                return self._send_json({"error": str(exc)}, 500)

    return Handler


def create_server(host: str = "127.0.0.1", port: int = 8765, data_dir: Path | str = DATA_DIR) -> ThreadingHTTPServer:
    service = CookingAppService(data_dir=data_dir)
    return ThreadingHTTPServer((host, port), make_handler(service))


def main() -> None:
    parser = argparse.ArgumentParser(description="LunchCraft — Weekly Dual-Portion Cooking Recommender")
    parser.add_argument("--host", default="127.0.0.1", help="Host to bind (use 0.0.0.0 for LAN/phone access)")
    parser.add_argument("--port", type=int, default=8765, help="Port to listen on (default: 8765)")
    parser.add_argument("--open", action="store_true", help="Open the app in your default browser")
    args = parser.parse_args()

    httpd = create_server(host=args.host, port=args.port)
    url = f"http://{'127.0.0.1' if args.host == '0.0.0.0' else args.host}:{args.port}"
    print(f"LunchCraft running at {url}")
    if args.host == "0.0.0.0":
        print("LAN access enabled — open http://<your-PC-local-IP>:" + str(args.port) + " from your phone.")
    print("Press Ctrl+C to stop.")
    if args.open:
        threading.Timer(0.6, lambda: webbrowser.open(url)).start()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down...")
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
