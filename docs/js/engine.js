/* LunchCraft Client-Side Engine (100% parity with Python backend, runs offline on iPhone!) */

window.LunchCraftEngine = (() => {
  const MAIN_TO_SLOT = {
    chicken: "chicken",
    vegetarian: "vegetarian",
    beef: "red_meat_fish",
    fish: "red_meat_fish",
    shrimp: "red_meat_fish",
    pork: "red_meat_fish",
    "bacon/ham": "red_meat_fish",
    sausage: "red_meat_fish",
    steak_split: "red_meat_fish",
  };

  const SLOT_LABELS = {
    chicken: "Chicken Lunch",
    vegetarian: "Veggie Lunch",
    red_meat_fish: "Fish / Red Meat Lunch",
    steak_night: "Steak Night (Split Protein)",
  };

  const AISLE_ORDER = [
    "Produce & Herbs",
    "Meat & Seafood",
    "Dairy & Eggs",
    "Pantry & Grains",
    "Canned & Legumes",
    "Spices & Sauces",
    "Bakery & Frozen",
  ];

  const COOKED_YIELD = {
    "basmati rice": 2.8,
    "brown basmati rice": 2.8,
    rice: 2.8,
    "risotto rice": 2.9,
    quinoa: 2.9,
    "wholewheat couscous": 2.5,
    bulgur: 2.5,
    farro: 2.5,
    buckwheat: 2.5,
    "pearl barley": 2.8,
    polenta: 3.5,
    spaghetti: 2.3,
    "wholewheat pasta": 2.3,
    "red lentil pasta": 2.3,
    "chickpea pasta": 2.3,
    fusilli: 2.3,
    tagliatelle: 2.3,
    "risoni noodles": 2.3,
    "wholewheat orzo": 2.3,
    noodles: 2.3,
    "lasagne noodles": 2.3,
    "jjajangmyeon noodles": 2.3,
    "soba noodles": 2.4,
    "vermicelli rice noodles": 2.6,
    "sweet potato noodles": 2.6,
  };

  const MERGE_ALIASES = {
    "baby potatoes": "potatoes",
    "sweet potatoes": "sweet potato",
    "bell pepper": "paprika",
    prawns: "shrimps",
    peas: "frozen peas",
    rice: "basmati rice",
  };

  const PANTRY_ALIASES = {
    ...MERGE_ALIASES,
    gochujang: "gochujang paste",
    gojujang: "gochujang paste",
    "maple sirup": "maple syrup",
    lemonjuice: "lemon juice",
  };

  const DEFAULT_PANTRY_STAPLES = [
    "balsamic vinegar",
    "basmati rice",
    "coconut sugar",
    "coriander",
    "curry leaves",
    "dill",
    "gochujang paste",
    "honey",
    "lemon juice",
    "maple syrup",
    "milk",
    "olive oil",
    "parsley",
    "rice vinegar",
    "rosemary",
    "soy sauce",
    "spices",
    "sugar",
    "thai basil",
    "vinegar",
  ];

  function normalizePantryName(name) {
    const clean = String(name || "").trim().toLowerCase().replace(/\s+/g, " ");
    return PANTRY_ALIASES[clean] || clean;
  }

  const DEFAULT_SETTINGS = {
    user_name: "Phil",
    partner_name: "Cristina",
    user_target: { kcal: 850, protein_g: 45, fiber_g: 12 },
    partner_target: { kcal: 500, protein_g: 35, fiber_g: 10 },
    days_per_dish: 2,
    dishes_per_week: 3,
    max_lunch_prep_min: 45,
    repeat_cooldown_weeks: 4,
    new_recipes_per_week: 1,
    all_veggie_week: false,
    steak_night_mode: "auto",
    packable_only: false,
    health_priority: "high",
    exclude_max_rating: 2,
    pantry_staples: [...DEFAULT_PANTRY_STAPLES],
  };

  let NUTRITION_TABLE = {};
  let ALIASES = {};

  function initNutrition(table, aliases) {
    NUTRITION_TABLE = table || {};
    ALIASES = aliases || {};
  }

  function recipeSlot(recipe) {
    return MAIN_TO_SLOT[String(recipe.main || "vegetarian").toLowerCase()] || "red_meat_fish";
  }

  function roundKitchen(amount, unit) {
    if (!amount || amount <= 0) return 0;
    if (unit === "pcs" || unit === "cloves" || unit === "cans") {
      if (amount < 0.75) return 0.5;
      return Math.round(amount * 2) / 2;
    }
    if (unit === "tsp" || unit === "tbsp") {
      return Math.max(0.5, Math.round(amount * 2) / 2);
    }
    if (amount >= 25) return Math.round(amount / 5) * 5;
    if (amount >= 10) return Math.round(amount);
    return Math.round(amount * 10) / 10;
  }

  function lookupNutrition(name) {
    const key = String(name || "").toLowerCase().trim();
    if (NUTRITION_TABLE[key]) return NUTRITION_TABLE[key];
    if (ALIASES[key] && NUTRITION_TABLE[ALIASES[key]]) return NUTRITION_TABLE[ALIASES[key]];
    for (const [alias, target] of Object.entries(ALIASES)) {
      if (key.includes(alias) && NUTRITION_TABLE[target]) return NUTRITION_TABLE[target];
    }
    for (const [k, val] of Object.entries(NUTRITION_TABLE)) {
      if (key.includes(k) || k.includes(key)) return val;
    }
    return ["g", "aromatics", "Pantry & Grains", false, 0.6, 0.02, 0.02, 0.1, 0.01];
  }

  function makeIngredient(name, amount, unit = null, forPerson = "both") {
    const [defUnit, defRole, defAisle, defSep, kcal, prot, fib, carb, fat] = lookupNutrition(name);
    const chosenUnit = unit || defUnit;
    let mult = 1.0;
    if (chosenUnit !== defUnit) {
      if ((defUnit === "g" || defUnit === "ml") && chosenUnit === "tbsp") mult = 15.0;
      else if ((defUnit === "g" || defUnit === "ml") && chosenUnit === "tsp") mult = 5.0;
      else if ((defUnit === "g" || defUnit === "ml") && chosenUnit === "cans") mult = 240.0;
    }
    return {
      name: String(name).trim(),
      amount: Number(amount) || 0,
      unit: chosenUnit,
      role: defRole,
      aisle: defAisle,
      kcal_per_unit: Math.round(kcal * mult * 10000) / 10000,
      protein_per_unit: Math.round(prot * mult * 10000) / 10000,
      fiber_per_unit: Math.round(fib * mult * 10000) / 10000,
      carbs_per_unit: Math.round(carb * mult * 10000) / 10000,
      fat_per_unit: Math.round(fat * mult * 10000) / 10000,
      for_person: forPerson || "both",
      plate_separately: Boolean(defSep),
    };
  }

  function parseIngredientsText(raw) {
    const out = [];
    for (let chunk of String(raw || "").split(/[\n,]+/)) {
      chunk = chunk.trim();
      if (!chunk) continue;
      let forPerson = "both";
      const tagM = chunk.match(/\s*\[(partner|user)\]\s*$/i);
      if (tagM) {
        forPerson = tagM[1].toLowerCase();
        chunk = chunk.slice(0, tagM.index).trim();
      }
      const m1 = chunk.match(/^(\d+(?:\.\d+)?)\s*(g|ml|pcs|tbsp|tsp|cloves|cans)?\s+(.+)$/i);
      const m2 = chunk.match(/^(.+?)\s*[:\-]\s*(\d+(?:\.\d+)?)\s*(g|ml|pcs|tbsp|tsp|cloves|cans)?$/i);
      if (m1) {
        out.push(makeIngredient(m1[3].trim(), parseFloat(m1[1]), (m1[2] || "g").toLowerCase(), forPerson));
      } else if (m2) {
        out.push(makeIngredient(m2[1].trim(), parseFloat(m2[2]), (m2[3] || "g").toLowerCase(), forPerson));
      } else {
        out.push(makeIngredient(chunk, 80, null, forPerson));
      }
    }
    return out;
  }

  function classifyBucket(ing, person) {
    const fp = ing.for_person || "both";
    if (fp !== "both") return fp === person ? "exclusive" : "none";
    if (!ing.plate_separately) return "pot";
    if (ing.role === "carb") return "sep_carb";
    if (ing.role === "fat_sauce") return "sep_fat";
    if (ing.role === "protein") return "sep_protein";
    if (ing.role === "veg") return "sep_veg";
    return "pot";
  }

  function solveMultipliers(bucketKcal, targetKcal, isPartner) {
    const m = isPartner
      ? { exclusive: 1.0, pot: 0.9, sep_protein: 0.95, sep_carb: 0.65, sep_fat: 0.65, sep_veg: 1.1 }
      : { exclusive: 1.1, pot: 1.18, sep_protein: 1.18, sep_carb: 1.45, sep_fat: 1.4, sep_veg: 1.05 };
    const bounds = isPartner
      ? { exclusive: [0.85, 1.15], sep_carb: [0.38, 1.1], sep_fat: [0.35, 1.05], pot: [0.62, 1.15], sep_protein: [0.85, 1.15], sep_veg: [1.0, 1.3] }
      : { exclusive: [0.95, 1.35], sep_carb: [1.05, 1.9], sep_fat: [1.05, 2.0], pot: [0.95, 1.48], sep_protein: [1.0, 1.45], sep_veg: [0.95, 1.25] };
    const order = ["sep_carb", "sep_fat", "pot", "sep_protein", "exclusive"];

    const currentKcal = () =>
      Object.keys(m).reduce((acc, b) => acc + (bucketKcal[b] || 0) * m[b], 0);

    for (let pass = 0; pass < 3; pass++) {
      let diff = targetKcal - currentKcal();
      if (Math.abs(diff) <= 12) break;
      for (const b of order) {
        const bk = bucketKcal[b] || 0;
        if (bk <= 5) continue;
        const [lo, hi] = bounds[b];
        const desired = m[b] + diff / bk;
        const clamped = Math.max(lo, Math.min(hi, desired));
        diff -= (clamped - m[b]) * bk;
        m[b] = clamped;
        if (Math.abs(diff) <= 10) break;
      }
    }
    return m;
  }

  function calculateDualPortions(recipe, settings) {
    const cfg = {
      ...DEFAULT_SETTINGS,
      ...(settings || {}),
      partner_target: { ...DEFAULT_SETTINGS.partner_target, ...(settings?.partner_target || {}) },
      user_target: { ...DEFAULT_SETTINGS.user_target, ...(settings?.user_target || {}) },
    };
    const days = Number(recipe.days_per_dish || cfg.days_per_dish || 2);

    const pBuckets = {};
    const uBuckets = {};
    for (const ing of recipe.ingredients || []) {
      const baseK = Number(ing.amount || 0) * Number(ing.kcal_per_unit || 0);
      const pb = classifyBucket(ing, "partner");
      if (pb !== "none") pBuckets[pb] = (pBuckets[pb] || 0) + baseK;
      const ub = classifyBucket(ing, "user");
      if (ub !== "none") uBuckets[ub] = (uBuckets[ub] || 0) + baseK;
    }

    const pMult = solveMultipliers(pBuckets, Number(cfg.partner_target.kcal), true);
    const uMult = solveMultipliers(uBuckets, Number(cfg.user_target.kcal), false);

    const pTot = { kcal: 0, protein_g: 0, fiber_g: 0, carbs_g: 0, fat_g: 0 };
    const uTot = { kcal: 0, protein_g: 0, fiber_g: 0, carbs_g: 0, fat_g: 0 };
    const lineItems = [];

    for (const ing of recipe.ingredients || []) {
      const pb = classifyBucket(ing, "partner");
      const ub = classifyBucket(ing, "user");
      const pRaw = pb === "none" ? 0 : Number(ing.amount) * pMult[pb];
      const uRaw = ub === "none" ? 0 : Number(ing.amount) * uMult[ub];

      const pAmt = pRaw > 0 ? roundKitchen(pRaw, ing.unit) : 0;
      const uAmt = uRaw > 0 ? roundKitchen(uRaw, ing.unit) : 0;
      const cookTotal = roundKitchen((pAmt + uAmt) * days, ing.unit);

      const addMacros = (tot, amt) => {
        tot.kcal += amt * (ing.kcal_per_unit || 0);
        tot.protein_g += amt * (ing.protein_per_unit || 0);
        tot.fiber_g += amt * (ing.fiber_per_unit || 0);
        tot.carbs_g += amt * (ing.carbs_per_unit || 0);
        tot.fat_g += amt * (ing.fat_per_unit || 0);
      };
      addMacros(pTot, pAmt);
      addMacros(uTot, uAmt);

      const yMult = COOKED_YIELD[String(ing.name || "").toLowerCase().trim()];
      const isDryGrain = Boolean(yMult && ing.unit === "g");
      const pCooked = isDryGrain && pAmt > 0 ? roundKitchen(pAmt * yMult, "g") : null;
      const uCooked = isDryGrain && uAmt > 0 ? roundKitchen(uAmt * yMult, "g") : null;
      const totalCooked = isDryGrain && cookTotal > 0 ? roundKitchen(cookTotal * yMult, "g") : null;

      lineItems.push({
        name: ing.name,
        unit: ing.unit,
        role: ing.role,
        aisle: ing.aisle || "Pantry & Grains",
        for_person: ing.for_person || "both",
        plate_separately: Boolean(ing.plate_separately),
        partner_per_lunch: pAmt,
        user_per_lunch: uAmt,
        cook_total: cookTotal,
        is_dry_grain: isDryGrain,
        partner_cooked: pCooked,
        user_cooked: uCooked,
        cook_total_cooked: totalCooked,
        partner_kcal: Math.round(pAmt * (ing.kcal_per_unit || 0)),
        user_kcal: Math.round(uAmt * (ing.kcal_per_unit || 0)),
      });
    }

    const potDenom = pMult.pot + uMult.pot;
    const potPartnerPct = potDenom > 0 ? Math.round((100 * pMult.pot) / potDenom) : 45;
    const potUserPct = 100 - potPartnerPct;

    const hasSepCarb = (pBuckets.sep_carb || 0) > 0 || (uBuckets.sep_carb || 0) > 0;
    const carbDenom = pMult.sep_carb + uMult.sep_carb;
    const carbPartnerPct = hasSepCarb && carbDenom > 0 ? Math.round((100 * pMult.sep_carb) / carbDenom) : null;
    const carbUserPct = carbPartnerPct !== null ? 100 - carbPartnerPct : null;

    const roundObj = (o) => ({
      kcal: Math.round(o.kcal),
      protein_g: Math.round(o.protein_g * 10) / 10,
      fiber_g: Math.round(o.fiber_g * 10) / 10,
      carbs_g: Math.round(o.carbs_g * 10) / 10,
      fat_g: Math.round(o.fat_g * 10) / 10,
    });
    const pRounded = roundObj(pTot);
    const uRounded = roundObj(uTot);

    const partnerDelta = pRounded.kcal - Number(cfg.partner_target.kcal);
    const userGap = Math.max(0, Number(cfg.user_target.kcal) - uRounded.kcal);

    const platingGuide = [];
    if (recipe.steak_night) {
      if (recipe.partner_protein_note) platingGuide.push(recipe.partner_protein_note);
      if (recipe.user_protein_note) platingGuide.push(recipe.user_protein_note);
    }
    platingGuide.push(
      `Shared pot/pan split: plate ~${potPartnerPct}% for ${cfg.partner_name} and ~${potUserPct}% for ${cfg.user_name} (cook ${days * 2} portions total, pack half directly into work lunch boxes).`
    );
    if (carbPartnerPct !== null) {
      const dryCarb = lineItems.find((i) => i.role === "carb" && i.plate_separately && i.is_dry_grain);
      if (dryCarb) {
        const capName = dryCarb.name.charAt(0).toUpperCase() + dryCarb.name.slice(1);
        platingGuide.push(
          `${capName}: cook ${Math.round(dryCarb.cook_total)} g dry (~${Math.round(dryCarb.cook_total_cooked)} g cooked) -> plate ${Math.round(dryCarb.partner_cooked)} g cooked for ${cfg.partner_name} and ${Math.round(dryCarb.user_cooked)} g cooked for ${cfg.user_name}.`
        );
      } else {
        platingGuide.push(
          `Carb pot split (${recipe.carbs}): scoop ~${carbPartnerPct}% for ${cfg.partner_name} and ~${carbUserPct}% for ${cfg.user_name}.`
        );
      }
    }
    if (userGap >= 75 && recipe.user_booster) {
      platingGuide.push(`${cfg.user_name}'s calorie top-up (~+${userGap} kcal gap): ${recipe.user_booster}`);
    }

    return {
      days_per_dish: days,
      total_portions: days * 2,
      partner_name: cfg.partner_name,
      user_name: cfg.user_name,
      partner_target: cfg.partner_target,
      user_target: cfg.user_target,
      partner_macros: pRounded,
      user_macros: uRounded,
      partner_kcal_delta: partnerDelta,
      user_kcal_gap: userGap,
      pot_split: { partner_pct: potPartnerPct, user_pct: potUserPct },
      carb_split: carbPartnerPct !== null ? { partner_pct: carbPartnerPct, user_pct: carbUserPct } : null,
      plating_guide: platingGuide,
      ingredients: lineItems,
    };
  }

  function recentRecipeMap(history, cooldownWeeks) {
    const map = {};
    const limit = Math.max(0, Number(cooldownWeeks || 0));
    (history || []).slice(0, limit).forEach((entry, idx) => {
      const weeksAgo = idx + 1;
      for (const rid of entry.recipe_ids || []) {
        if (!(rid in map)) map[rid] = weeksAgo;
      }
    });
    return map;
  }

  function notDisliked(recipe, settings) {
    const maxEx = Number(settings.exclude_max_rating ?? 2);
    const rt = Number(recipe.rating || 0);
    return !(maxEx > 0 && rt > 0 && rt <= maxEx);
  }

  function eligibleForFilters(recipe, settings) {
    if (!notDisliked(recipe, settings)) return false;
    const maxPrep = Number(settings.max_lunch_prep_min || 45);
    if (maxPrep > 0 && Number(recipe.prep_time_min || 30) > maxPrep) return false;
    if (settings.packable_only && recipe.packability === "fresh_best") return false;
    return true;
  }

  function matchesSlot(recipe, slotType) {
    if (slotType === "steak_night") return Boolean(recipe.steak_night);
    if (slotType === "red_meat_fish") return recipeSlot(recipe) === "red_meat_fish" && !recipe.steak_night;
    return recipeSlot(recipe) === slotType;
  }

  function shouldTriggerSteakNight(settings, history, byId) {
    if (settings.all_veggie_week) return false;
    const mode = settings.steak_night_mode || "auto";
    if (mode === "force") return true;
    if (mode === "off") return false;
    if (!history || history.length < 2) return false;
    for (const week of history.slice(0, 2)) {
      for (const rid of week.recipe_ids || []) {
        if (byId[rid]?.steak_night) return false;
      }
    }
    return true;
  }

  function scoreCandidate(recipe, chosenSoFar, recentMap, settings, wantCurated, jitter = 2.6) {
    let score = 0;
    const reasons = [];
    const highHealth = (settings.health_priority || "high") === "high";
    score += Number(recipe.health_score || 7) * (highHealth ? 1.35 : 0.75);

    const dual = calculateDualPortions(recipe, settings);
    const pm = dual.partner_macros;
    if (pm.fiber_g >= 10) {
      score += highHealth ? 3.0 : 1.5;
      reasons.push(`${Math.round(pm.fiber_g)}g fiber`);
    }
    if (pm.protein_g >= 33) {
      score += highHealth ? 2.5 : 1.2;
      reasons.push(`${Math.round(pm.protein_g)}g protein`);
    }
    if (recipe.packability === "excellent") {
      score += 2.2;
      reasons.push("Great work lunch");
    } else if (recipe.packability === "good") {
      score += 0.8;
    } else {
      score -= 1.8;
    }

    if (recipe.prep_time_min <= 25) score += 1.5;
    else if (recipe.prep_time_min <= 35) score += 0.6;

    if (recipe.favorite) score += 2.0;
    const rt = Number(recipe.rating || 0);
    if (rt === 5) score += 4.5;
    else if (rt === 4) score += 2.5;
    else if (rt === 1 || rt === 2) score -= 12.0;

    const isCurated = recipe.source === "curated";
    if (wantCurated === true) score += isCurated ? 14.0 : -6.0;
    else if (wantCurated === false) score += !isCurated ? 10.0 : -10.0;

    if (!recipe.steak_night && (recipe.ingredients || []).some((i) => String(i.name).toLowerCase().includes("steak"))) {
      score -= 5.0;
    }

    const chosenCarbs = new Set(chosenSoFar.map((r) => r.carbs).filter((c) => c && c !== "None"));
    const chosenCats = new Set(chosenSoFar.map((r) => r.category));
    score += chosenCarbs.has(recipe.carbs) ? -6.5 : 2.0;
    score += chosenCats.has(recipe.category) ? -5.0 : 1.5;

    if (recentMap[recipe.id]) {
      score -= 18.0 / recentMap[recipe.id];
    }
    if (jitter > 0) score += Math.random() * jitter;
    return { score, reasons: reasons.slice(0, 3) };
  }

  function hydrateWeekFromRefs(refs, recipes, settings) {
    const byId = Object.fromEntries(recipes.map((r) => [r.id, r]));
    const slots = refs.map((ref, idx) => {
      const r = byId[ref.recipe_id] || recipes[idx % recipes.length];
      const stype = ref.slot_type || (r.steak_night ? "steak_night" : recipeSlot(r));
      const portions = calculateDualPortions(r, settings);
      return {
        slot_index: idx,
        slot_type: stype,
        slot_label: SLOT_LABELS[stype] || "Lunch",
        locked: Boolean(ref.locked),
        reasons: ref.reasons || [],
        recipe: r,
        portions,
      };
    });

    const avg = (fn, dec = 1) => {
      const val = slots.reduce((a, s) => a + fn(s), 0) / Math.max(1, slots.length);
      return dec === 0 ? Math.round(val) : Math.round(val * 10) / 10;
    };
    const carbs = [...new Set(slots.map((s) => s.recipe.carbs).filter((c) => c && c !== "None"))].sort();
    const cuisines = [...new Set(slots.map((s) => s.recipe.category))].sort();

    return {
      slots,
      steak_night_active: slots.some((s) => s.recipe.steak_night),
      all_veggie_week: Boolean(settings.all_veggie_week),
      summary: {
        partner_avg: {
          kcal: avg((s) => s.portions.partner_macros.kcal, 0),
          protein_g: avg((s) => s.portions.partner_macros.protein_g, 1),
          fiber_g: avg((s) => s.portions.partner_macros.fiber_g, 1),
        },
        user_avg: {
          kcal: avg((s) => s.portions.user_macros.kcal, 0),
          protein_g: avg((s) => s.portions.user_macros.protein_g, 1),
          fiber_g: avg((s) => s.portions.user_macros.fiber_g, 1),
        },
        total_lunches: 3 * Number(settings.days_per_dish || 2) * 2,
        unique_carbs: carbs,
        unique_cuisines: cuisines,
        new_recipes_count: slots.filter((s) => s.recipe.source === "curated").length,
      },
    };
  }

  function generateWeeklyRefs(recipes, settings, history, lockedSlots = {}, excludeIds = new Set()) {
    const cfg = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    const byId = Object.fromEntries(recipes.map((r) => [r.id, r]));
    const recentMap = recentRecipeMap(history, cfg.repeat_cooldown_weeks);
    const allVeggie = Boolean(cfg.all_veggie_week);
    const steakActive = shouldTriggerSteakNight(cfg, history, byId);
    const slotTypes = allVeggie
      ? ["vegetarian", "vegetarian", "vegetarian"]
      : ["chicken", "vegetarian", steakActive ? "steak_night" : "red_meat_fish"];

    const desiredNew = Math.max(0, Math.min(3, Number(cfg.new_recipes_per_week ?? 1)));
    let lockedCurated = 0;
    for (const rid of Object.values(lockedSlots)) {
      if (byId[rid]?.source === "curated") lockedCurated++;
    }
    let needCurated = Math.max(0, desiredNew - lockedCurated);
    const unlocked = [0, 1, 2].filter((i) => !(i in lockedSlots));
    const curatedSlotSet = new Set();
    if (steakActive && unlocked.includes(2)) {
      curatedSlotSet.add(2);
      needCurated = Math.max(0, needCurated - 1);
    }
    const remUnlocked = unlocked.filter((i) => !curatedSlotSet.has(i));
    while (needCurated > 0 && remUnlocked.length) {
      const pickIdx = Math.floor(Math.random() * remUnlocked.length);
      curatedSlotSet.add(remUnlocked.splice(pickIdx, 1)[0]);
      needCurated--;
    }

    const chosen = [null, null, null];
    const reasons = [[], [], []];
    for (const [idxStr, rid] of Object.entries(lockedSlots)) {
      const idx = Number(idxStr);
      if (idx >= 0 && idx < 3 && byId[rid]) {
        chosen[idx] = byId[rid];
        reasons[idx] = ["Locked"];
      }
    }
    const chosenIds = new Set(chosen.filter(Boolean).map((r) => r.id));

    for (let idx = 0; idx < 3; idx++) {
      if (chosen[idx]) continue;
      const stype = slotTypes[idx];
      const wantCurated = stype === "steak_night" ? true : curatedSlotSet.has(idx);

      let pool = recipes.filter(
        (r) => !chosenIds.has(r.id) && !excludeIds.has(r.id) && matchesSlot(r, stype) && eligibleForFilters(r, cfg)
      );
      if (!pool.length) {
        pool = recipes.filter((r) => !chosenIds.has(r.id) && matchesSlot(r, stype) && eligibleForFilters(r, cfg));
      }
      if (!pool.length) {
        pool = recipes.filter((r) => !chosenIds.has(r.id) && matchesSlot(r, stype) && notDisliked(r, cfg));
      }
      if (!pool.length) {
        pool = recipes.filter((r) => !chosenIds.has(r.id) && notDisliked(r, cfg));
      }
      if (!pool.length) {
        pool = recipes.filter((r) => !chosenIds.has(r.id));
      }

      const already = chosen.filter(Boolean);
      const scored = pool.map((r) => ({
        r,
        ...scoreCandidate(r, already, recentMap, cfg, wantCurated, 2.8),
      }));
      scored.sort((a, b) => b.score - a.score);
      chosen[idx] = scored[0].r;
      reasons[idx] = scored[0].reasons;
      chosenIds.add(scored[0].r.id);
    }

    return chosen.map((r, idx) => ({
      slot_index: idx,
      slot_type: slotTypes[idx],
      recipe_id: r.id,
      locked: idx in lockedSlots,
      reasons: reasons[idx],
    }));
  }

  function getSwapCandidates(recipes, slotType, otherIds, currentId, settings, history, limit = 15) {
    const cfg = { ...DEFAULT_SETTINGS, ...(settings || {}) };
    const byId = Object.fromEntries(recipes.map((r) => [r.id, r]));
    const others = otherIds.map((id) => byId[id]).filter(Boolean);
    const excluded = new Set([...otherIds, currentId]);
    const recentMap = recentRecipeMap(history, cfg.repeat_cooldown_weeks);

    const match = (r) => {
      if (slotType === "steak_night") return r.steak_night || recipeSlot(r) === "red_meat_fish";
      if (slotType === "red_meat_fish") {
        return cfg.steak_night_mode !== "off"
          ? recipeSlot(r) === "red_meat_fish"
          : recipeSlot(r) === "red_meat_fish" && !r.steak_night;
      }
      return recipeSlot(r) === slotType;
    };

    let pool = recipes.filter((r) => !excluded.has(r.id) && match(r) && eligibleForFilters(r, cfg));
    if (pool.length < 4) pool = recipes.filter((r) => !excluded.has(r.id) && match(r) && notDisliked(r, cfg));
    if (!pool.length) pool = recipes.filter((r) => !excluded.has(r.id) && match(r));

    const scored = pool.map((r) => ({ r, ...scoreCandidate(r, others, recentMap, cfg, null, 0) }));
    scored.sort((a, b) => b.score - a.score);

    return scored.slice(0, limit).map(({ r, reasons }) => {
      const dual = calculateDualPortions(r, cfg);
      return {
        recipe: r,
        reasons,
        partner_macros: dual.partner_macros,
        user_macros: dual.user_macros,
        recently_cooked_weeks_ago: recentMap[r.id] || null,
      };
    });
  }

  function buildGroceryList(weekRecipes, settings, checkedKeys = [], extraItems = [], needThisWeek = []) {
    const checked = new Set(checkedKeys || []);
    const rawStaples = Array.isArray(settings?.pantry_staples)
      ? settings.pantry_staples
      : DEFAULT_PANTRY_STAPLES;
    const pantrySet = new Set(rawStaples.map(normalizePantryName).filter(Boolean));
    const needSet = new Set((needThisWeek || []).map(normalizePantryName).filter(Boolean));
    const agg = {};

    for (const recipe of weekRecipes) {
      const dual = calculateDualPortions(recipe, settings);
      for (const item of dual.ingredients) {
        const amt = Number(item.cook_total || 0);
        if (amt <= 0) continue;
        const rawName = String(item.name || "").trim().toLowerCase();
        const canonical = MERGE_ALIASES[rawName] || rawName;
        const unit = String(item.unit || "g").trim().toLowerCase();
        const key = `${canonical}|${unit}`;
        if (!agg[key]) {
          agg[key] = {
            key,
            canonical,
            name: canonical.replace(/\b\w/g, (ch) => ch.toUpperCase()),
            amount: 0,
            unit,
            aisle: item.aisle || "Pantry & Grains",
            dishes: [],
            personNotes: new Set(),
          };
        }
        agg[key].amount += amt;
        if (!agg[key].dishes.includes(recipe.name)) agg[key].dishes.push(recipe.name);
        if (item.for_person === "partner") agg[key].personNotes.add(dual.partner_name);
        else if (item.for_person === "user") agg[key].personNotes.add(dual.user_name);
      }
    }

    const byAisle = {};
    const pantryItems = [];
    const pushItem = (aisle, item) => {
      if (!byAisle[aisle]) byAisle[aisle] = [];
      byAisle[aisle].push(item);
    };

    for (const entry of Object.values(agg)) {
      const notes = [...entry.personNotes];
      const normPantry = normalizePantryName(entry.canonical);
      const isStaple = pantrySet.has(normPantry);
      const fromPantry = isStaple && needSet.has(normPantry);
      const payload = {
        key: entry.key,
        canonical: normPantry,
        name: entry.name,
        amount: roundKitchen(entry.amount, entry.unit),
        unit: entry.unit,
        aisle: entry.aisle,
        dishes: entry.dishes,
        person_note: notes.length === 1 ? `(${notes[0]} only)` : "",
        checked: checked.has(entry.key),
        extra: false,
        is_pantry: isStaple,
        from_pantry: fromPantry,
      };
      if (isStaple && !fromPantry) {
        pantryItems.push(payload);
      } else {
        pushItem(entry.aisle, payload);
      }
    }

    for (const ex of extraItems || []) {
      const exKey = ex.key || `extra|${String(ex.name || "").toLowerCase()}`;
      pushItem(ex.aisle || "Pantry & Grains", {
        key: exKey,
        canonical: normalizePantryName(ex.name || ""),
        name: ex.name || "",
        amount: Number(ex.amount || 1),
        unit: ex.unit || "pcs",
        aisle: ex.aisle || "Pantry & Grains",
        dishes: ["Extra"],
        person_note: "",
        checked: checked.has(exKey),
        extra: true,
        is_pantry: false,
        from_pantry: false,
      });
    }

    const aisles = [];
    const seen = new Set();
    for (const a of AISLE_ORDER) {
      if (byAisle[a]) {
        aisles.push({ aisle: a, items: byAisle[a].sort((x, y) => x.name.localeCompare(y.name)) });
        seen.add(a);
      }
    }
    for (const [a, items] of Object.entries(byAisle)) {
      if (!seen.has(a)) {
        aisles.push({ aisle: a, items: items.sort((x, y) => x.name.localeCompare(y.name)) });
      }
    }

    pantryItems.sort((x, y) => x.name.localeCompare(y.name));
    const totalItems = aisles.reduce((acc, a) => acc + a.items.length, 0);
    const checkedCount = aisles.reduce((acc, a) => acc + a.items.filter((i) => i.checked).length, 0);

    return {
      aisles,
      pantry_items: pantryItems,
      pantry_count: pantryItems.length,
      total_items: totalItems,
      checked_count: checkedCount,
      dishes: weekRecipes.map((r) => r.name),
    };
  }

  function generateFallbackSteps(recipe) {
    const ings = recipe.ingredients || [];
    const carbs = ings.filter((i) => i.role === "carb" && i.plate_separately).map((i) => i.name);
    const prots = ings.filter((i) => i.role === "protein").map((i) => i.name);
    const vegs = ings.filter((i) => i.role === "veg").map((i) => i.name);
    const steps = [];
    if (carbs.length) {
      steps.push(`Start cooking ${carbs.slice(0, 2).join(" & ")} first using the full 4-portion dry total so it finishes right with the rest of the dish.`);
    }
    if (vegs.length) {
      steps.push(`While the base cooks, wash and chop ${vegs.slice(0, 4).join(", ")} along with any aromatics and herbs.`);
    }
    if (prots.length) {
      steps.push(`Heat a pan over medium-high heat, season ${prots.slice(0, 2).join(" & ")}, and cook until golden and cooked through.`);
    }
    if (vegs.length) {
      steps.push(`Cook ${vegs.slice(0, 4).join(", ")} with the sauces and aromatics over medium heat until tender-crisp and well combined.`);
    }
    steps.push("Taste and adjust seasoning. Plate Cristina's and Phil's portions using the cooked split weights above, and pack half straight into tomorrow's work lunch boxes.");
    return steps;
  }

  return {
    DEFAULT_SETTINGS,
    DEFAULT_PANTRY_STAPLES,
    SLOT_LABELS,
    AISLE_ORDER,
    normalizePantryName,
    initNutrition,
    recipeSlot,
    parseIngredientsText,
    calculateDualPortions,
    hydrateWeekFromRefs,
    generateWeeklyRefs,
    getSwapCandidates,
    buildGroceryList,
    generateFallbackSteps,
  };
})();
