"""Quota-aware resumable Nano Banana batch workflow for LunchCraft.

Designed to be triggered on a recurring schedule (every 6 hours):
- Picks up where static/images/dishes/_nano_done.json left off.
- Generates in polite batches of 5 (up to 15 per run).
- Stops immediately if a 5-hour quota/429 error is encountered (zero wasted calls).
- Prints ALL_DONE once all 200 recipes have Nano Banana photos.
"""

import json
import re
import shutil
from pathlib import Path

PROMPTS_PATH = Path(r"d:\Projects\cookingRecommender\scripts\nano_banana_prompts.json")
OUT_DIR = Path(r"d:\Projects\cookingRecommender\static\images\dishes")
DONE_PATH = OUT_DIR / "_nano_done.json"

BATCH_SIZE = int(args.get("batch_size", 5))
MAX_ITEMS = int(args.get("max_items", 15))

OUT_DIR.mkdir(parents=True, exist_ok=True)
all_items = json.loads(PROMPTS_PATH.read_text(encoding="utf-8"))

done_map = {}
if DONE_PATH.exists():
    try:
        done_map = json.loads(DONE_PATH.read_text(encoding="utf-8"))
    except Exception:
        done_map = {}

# Prioritize whatever 3 dishes are currently in data/state.json's current_week first!
STATE_PATH = Path(r"d:\Projects\cookingRecommender\data\state.json")
priority_ids = []
if STATE_PATH.exists():
    try:
        st = json.loads(STATE_PATH.read_text(encoding="utf-8"))
        priority_ids = [c["recipe_id"] for c in (st.get("current_week") or []) if isinstance(c, dict) and c.get("recipe_id")]
    except Exception:
        priority_ids = []

pending = [item for item in all_items if item["id"] not in done_map]
pending.sort(key=lambda item: (0 if item["id"] in priority_ids else 1))
todo = pending[:MAX_ITEMS]
if not todo:
    log(f"ALL_DONE: {len(done_map)}/{len(all_items)} Nano Banana photos complete!")
    print(json.dumps({"status": "ALL_DONE", "done": len(done_map), "total": len(all_items)}))
else:
    log(f"Starting batch run: {len(done_map)}/{len(all_items)} already done, attempting up to {len(todo)} dishes.")

    async def gen_one(item):
        rid = item["id"]
        try:
            res = await agent(
                item["prompt"] + " Save the image and return ONLY the exact saved file path.",
                schema={"type": "string"},
                role=f"Photo: {item['name'][:32]}",
                type_name="image-generator",
            )
            txt = str(res)
            m = re.search(r"([A-Za-z]:\\[^\s\"'<>|]+\.(?:jpg|jpeg|png|webp))", txt)
            src = Path(m.group(1)) if m else Path(txt.strip().strip('"').strip("'"))
            if src.is_file() and src.stat().st_size > 10000:
                dst = OUT_DIR / f"{rid}.jpg"
                shutil.copy2(src, dst)
                return {"id": rid, "ok": True, "size": dst.stat().st_size}
            if re.search(r"(RESOURCE_EXHAUSTED|HTTP\s*429|quota\s+exceeded|exhausted\s+your\s+capacity)", txt, re.I):
                return {"id": rid, "ok": False, "quota": True, "error": txt[:180]}
            return {"id": rid, "ok": False, "quota": False, "error": f"missing file: {txt[:180]}"}
        except Exception as exc:
            err = str(exc)
            return {"id": rid, "ok": False, "quota": ("429" in err or "quota" in err.lower()), "error": err[:180]}

    added = 0
    hit_quota = False
    for start in range(0, len(todo), BATCH_SIZE):
        batch = todo[start : start + BATCH_SIZE]
        phase(f"Nano Banana ({len(done_map)}/{len(all_items)} done -> +{len(batch)})")
        results = await parallel(batch, gen_one)
        for item, res in zip(batch, results):
            if res.get("ok"):
                done_map[item["id"]] = {"status": "done", "size": res["size"]}
                added += 1
            elif res.get("quota"):
                hit_quota = True
                log(f"Quota reached at {item['id']} — stopping cleanly until next window.")
            else:
                log(f"Failed {item['id']}: {res.get('error')}")
        DONE_PATH.write_text(json.dumps(done_map, indent=2), encoding="utf-8")
        if hit_quota:
            break

    status = "ALL_DONE" if len(done_map) >= len(all_items) else ("QUOTA_STOP" if hit_quota else "BATCH_DONE")
    summary = {"status": status, "added_this_run": added, "done": len(done_map), "total": len(all_items)}
    log(f"Run summary: {summary}")
    print(json.dumps(summary))
