"""Comprehensive test suite for LunchCraft backend, dual-portion math, recommender, grocery & HTTP API."""

from __future__ import annotations

import json
import tempfile
import threading
import unittest
import urllib.request
from pathlib import Path

from app.grocery import build_grocery_list
from app.models import DEFAULT_SETTINGS
from app.portion_engine import calculate_dual_portions
from app.recipes_seed import build_seed_recipes
from app.recommender import generate_weekly_plan, get_swap_candidates
from server import create_server


class TestRecipesAndPortions(unittest.TestCase):
    def setUp(self) -> None:
        self.recipes = build_seed_recipes()

    def test_seed_counts_and_uniqueness(self) -> None:
        ids = [r.id for r in self.recipes]
        names = [r.name.lower() for r in self.recipes]
        self.assertEqual(len(ids), 200, f"Expected exactly 200 recipes, got {len(ids)}")
        self.assertEqual(len(ids), len(set(ids)), "Duplicate recipe IDs found")
        self.assertEqual(len(names), len(set(names)), "Duplicate recipe names found")
        user_recipes = [r for r in self.recipes if r.source == "user"]
        curated_recipes = [r for r in self.recipes if r.source == "curated"]
        steak_recipes = [r for r in self.recipes if r.steak_night]
        self.assertEqual(len(user_recipes), 69, "All 69 user recipes must be present")
        self.assertEqual(len(curated_recipes), 131, "Expected 131 curated recipes (121 regular + 10 steak-split)")
        self.assertEqual(len(steak_recipes), 10, "Expected 10 Steak-Night split recipes")

    def test_all_200_recipes_have_cooking_steps(self) -> None:
        missing = [r.id for r in self.recipes if len(r.steps) < 3]
        self.assertEqual(missing, [], f"Recipes missing cooking steps: {missing}")

    def test_sydney_fish_constraints(self) -> None:
        forbidden = {"trout fillet", "fresh tuna", "mackerel", "sea bass", "mussels", "scallops", "cod fillet"}
        for r in self.recipes:
            ing_names = {i.name.lower() for i in r.ingredients}
            bad = ing_names & forbidden
            self.assertEqual(bad, set(), f"Recipe {r.id} uses specialty fish {bad}")
            # Smoked trout should only appear for User on Cristina's Steak Night
            for i in r.ingredients:
                if i.name.lower() == "smoked trout":
                    self.assertTrue(r.steak_night, f"Smoked trout in non-steak recipe {r.id}")
                    self.assertEqual(i.for_person, "user")
        # Confirm we have at least one Smoked Trout Steak Night option
        has_smoked_trout = any(
            r.steak_night and any(i.name.lower() == "smoked trout" for i in r.ingredients)
            for r in self.recipes
        )
        self.assertTrue(has_smoked_trout)

    def test_all_200_recipes_have_valid_local_jpeg_photos(self) -> None:
        dishes_dir = Path(__file__).resolve().parent.parent / "static" / "images" / "dishes"
        for r in self.recipes:
            self.assertEqual(r.image, f"/images/dishes/{r.id}.jpg")
            img_path = dishes_dir / f"{r.id}.jpg"
            self.assertTrue(img_path.is_file(), f"Missing local dish photo: {img_path}")
            head = img_path.read_bytes()[:3]
            self.assertEqual(head, b"\xff\xd8\xff", f"Invalid JPEG header in {img_path}")
            self.assertGreater(img_path.stat().st_size, 5000, f"Photo too small: {img_path}")

    def test_dual_portions_hit_goals_across_catalog(self) -> None:
        on_or_near = 0
        for r in self.recipes:
            dual = calculate_dual_portions(r, DEFAULT_SETTINGS)
            pm = dual["partner_macros"]
            um = dual["user_macros"]
            self.assertGreater(pm["kcal"], 250, f"Too low kcal for {r.name}")
            self.assertGreater(um["kcal"], pm["kcal"], f"User should have more kcal than Cristina for {r.name}")
            expected_portions = (r.days_per_dish or DEFAULT_SETTINGS["days_per_dish"]) * 2
            self.assertEqual(dual["total_portions"], expected_portions)
            if 400 <= pm["kcal"] <= 600:
                on_or_near += 1
        # At least 90% of recipes should land Cristina cleanly in the 400-600 kcal window
        self.assertGreaterEqual(on_or_near / len(self.recipes), 0.90)

    def test_steak_night_exclusive_protein_split(self) -> None:
        steak = next(r for r in self.recipes if r.id == "s-chimichurri-steak-halloumi")
        dual = calculate_dual_portions(steak, DEFAULT_SETTINGS)
        by_name = {i["name"]: i for i in dual["ingredients"]}
        self.assertGreater(by_name["sirloin steak"]["partner_per_lunch"], 0)
        self.assertEqual(by_name["sirloin steak"]["user_per_lunch"], 0)
        self.assertEqual(by_name["halloumi"]["partner_per_lunch"], 0)
        self.assertGreater(by_name["halloumi"]["user_per_lunch"], 0)
        # Cook total for 2 days should be 2x partner_per_lunch for steak
        self.assertEqual(by_name["sirloin steak"]["cook_total"], by_name["sirloin steak"]["partner_per_lunch"] * 2)

    def test_cooked_weights_for_dry_grains_and_pasta(self) -> None:
        burrito = next(r for r in self.recipes if r.id == "u-chicken-burrito-bowl")
        dual = calculate_dual_portions(burrito, DEFAULT_SETTINGS)
        rice = next(i for i in dual["ingredients"] if i["name"] == "basmati rice")
        self.assertTrue(rice["is_dry_grain"])
        self.assertGreater(rice["partner_cooked"], rice["partner_per_lunch"] * 2.4)
        self.assertGreater(rice["user_cooked"], rice["user_per_lunch"] * 2.4)
        self.assertGreater(rice["cook_total_cooked"], rice["cook_total"] * 2.4)
        self.assertTrue(any("cooked" in g for g in dual["plating_guide"]))


class TestRecommenderAndGrocery(unittest.TestCase):
    def setUp(self) -> None:
        self.recipes = build_seed_recipes()

    def test_default_weekly_balance_and_prep_limit(self) -> None:
        plan = generate_weekly_plan(self.recipes, DEFAULT_SETTINGS, history=[], seed=101)
        slots = plan["slots"]
        self.assertEqual(len(slots), 3)
        self.assertEqual(slots[0]["slot_type"], "chicken")
        self.assertEqual(slots[1]["slot_type"], "vegetarian")
        self.assertEqual(slots[2]["slot_type"], "red_meat_fish")
        for s in slots:
            self.assertLessEqual(s["recipe"]["prep_time_min"], 45)
        self.assertGreaterEqual(plan["summary"]["new_recipes_count"], 1)

    def test_all_veggie_week(self) -> None:
        cfg = {**DEFAULT_SETTINGS, "all_veggie_week": True}
        plan = generate_weekly_plan(self.recipes, cfg, history=[], seed=7)
        for s in plan["slots"]:
            self.assertEqual(s["recipe"]["main"], "vegetarian")

    def test_steak_night_force_mode(self) -> None:
        cfg = {**DEFAULT_SETTINGS, "steak_night_mode": "force"}
        plan = generate_weekly_plan(self.recipes, cfg, history=[], seed=12)
        self.assertTrue(plan["steak_night_active"])
        self.assertTrue(plan["slots"][2]["recipe"]["steak_night"])

    def test_packable_only_filter(self) -> None:
        cfg = {**DEFAULT_SETTINGS, "packable_only": True}
        for seed in range(1, 15):
            plan = generate_weekly_plan(self.recipes, cfg, history=[], seed=seed)
            for s in plan["slots"]:
                self.assertNotEqual(s["recipe"]["packability"], "fresh_best")

    def test_locked_slot_preserved(self) -> None:
        plan = generate_weekly_plan(
            self.recipes,
            DEFAULT_SETTINGS,
            history=[],
            locked_slots={0: "u-pad-krapaow"},
            seed=5,
        )
        self.assertEqual(plan["slots"][0]["recipe"]["id"], "u-pad-krapaow")
        self.assertTrue(plan["slots"][0]["locked"])

    def test_history_cooldown_avoids_recent_repeats(self) -> None:
        first = generate_weekly_plan(self.recipes, DEFAULT_SETTINGS, history=[], seed=1)
        recent_ids = [s["recipe"]["id"] for s in first["slots"]]
        history = [{"id": "h1", "date": "2026-12-01", "recipe_ids": recent_ids}]
        second = generate_weekly_plan(self.recipes, DEFAULT_SETTINGS, history=history, seed=1)
        second_ids = {s["recipe"]["id"] for s in second["slots"]}
        self.assertTrue(second_ids.isdisjoint(set(recent_ids)), "Should not repeat last week's dishes")

    def test_star_rating_excludes_disliked_recipes(self) -> None:
        # Rate every chicken recipe except 2 as 1-2 stars (disliked)
        chicken_recipes = [r for r in self.recipes if r.slot == "chicken" and r.prep_time_min <= 45]
        allowed_ids = {chicken_recipes[0].id, chicken_recipes[1].id}
        chicken_recipes[0].rating = 5
        chicken_recipes[1].rating = 0  # unrated should still be discoverable!
        for r in chicken_recipes[2:]:
            r.rating = 2

        for seed in range(1, 15):
            plan = generate_weekly_plan(self.recipes, DEFAULT_SETTINGS, history=[], seed=seed)
            picked_id = plan["slots"][0]["recipe"]["id"]
            self.assertIn(picked_id, allowed_ids, "Disliked (<=2 star) recipe should be filtered out")

        # Swap options should also exclude disliked dishes
        cands = get_swap_candidates(
            self.recipes,
            slot_type="chicken",
            other_recipe_ids=[],
            current_recipe_id=chicken_recipes[0].id,
            settings=DEFAULT_SETTINGS,
        )
        cand_ids = {c["recipe"]["id"] for c in cands}
        self.assertIn(chicken_recipes[1].id, cand_ids)
        for r in chicken_recipes[2:]:
            self.assertNotIn(r.id, cand_ids)

    def test_swap_candidates_and_grocery_aggregation(self) -> None:
        plan = generate_weekly_plan(
            self.recipes,
            {**DEFAULT_SETTINGS, "steak_night_mode": "force"},
            history=[],
            seed=3,
        )
        cands = get_swap_candidates(
            self.recipes,
            slot_type="vegetarian",
            other_recipe_ids=[plan["slots"][0]["recipe"]["id"], plan["slots"][2]["recipe"]["id"]],
            current_recipe_id=plan["slots"][1]["recipe"]["id"],
            settings=DEFAULT_SETTINGS,
        )
        self.assertGreaterEqual(len(cands), 5)

        chosen_recipes = [r for r in self.recipes if r.id in {s["recipe"]["id"] for s in plan["slots"]}]
        grocery = build_grocery_list(chosen_recipes, DEFAULT_SETTINGS)
        self.assertGreater(grocery["total_items"], 10)
        all_items = [i for a in grocery["aisles"] for i in a["items"]]
        # Steak night should produce at least one person-specific note
        self.assertTrue(any(i["person_note"] for i in all_items))


class TestHTTPServerAPI(unittest.TestCase):
    def setUp(self) -> None:
        self.tmpdir = tempfile.TemporaryDirectory()
        self.server = create_server(host="127.0.0.1", port=0, data_dir=Path(self.tmpdir.name))
        self.port = self.server.server_address[1]
        self.base = f"http://127.0.0.1:{self.port}"
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.tmpdir.cleanup()

    def _req(self, path: str, method: str = "GET", body: dict | None = None) -> tuple[int, dict]:
        data = json.dumps(body).encode("utf-8") if body is not None else None
        req = urllib.request.Request(
            f"{self.base}{path}",
            data=data,
            method=method,
            headers={"Content-Type": "application/json"},
        )
        with self.opener.open(req, timeout=5) as resp:
            return resp.status, json.loads(resp.read().decode("utf-8"))

    def test_end_to_end_api_flow(self) -> None:
        # Static index loads
        with self.opener.open(f"{self.base}/", timeout=5) as resp:
            html = resp.read().decode("utf-8")
            self.assertEqual(resp.status, 200)
            self.assertIn("LunchCraft", html)

        # Bootstrap
        status, boot = self._req("/api/bootstrap")
        self.assertEqual(status, 200)
        self.assertEqual(len(boot["week"]["slots"]), 3)
        self.assertEqual(len(boot["recipes"]), 200)

        # Star rating & clear via API
        rid = boot["week"]["slots"][0]["recipe"]["id"]
        status, rated = self._req(f"/api/recipes/{rid}/meta", "POST", {"rating": 2})
        self.assertEqual(status, 200)
        self.assertEqual(rated["recipe"]["rating"], 2)
        status, cleared = self._req(f"/api/recipes/{rid}/meta", "POST", {"rating": 0})
        self.assertEqual(status, 200)
        self.assertEqual(cleared["recipe"]["rating"], 0)

        # Static dish photo loads + custom photo upload & reset via API
        with self.opener.open(f"{self.base}/images/dishes/{rid}.jpg", timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            self.assertTrue(resp.read()[:3] == b"\xff\xd8\xff")
        import base64
        tiny_jpg = base64.b64encode(b"\xff\xd8\xff\xe0" + b"\x00" * 64).decode("ascii")
        status, up = self._req(
            f"/api/recipes/{rid}/photo",
            "POST",
            {"data_url": f"data:image/jpeg;base64,{tiny_jpg}"},
        )
        self.assertEqual(status, 200)
        self.assertTrue(up["recipe"]["image"].startswith("/uploads/"))
        uploaded_path = up["recipe"]["image"].split("?")[0]
        with self.opener.open(f"{self.base}{uploaded_path}", timeout=5) as resp:
            self.assertEqual(resp.status, 200)
            self.assertTrue(resp.read().startswith(b"\xff\xd8\xff"))
        status, rst = self._req(f"/api/recipes/{rid}/photo", "POST", {"reset": True})
        self.assertEqual(status, 200)
        self.assertEqual(rst["recipe"]["image"], f"/images/dishes/{rid}.jpg")

        # Update settings
        status, res = self._req(
            "/api/settings",
            "POST",
            {"partner_target": {"kcal": 480, "protein_g": 38, "fiber_g": 11}},
        )
        self.assertEqual(status, 200)
        self.assertEqual(res["settings"]["partner_target"]["kcal"], 480)

        # Add custom recipe
        status, added = self._req(
            "/api/recipes",
            "POST",
            {
                "name": "Quick Chickpea Spinach Curry",
                "main": "vegetarian",
                "carbs": "Rice",
                "category": "Indian",
                "prep_time_min": 25,
                "ingredients": "160g chickpeas\n100g spinach\n60g basmati rice\n120g canned tomatoes",
            },
        )
        self.assertEqual(status, 200)
        self.assertEqual(len(added["recipes"]), 201)

        # Commit week to history
        status, committed = self._req("/api/week/commit", "POST", {"notes": "Test week"})
        self.assertEqual(status, 200)
        self.assertEqual(len(committed["history"]), 1)

        # Regenerate with Steak Night forced
        status, regen = self._req("/api/week/generate", "POST", {"steak_night_mode": "force"})
        self.assertEqual(status, 200)
        self.assertTrue(regen["week"]["steak_night_active"])

        # Pantry Staples: default list includes herbs/oils/rice & excludes garlic/onion
        status, boot2 = self._req("/api/bootstrap")
        staples = set(boot2["settings"]["pantry_staples"])
        for expected in ("olive oil", "basmati rice", "coriander", "parsley", "dill", "rosemary", "thai basil", "curry leaves", "milk", "gochujang paste", "lemon juice", "maple syrup", "sugar", "honey", "soy sauce"):
            self.assertIn(expected, staples)
        self.assertNotIn("garlic", staples)
        self.assertNotIn("onion", staples)

        # Mark an active grocery item as a staple, then pull it back with need_this_week
        active_items = [i for a in boot2["grocery"]["aisles"] for i in a["items"] if not i["extra"]]
        self.assertTrue(active_items)
        target_name = active_items[0]["canonical"]
        status, p1 = self._req("/api/grocery/pantry", "POST", {"action": "add_staple", "name": target_name})
        self.assertEqual(status, 200)
        self.assertIn(target_name, [i["canonical"] for i in p1["grocery"]["pantry_items"]])
        self.assertNotIn(target_name, [i["canonical"] for a in p1["grocery"]["aisles"] for i in a["items"]])

        status, p2 = self._req("/api/grocery/pantry", "POST", {"action": "need_this_week", "name": target_name, "needed": True})
        self.assertEqual(status, 200)
        restocked = [i for a in p2["grocery"]["aisles"] for i in a["items"] if i["canonical"] == target_name]
        self.assertTrue(restocked and restocked[0]["from_pantry"])


class TestPWABundle(unittest.TestCase):
    def test_docs_pwa_bundle_integrity(self) -> None:
        root = Path(__file__).resolve().parent.parent
        docs = root / "docs"
        required = [
            docs / "index.html",
            docs / "styles.css",
            docs / "manifest.json",
            docs / "sw.js",
            docs / "js" / "engine.js",
            docs / "js" / "sync.js",
            docs / "js" / "app.js",
            docs / "data" / "seed.json",
            docs / "icons" / "apple-touch-icon.png",
            docs / "icons" / "icon-192.png",
            docs / "icons" / "icon-512.png",
            root / "apps-script" / "Code.gs",
        ]
        for f in required:
            self.assertTrue(f.is_file(), f"Missing PWA asset: {f}")

        seed = json.loads((docs / "data" / "seed.json").read_text(encoding="utf-8"))
        self.assertEqual(seed["recipe_count"], 200)
        self.assertEqual(len(seed["recipes"]), 200)
        for r in seed["recipes"]:
            self.assertGreaterEqual(len(r["steps"]), 5)
            rel_img = r["image"].split("?")[0].lstrip("./")
            img_path = docs / rel_img
            self.assertTrue(img_path.is_file(), f"Missing PWA dish image: {img_path}")
            self.assertEqual(img_path.read_bytes()[:3], b"\xff\xd8\xff")

        # Verify manifest JSON & no stopPropagation regression in PWA app.js
        manifest = json.loads((docs / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["display"], "standalone")
        pwa_js = (docs / "js" / "app.js").read_text(encoding="utf-8")
        self.assertNotIn("stopPropagation", pwa_js)

        # Verify Apps Script contains chunked storage & PIN auth
        gs = (root / "apps-script" / "Code.gs").read_text(encoding="utf-8")
        self.assertIn("function doGet", gs)
        self.assertIn("function doPost", gs)
        self.assertIn("HOUSEHOLD_PIN", gs)


if __name__ == "__main__":
    unittest.main()
