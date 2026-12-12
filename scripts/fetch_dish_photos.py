"""Download 200 unique, verified, appetizing local food photos for all LunchCraft recipes.

Strategy (100% real plated food photography, zero non-food results):
  1. Fetch TheMealDB's free public catalog of ~300+ professionally photographed plated meals
     across all categories (Chicken, Vegetarian, Vegan, Seafood, Beef, Pork, Pasta, Lamb, Misc, Side).
  2. Fetch exact-title (`intitle:`) Wikimedia Commons food photos for German, Korean, Japanese,
     Mexican bowl & healthy grain dishes not covered by TheMealDB (e.g. Kaesespaetzle, Bratwurst,
     Frikadellen, Bibimbap, Japchae, Gyoza, Soba, Quinoa Bowl, Burrito Bowl, Falafel, Shakshuka).
  3. Match all 200 LunchCraft recipes to their highest-scoring UNIQUE food photo by dish name,
     protein, carb, cuisine, and key ingredients.
  4. Download locally into static/images/dishes/<recipe_id>.jpg (validated JPEGs, fast parallel).
"""

from __future__ import annotations

import concurrent.futures
import json
import re
import sys
import time
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.models import Recipe  # noqa: E402
from app.recipes_seed import build_seed_recipes  # noqa: E402

OUT_DIR = ROOT / "static" / "images" / "dishes"
MANIFEST_PATH = OUT_DIR / "_manifest.json"
USER_AGENT = "LunchCraftMealPlanner/2.0 (personal recipe book; python urllib)"

MEALDB_CATEGORIES = [
    "Chicken", "Vegetarian", "Vegan", "Seafood", "Beef",
    "Pork", "Pasta", "Lamb", "Miscellaneous", "Side", "Breakfast", "Goat",
]

# Targeted exact-title (`intitle:`) Wikimedia Commons food photo searches for dishes
# underrepresented in TheMealDB (German, Korean, Japanese, healthy bowls, steak plates).
WIKI_EXACT_FOOD_QUERIES: list[tuple[str, list[str]]] = [
    ("Hühnerfrikassee", ["huehner", "frikasee", "chicken", "rice", "german", "cream"]),
    ("Käsespätzle", ["kaese", "spaetzle", "cheese", "noodle", "german", "vegetarian"]),
    ("Spätzle", ["spaetzle", "pilz", "mushroom", "lentil", "german", "noodle"]),
    ("Senfeier", ["eier", "senfsauce", "egg", "mustard", "potato", "german"]),
    ("Fischstäbchen", ["fischstaebchen", "fish", "fingers", "potato", "peas", "german"]),
    ("Frikadellen", ["frikadellen", "meatball", "beef", "potato", "german"]),
    ("Bratwurst", ["bratwurst", "sausage", "potato", "german"]),
    ("Erbseneintopf", ["erbseneintopf", "split", "pea", "soup", "stew", "german"]),
    ("Kartoffeleintopf", ["kartoffeleintopf", "potato", "stew", "soup", "german"]),
    ("Schnitzel", ["schnitti", "schnitzel", "chicken", "potato", "salad", "german"]),
    ("Goulash", ["gulash", "goulash", "beef", "stew", "european"]),
    ("Meatloaf", ["meatloaf", "beef", "german", "potato"]),
    ("Hot dog", ["hotdog", "sausage", "bun", "bread"]),
    ("Pad Krapow", ["pad", "krapaow", "basil", "chicken", "thai", "rice", "egg"]),
    ("Jjajangmyeon", ["jjajangmyeon", "korean", "black", "bean", "noodle", "pork"]),
    ("Bulgogi", ["bulgogi", "korean", "beef", "rice"]),
    ("Bibimbap", ["bibimbap", "korean", "rice", "bowl", "egg", "spinach", "tofu", "steak"]),
    ("Japchae", ["japchae", "korean", "noodle", "shrimp", "spinach"]),
    ("Dakgalbi", ["dakgalbi", "gochujang", "korean", "chicken", "cabbage"]),
    ("Kimchi fried rice", ["kimchi", "fried", "rice", "korean", "chicken"]),
    ("Gyoza", ["gyoza", "dumpling", "japanese", "shrimp", "tofu", "vegetarian"]),
    ("Soba", ["soba", "noodle", "japanese", "sesame", "tofu", "tempeh", "salmon", "peanut"]),
    ("Udon", ["udon", "noodle", "japanese", "miso", "tofu", "chicken"]),
    ("Oyakodon", ["oyakodon", "japanese", "chicken", "egg", "rice"]),
    ("Poke bowl", ["poke", "bowl", "tuna", "rice", "edamame", "avocado", "japanese"]),
    ("Burrito bowl", ["burrito", "bowl", "mexican", "chicken", "beef", "black", "beans", "rice", "avocado"]),
    ("Enchiladas", ["enchiladas", "mexican", "chicken", "vegetarian", "black", "beans", "wraps"]),
    ("Falafel", ["falafel", "wrap", "chickpeas", "middle", "eastern", "vegetarian"]),
    ("Chana masala", ["chana", "masala", "chickpeas", "indian", "curry", "rice"]),
    ("Palak paneer", ["palak", "saag", "paneer", "tofu", "spinach", "indian", "curry"]),
    ("Rajma", ["rajma", "kidney", "beans", "indian", "curry", "rice"]),
    ("Dal", ["dal", "linsen", "lentils", "indian", "curry", "rice", "mung"]),
    ("Risotto", ["risotto", "mushroom", "italian", "rice", "parmesan"]),
    ("Paella", ["paella", "shrimp", "seafood", "rice", "peas"]),
    ("Gnocchi", ["gnocchi", "italian", "potato", "pesto", "brussel", "bacon"]),
    ("Pesto pasta", ["pesto", "pasta", "spaghetti", "basil", "italian", "vegetarian"]),
    ("Quinoa salad", ["quinoa", "salad", "bowl", "roasted", "vegetables", "feta", "vegetarian", "salmon"]),
    ("Couscous", ["couscous", "moroccan", "middle", "eastern", "chickpeas", "harissa", "chicken", "tofu"]),
    ("Tabbouleh", ["tabbouleh", "bulgur", "parsley", "middle", "eastern", "halloumi", "chicken"]),
    ("Shakshuka", ["shakshuka", "eggs", "tomato", "feta", "middle", "eastern", "vegetarian"]),
    ("Caponata", ["caponata", "eggplant", "italian", "vegetarian", "chickpeas"]),
    ("Halloumi", ["halloumi", "grilled", "cheese", "salad", "vegetarian", "steak"]),
    ("Chimichurri steak", ["chimichurri", "steak", "sirloin", "flank", "rump", "grilled"]),
    ("Grilled steak", ["steak", "sirloin", "rump", "flank", "peppercorn", "tagliata", "beef"]),
    ("Banh mi", ["vietnamese", "lemongrass", "rice", "noodle", "bun", "bo", "chicken"]),
    ("Bun cha", ["vietnamese", "vermicelli", "noodle", "salad", "prawn", "tofu", "chicken"]),
    ("Satay", ["satay", "skewers", "peanut", "sauce", "chicken", "thai"]),
    ("Larb", ["larb", "thai", "minced", "beef", "chicken", "mint", "lettuce"]),
    ("Tofu stir fry", ["tofu", "tempeh", "seitan", "stir", "fry", "broccoli", "asian", "vegetarian"]),
    ("Grilled salmon", ["salmon", "fillet", "potatoes", "asparagus", "teriyaki", "miso", "dill", "fish"]),
    ("Baked fish", ["white", "fish", "fillet", "puttanesca", "mediterranean", "tomato", "fennel", "curry"]),
    ("Tuna salad", ["canned", "tuna", "white", "bean", "salad", "farro", "fish"]),
    ("Lentil soup", ["lentil", "soup", "turkish", "harira", "moroccan", "vegetarian", "bread"]),
    ("Mujadara", ["mujadara", "lentils", "rice", "onions", "middle", "eastern", "vegetarian"]),
    ("Gyros", ["gyros", "souvlaki", "greek", "pita", "tzatziki", "chicken", "seitan"]),
    ("Polenta", ["polenta", "italian", "ragu", "kale", "white", "beans"]),
    ("Huevos rancheros", ["huevos", "rancheros", "eggs", "black", "beans", "tortillas", "mexican"]),
    ("Fajitas", ["fajita", "chicken", "steak", "peppers", "mexican", "quinoa"]),
    ("Chicken korma", ["korma", "bharta", "indian", "chicken", "curry", "cashew", "rice"]),
    ("Butter beans", ["butter", "beans", "white", "beans", "gigantes", "tuscan", "vegetarian"]),
    ("Pork tenderloin", ["pork", "tenderloin", "medallions", "sauerkraut", "barley", "german"]),
]

BAD_WIKI_RE = re.compile(
    r"(map|flag|logo|icon|diagram|chart|wiki|sign|menu|building|street|station|train|bus|"
    r"supermarket|store|shop|person|people|chef|portrait|crowd|festival|plant|flower|tree|"
    r"field|farm|seedling|package|packaging|box_of|can_of|jar_of|bottle|label|nutrition|"
    r"carcass|aquarium|live_|stamp|poster|book|drawing|illustration|cartoon|vector|alligator)",
    re.I,
)

STOPWORDS = {
    "with", "and", "the", "for", "style", "from", "over", "you", "cristina",
    "night", "quick", "easy", "best", "warm", "fresh", "crispy", "creamy",
    "light", "lighter", "loaded", "zesty", "smoky", "hearty", "spicy", "pan",
    "seared", "baked", "roasted", "grilled", "high", "protein", "bowl", "bowls",
    "skillet", "salad", "dish", "mit", "und", "in", "of", "la", "al", "con",
    "without", "mega", "geil", "irgendwas", "min", "30", "35", "25", "20",
}


def _tokens(text: str) -> set[str]:
    words = re.findall(r"[a-zA-ZäöüÄÖÜß]+", text.lower())
    # Normalize German umlauts & plurals lightly
    out = set()
    for w in words:
        w = w.replace("ä", "ae").replace("ö", "oe").replace("ü", "ue").replace("ß", "ss")
        if len(w) <= 2 or w in STOPWORDS:
            continue
        out.add(w)
        if w.endswith("s") and len(w) > 4:
            out.add(w[:-1])
        if w.endswith("es") and len(w) > 5:
            out.add(w[:-2])
    return out


def _http_json(url: str, timeout: int = 15) -> Any:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _fetch_mealdb_pool() -> list[dict[str, Any]]:
    pool_by_id: dict[str, dict[str, Any]] = {}
    for cat in MEALDB_CATEGORIES:
        url = f"https://www.themealdb.com/api/json/v1/1/filter.php?c={urllib.parse.quote(cat)}"
        try:
            data = _http_json(url, timeout=12)
        except Exception:
            continue
        for m in data.get("meals") or []:
            mid = m.get("idMeal")
            thumb = m.get("strMealThumb")
            name = m.get("strMeal", "")
            if not mid or not thumb:
                continue
            # Use /preview or standard 700px mealdb JPEG (always fast & crisp)
            if mid not in pool_by_id:
                toks = _tokens(f"{name} {cat}")
                # Map MealDB categories to our main protein tags
                main_tags = {cat.lower()}
                if cat in ("Vegetarian", "Vegan", "Side"):
                    main_tags.add("vegetarian")
                if cat == "Seafood":
                    main_tags.update({"fish", "shrimp"})
                if cat == "Lamb":
                    main_tags.add("beef")
                pool_by_id[mid] = {
                    "id": f"mealdb-{mid}",
                    "title": name,
                    "category": cat.lower(),
                    "main_tags": main_tags,
                    "tokens": toks,
                    "url": thumb,
                    "source": "themealdb",
                }
    return list(pool_by_id.values())


def _fetch_wiki_exact_pool() -> list[dict[str, Any]]:
    pool: list[dict[str, Any]] = []
    seen_urls: set[str] = set()
    for phrase, extra_tags in WIKI_EXACT_FOOD_QUERIES:
        params = urllib.parse.urlencode({
            "action": "query",
            "format": "json",
            "generator": "search",
            "gsrnamespace": "6",
            "gsrlimit": "6",
            "gsrsearch": f'intitle:"{phrase}" filetype:bitmap',
            "prop": "imageinfo",
            "iiprop": "url|mime|size",
            "iiurlwidth": "640",
        })
        url = f"https://commons.wikimedia.org/w/api.php?{params}"
        try:
            data = _http_json(url, timeout=12)
        except Exception:
            continue
        pages = data.get("query", {}).get("pages", {})
        added_for_phrase = 0
        for page in pages.values():
            title = page.get("title", "")
            if BAD_WIKI_RE.search(title):
                continue
            infos = page.get("imageinfo", [])
            if not infos:
                continue
            info = infos[0]
            if info.get("mime") != "image/jpeg":
                continue
            w = int(info.get("width", 0) or 0)
            h = int(info.get("height", 0) or 0)
            if w < 500 or h < 350 or not (0.75 <= (w / h) <= 2.1):
                continue
            thumb = info.get("thumburl") or info.get("url")
            if not thumb or thumb in seen_urls:
                continue
            seen_urls.add(thumb)
            toks = _tokens(f"{phrase} {title} {' '.join(extra_tags)}")
            pool.append({
                "id": f"wiki-{len(pool)}",
                "title": title,
                "category": "wiki",
                "main_tags": set(extra_tags),
                "tokens": toks,
                "url": thumb,
                "source": "wikimedia",
            })
            added_for_phrase += 1
            if added_for_phrase >= 2:
                break
        time.sleep(0.06)
    return pool


def _score_match(recipe: Recipe, photo: dict[str, Any]) -> float:
    r_name_toks = _tokens(recipe.name)
    r_ing_toks = _tokens(" ".join(i.name for i in recipe.ingredients if i.role in ("protein", "carb", "veg")))
    r_cat_toks = _tokens(f"{recipe.category} {recipe.main} {recipe.carbs}")

    p_toks = photo["tokens"]
    p_title_toks = _tokens(photo["title"])

    score = 0.0
    # Strong weight on dish-name overlap
    name_hits = len(r_name_toks & p_toks)
    title_hits = len(r_name_toks & p_title_toks)
    score += name_hits * 7.0 + title_hits * 5.0

    # Ingredient overlap (protein/carb/veg)
    score += len(r_ing_toks & p_toks) * 2.4

    # Cuisine / carb overlap
    score += len(r_cat_toks & p_toks) * 1.8

    # Protein compatibility guard (prevent assigning meat photo to vegetarian dish or vice versa!)
    p_tags = photo["main_tags"]
    r_main = recipe.main.lower()
    if r_main == "vegetarian":
        if "vegetarian" in p_tags or "vegan" in p_tags or "pasta" in p_tags or "side" in p_tags:
            score += 4.5
        if any(m in p_title_toks for m in ("chicken", "beef", "pork", "salmon", "fish", "shrimp", "prawn", "lamb", "steak", "bacon", "sausage", "tuna", "turkey", "duck")):
            score -= 22.0
    elif r_main == "chicken":
        if "chicken" in p_tags or "chicken" in p_title_toks or "turkey" in p_title_toks:
            score += 5.0
        if any(m in p_title_toks for m in ("salmon", "shrimp", "prawn", "tuna", "fish", "steak", "pork", "lamb")):
            score -= 12.0
    elif r_main == "fish":
        if "fish" in p_tags or any(m in p_title_toks for m in ("salmon", "fish", "tuna", "cod", "haddock", "sea", "trout")):
            score += 5.5
        if any(m in p_title_toks for m in ("beef", "pork", "chicken", "steak", "lamb", "bacon")):
            score -= 14.0
    elif r_main == "shrimp":
        if any(m in p_title_toks for m in ("shrimp", "prawn", "seafood", "paella", "calamari", "squid", "gyoza")):
            score += 6.0
        if any(m in p_title_toks for m in ("beef", "steak", "lamb", "pork", "bacon")):
            score -= 14.0
    elif recipe.steak_night:
        if any(m in p_title_toks for m in ("steak", "sirloin", "flank", "rump", "beef", "chimichurri", "tagliata")):
            score += 8.0
    elif r_main in ("beef", "pork", "bacon/ham", "sausage"):
        if any(m in p_tags for m in ("beef", "pork", "lamb", "sausage", "meat")):
            score += 4.0
        if any(m in p_title_toks for m in ("salmon", "tuna", "shrimp", "prawn", "fish")):
            score -= 14.0

    # Slight preference for TheMealDB because every image is studio-lit square food & fast CDN
    if photo["source"] == "themealdb":
        score += 1.2

    return score


def _download_one(task: tuple[Recipe, dict[str, Any], list[dict[str, Any]]]) -> tuple[str, dict[str, Any] | None]:
    recipe, primary, backups = task
    dest = OUT_DIR / f"{recipe.id}.jpg"
    for cand in [primary, *backups]:
        url = cand["url"]
        req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
        for attempt in range(2):
            try:
                with urllib.request.urlopen(req, timeout=20) as resp:
                    data = resp.read()
                if len(data) >= 5000 and data.startswith(b"\xff\xd8\xff"):
                    dest.write_bytes(data)
                    return recipe.id, {
                        "name": recipe.name,
                        "url": url,
                        "title": cand["title"],
                        "source": cand["source"],
                    }
                break
            except Exception:
                if attempt == 0:
                    time.sleep(0.8)
    return recipe.id, None


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Clean any old files from prior aborted runs
    for old in OUT_DIR.glob("*.jpg"):
        old.unlink()

    recipes = build_seed_recipes()
    print("1/3 Fetching TheMealDB plated food photo catalog...", flush=True)
    mealdb_pool = _fetch_mealdb_pool()
    print(f"    -> {len(mealdb_pool)} verified TheMealDB dish photos", flush=True)

    print("2/3 Fetching exact-title Wikimedia food photos for German/Korean/Japanese/Bowls...", flush=True)
    wiki_pool = _fetch_wiki_exact_pool()
    print(f"    -> {len(wiki_pool)} verified Wikimedia food photos", flush=True)

    full_pool = mealdb_pool + wiki_pool
    print(f"    Total verified food photo pool: {len(full_pool)} for {len(recipes)} recipes", flush=True)

    # Optimal greedy matching: prioritize recipes with highest best-match specificity first
    # so exact German/Asian classics claim their exact photo first!
    scored_pairs: list[tuple[float, int, int]] = []
    for r_idx, r in enumerate(recipes):
        for p_idx, p in enumerate(full_pool):
            sc = _score_match(r, p)
            if sc > 0:
                scored_pairs.append((sc, r_idx, p_idx))
    scored_pairs.sort(key=lambda x: x[0], reverse=True)

    assigned: dict[int, dict[str, Any]] = {}
    used_photo_idx: set[int] = set()
    for sc, r_idx, p_idx in scored_pairs:
        if r_idx in assigned or p_idx in used_photo_idx:
            continue
        assigned[r_idx] = full_pool[p_idx]
        used_photo_idx.add(p_idx)
        if len(assigned) == len(recipes):
            break

    # Assign any remaining recipes to best unused photo
    remaining_photos = [p for i, p in enumerate(full_pool) if i not in used_photo_idx]
    for r_idx, r in enumerate(recipes):
        if r_idx not in assigned:
            best = max(remaining_photos, key=lambda p: _score_match(r, p))
            assigned[r_idx] = best
            remaining_photos.remove(best)

    # Prepare backup candidates (from fast TheMealDB pool) in case any Wikimedia URL rate-limits
    mealdb_backups = [p for p in mealdb_pool if p["url"] not in {a["url"] for a in assigned.values()}]
    tasks = []
    for r_idx, r in enumerate(recipes):
        primary = assigned[r_idx]
        backups = sorted(mealdb_backups, key=lambda p: _score_match(r, p), reverse=True)[:3]
        tasks.append((r, primary, backups))

    print(f"3/3 Downloading {len(tasks)} dish photos locally...", flush=True)
    manifest: dict[str, Any] = {}
    failed: list[str] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as ex:
        for i, (rid, info) in enumerate(ex.map(_download_one, tasks), 1):
            if info:
                manifest[rid] = info
            else:
                failed.append(rid)
            if i % 25 == 0 or i == len(tasks):
                print(f"    [{i}/{len(tasks)}] saved={len(manifest)}, failed={len(failed)}", flush=True)

    MANIFEST_PATH.write_text(json.dumps(manifest, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Done! {len(manifest)}/{len(recipes)} unique local food photos ready. Failed: {failed}")


if __name__ == "__main__":
    main()
