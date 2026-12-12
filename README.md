# LunchCraft — Weekly Dual-Portion Cooking Recommender

A zero-dependency local web app built for your **3-lunch / 4-portion** weekly cooking routine (2 portions for today + 2 portions for tomorrow's work lunch), balancing **Cristina's weight-loss goals (~500 kcal, high protein & fiber)** with **your higher-calorie goals (~850 kcal)** from a single pot/pan.

## Quick Start

Double-click **`start.bat`** or run in a terminal:

```powershell
python server.py --open
```

The app runs locally at `http://127.0.0.1:8765`. All changes (custom recipes, ratings, favorites, logged history, grocery checkoffs, and calorie/macro settings) are saved locally in `data/state.json`.

### Use on Your Phone (Kitchen or Supermarket)

Start the server with LAN access enabled:

```powershell
python server.py --host 0.0.0.0 --port 8765
```

Then open `http://<your-PC-local-IP>:8765` on your phone while connected to the same Wi-Fi network.

## What's Included

- **200 Built-in Recipes**:
  - All **69 of your usual recipes** cleaned, categorized, and hydrated with macros, prep times, work-lunch packability ratings, healthy fiber/protein tweaks, and easy calorie boosters for you.
  - **121 curated healthy internet recipes** (≤45 min, high-fiber & high-protein, matched to your pots, pans, blender, kettle, and KitchenAid).
  - **10 Steak-Night Split-Protein recipes** where Cristina gets a pan-seared lean steak and you get a quick same-pan protein alternative (crispy halloumi, garlic-herb salmon, sesame tofu, smoky tempeh, garlic prawns, or lemon-oregano chicken) sharing the exact same sauce, veggies, and carb base.
- **Star Rating & Long-Run Filter-Out System**:
  - Rate any dish **1★–5★** directly from **This Week**, **Cook & Plate**, **Recipe Book**, or **History** (click the active star again to reset to Unrated).
  - By default, **1★ and 2★ dishes are automatically excluded** from future weekly suggestions and swaps while **unrated dishes remain discoverable** and **4★–5★ favorites get boosted** (configurable via the `★ Dislikes` selector on This Week or in Settings).
- **Dual-Portion Solver (`⚖️ Quantities & Prep`)**:
  - Calculates exact per-lunch gram/piece quantities for Cristina and You, plus combined 4-portion (`2 days × 2 people`) cooking totals.
  - Shows simple plating ratios (e.g. `Pot: 42% Cristina / 58% You · Rice: 32% / 68%`) and automatic plate toppers when lean dishes leave you with a calorie gap.
- **Smart Weekly Recommender**:
  - Default weekly balance: **1 Chicken + 1 Vegetarian + 1 Red Meat/Fish** (or toggle **All-Veggie Week**).
  - **≤ 45 min lunch-break filter** (filters out longer weekend dishes like Goulash, Lasagne, Braten, Pies, Pizza by default).
  - **Work-lunch packability filter & tips** for every dish.
  - **Steak Night mode** (`Auto` every ~3 weeks, `Include this week`, or `Off`).
  - **Lock & Swap** individual days, mix in 0/1/2 curated new recipes per week, and log weeks to **History** so dishes don't repeat too soon.
- **Combined Weekly Grocery List**:
  - Merges and scales all ingredients for all 3 dishes (4 portions each = 12 total lunches), grouped by supermarket aisle, with checkoffs, extra items, and one-click clipboard copy.

## Running Tests

```powershell
python -m unittest discover -s tests -v
```
