/* LunchCraft Frontend — Zero-dependency interactive SPA */

const state = {
  settings: null,
  week: null,
  grocery: null,
  recipes: [],
  history: [],
  activeTab: "week",
  swapContext: null, // { slotIndex, slotType, candidates }
};

// -------------------- Utilities --------------------
async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

function esc(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function fmtQty(amount, unit) {
  if (!amount || amount <= 0) return "—";
  const rounded = Number.isInteger(amount) ? String(amount) : Number(amount.toFixed(1)).toString();
  return `${rounded} ${unit}`;
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
}

function packLabel(packability) {
  if (packability === "excellent") return "Great work lunch";
  if (packability === "good") return "Packs well";
  return "Best fresh";
}

function packBadge(packability) {
  if (packability === "excellent") return `<span class="badge badge-green">🥡 Great Work Lunch</span>`;
  if (packability === "good") return `<span class="badge">🥡 Packs Well</span>`;
  return `<span class="badge badge-warn">🍳 Best Fresh</span>`;
}

function keyIngredientsSummary(recipe, maxCount = 6) {
  const ings = recipe.ingredients || [];
  const roleOrder = { protein: 0, carb: 1, veg: 2, fat_sauce: 3, aromatics: 4 };
  const skip = new Set(["olive oil", "veg stock", "chicken stock", "beef stock", "spices", "garlic", "onion", "salt", "pepper"]);
  const sorted = [...ings]
    .filter((i) => !skip.has(String(i.name || "").toLowerCase()))
    .sort((a, b) => (roleOrder[a.role] ?? 5) - (roleOrder[b.role] ?? 5));
  const picked = (sorted.length ? sorted : ings).slice(0, maxCount).map((i) => i.name);
  if (!picked.length) return "";
  const formatted = picked.map((n, idx) => (idx === 0 ? n.charAt(0).toUpperCase() + n.slice(1) : n));
  return formatted.join(", ");
}

function fmtPlateQty(item, who) {
  if (item.is_dry_grain) {
    const cooked = who === "partner" ? item.partner_cooked : item.user_cooked;
    return cooked && cooked > 0 ? `${fmtQty(cooked, "g")} cooked` : "—";
  }
  const amt = who === "partner" ? item.partner_per_lunch : item.user_per_lunch;
  return fmtQty(amt, item.unit);
}

function buildSplitCue(slot, settings) {
  const r = slot.recipe;
  const pt = slot.portions;
  const pName = settings.partner_name;
  const uName = settings.user_name;
  const ings = pt.ingredients || [];

  if (r.steak_night) {
    const pOnly = ings.find((i) => i.for_person === "partner");
    const uOnly = ings.find((i) => i.for_person === "user");
    const parts = [];
    if (pOnly) parts.push(`<strong>${esc(pName)}:</strong> ${esc(fmtQty(pOnly.partner_per_lunch, pOnly.unit))} ${esc(pOnly.name)}`);
    if (uOnly) parts.push(`<strong>${esc(uName)}:</strong> ${esc(fmtQty(uOnly.user_per_lunch, uOnly.unit))} ${esc(uOnly.name)}`);
    const mainCarb = ings.find((i) => i.role === "carb" && i.plate_separately && i.for_person === "both");
    if (mainCarb) {
      const pVal = mainCarb.is_dry_grain ? fmtQty(mainCarb.partner_cooked, "g") : fmtQty(mainCarb.partner_per_lunch, mainCarb.unit);
      const uVal = mainCarb.is_dry_grain ? fmtQty(mainCarb.user_cooked, "g") : fmtQty(mainCarb.user_per_lunch, mainCarb.unit);
      const suffix = mainCarb.is_dry_grain ? " (cooked)" : "";
      parts.push(`${esc(mainCarb.name)}${suffix}: ${esc(pVal)} / ${esc(uVal)}`);
    }
    return parts.join(" · ");
  }

  const cues = [];
  const mainCarb = ings.find((i) => i.role === "carb" && i.plate_separately && i.for_person === "both");
  if (mainCarb) {
    const label = mainCarb.name.charAt(0).toUpperCase() + mainCarb.name.slice(1);
    if (mainCarb.is_dry_grain) {
      cues.push(
        `<strong>${esc(label)} (cooked):</strong> ${esc(fmtQty(mainCarb.partner_cooked, "g"))} ${esc(pName)} / ${esc(fmtQty(mainCarb.user_cooked, "g"))} ${esc(uName)}`
      );
    } else {
      cues.push(
        `<strong>${esc(label)}:</strong> ${esc(fmtQty(mainCarb.partner_per_lunch, mainCarb.unit))} ${esc(pName)} / ${esc(fmtQty(mainCarb.user_per_lunch, mainCarb.unit))} ${esc(uName)}`
      );
    }
  }
  cues.push(`<strong>Pot:</strong> ${pt.pot_split.partner_pct}% / ${pt.pot_split.user_pct}%`);
  return cues.join(" · ");
}

function sourceBadge(recipe) {
  if (recipe.steak_night) return `<span class="badge badge-accent">🥩 Steak Night</span>`;
  if (recipe.source === "curated") return `<span class="badge badge-green">✨ Curated</span>`;
  if (recipe.source === "custom") return `<span class="badge badge-user">✎ Custom</span>`;
  return `<span class="badge">★ Classic</span>`;
}

function dishEmoji(recipe) {
  if (recipe.steak_night) return "🥩";
  const map = {
    chicken: "🍗",
    vegetarian: "🥗",
    fish: "🐟",
    shrimp: "🍤",
    beef: "🥘",
    pork: "🍖",
    "bacon/ham": "🥓",
    sausage: "🌭",
  };
  return map[recipe.main] || "🍽️";
}

function dishImgTag(recipe, cls, lazy = false) {
  const src = recipe.image || "";
  if (!src) {
    return `<div class="${cls} dish-img-placeholder" aria-hidden="true">${dishEmoji(recipe)}</div>`;
  }
  const lazyAttr = lazy ? 'loading="lazy" decoding="async"' : 'decoding="async"';
  return `<img class="${cls}" src="${esc(src)}" alt="${esc(recipe.name)}" ${lazyAttr} onerror="this.outerHTML='<div class=&quot;${cls} dish-img-placeholder&quot;>${dishEmoji(recipe)}</div>'" />`;
}

function barPct(actual, target) {
  if (!target) return 0;
  return Math.max(8, Math.min(100, Math.round((actual / target) * 100)));
}

function isDisliked(rating) {
  const maxEx = Number(state.settings?.exclude_max_rating ?? 2);
  return maxEx > 0 && rating > 0 && rating <= maxEx;
}

function renderStars(recipeId, rating, compact = false) {
  const r = Number(rating || 0);
  const bad = isDisliked(r);
  const btns = [1, 2, 3, 4, 5]
    .map((n) => {
      const cls = r >= n ? (bad ? "on disliked" : "on") : "";
      const tip = r === n ? `Click to clear ${n}★ rating` : `Rate ${n}★${n <= (state.settings?.exclude_max_rating ?? 2) ? " (hides in future weeks)" : ""}`;
      return `<button type="button" class="star-btn ${cls}" data-rate-id="${esc(recipeId)}" data-rating="${n}" data-current-rating="${r}" title="${esc(tip)}">★</button>`;
    })
    .join("");
  if (compact) {
    return `<span class="stars">${btns}</span>`;
  }
  const label = r === 0 ? "Unrated" : bad ? `${r}★ (hidden)` : `${r}★`;
  return `<span class="rating-bar"><span class="stars">${btns}</span><span class="rating-label">${label}</span></span>`;
}

// -------------------- Render All --------------------
function renderAll() {
  updateTopBadges();
  syncControls();
  renderWeek();
  renderGrocery();
  renderRecipes();
  renderHistory();
  syncSettingsForm();
}

function updateTopBadges() {
  const s = state.settings;
  if (s) {
    const days = s.days_per_dish || 2;
    document.getElementById("brand-sub").textContent =
      `3 lunches/wk · ${days * 2} portions (${days}× ${s.partner_name} + ${days}× ${s.user_name})`;
  }
  if (state.grocery) {
    document.getElementById("badge-grocery").textContent =
      `${state.grocery.checked_count}/${state.grocery.total_items}`;
  }
  document.getElementById("badge-recipes").textContent = String(state.recipes.length);
  document.getElementById("badge-history").textContent = String(state.history.length);
}

function syncControls() {
  const s = state.settings;
  if (!s) return;
  document.getElementById("ctl-all-veggie").checked = Boolean(s.all_veggie_week);
  document.getElementById("ctl-lunch-time").checked = Number(s.max_lunch_prep_min) <= 45 && Number(s.max_lunch_prep_min) > 0;
  document.getElementById("ctl-packable").checked = Boolean(s.packable_only);
  document.getElementById("ctl-steak-mode").value = s.steak_night_mode || "auto";
  document.getElementById("ctl-new-mix").value = String(s.new_recipes_per_week ?? 1);
  document.getElementById("ctl-rating-filter").value = String(s.exclude_max_rating ?? 2);

  // Update compact active-filter summary shown on the collapsed Filters button
  const tags = [];
  if (s.all_veggie_week) tags.push("All-Veggie");
  if (Number(s.max_lunch_prep_min) <= 45 && Number(s.max_lunch_prep_min) > 0) tags.push("≤45m");
  if (s.packable_only) tags.push("Packable");
  if (s.steak_night_mode === "force") tags.push("Steak Night");
  else if (s.steak_night_mode === "off") tags.push("No Steak");
  const ex = Number(s.exclude_max_rating ?? 2);
  if (ex > 0) tags.push(`Hide ≤${ex}★`);
  const summaryEl = document.getElementById("active-filters-summary");
  if (summaryEl) {
    summaryEl.textContent = tags.length ? tags.join(" · ") : "Default";
  }
}

// -------------------- Tab 1: This Week --------------------
function renderWeek() {
  const week = state.week;
  const s = state.settings;
  if (!week || !s) return;

  const sum = week.summary;

  document.getElementById("week-summary").innerHTML = `
    <span><strong>${sum.total_lunches} lunches</strong> (${(s.days_per_dish || 2) * 2} portions/dish)</span>
    <span class="dot">·</span>
    <span>${esc(sum.unique_cuisines.join(", "))}</span>
  `;

  const grid = document.getElementById("week-grid");
  grid.innerHTML = week.slots
    .map((slot) => {
      const r = slot.recipe;
      const ingredientsText = keyIngredientsSummary(r, 6);
      const steakTag = r.steak_night ? `<span class="dot">·</span><span class="tag-inline tag-accent">🥩 Steak Night</span>` : "";

      return `
        <article class="card meal-card ${r.steak_night ? "steak-card" : ""}">
          <div class="meal-hero" data-action="detail" data-id="${esc(r.id)}" title="Click for ingredients &amp; cooking instructions">
            ${dishImgTag(r, "meal-hero-img", false)}
            <div class="meal-hero-scrim"></div>
            <div class="meal-hero-top">
              <span class="hero-slot-pill ${r.steak_night ? "hero-slot-steak" : ""}">${slot.slot_index + 1} · ${esc(slot.slot_label)}</span>
              <div class="card-top-actions" data-action="noop">
                <button class="hero-action-btn ${slot.locked ? "active" : ""}" data-action="lock" data-slot="${slot.slot_index}" data-locked="${slot.locked ? "1" : "0"}" title="${slot.locked ? "Unlock dish" : "Lock dish when regenerating"}">
                  ${slot.locked ? "🔒" : "🔓"}
                </button>
                <button class="hero-action-btn hero-swap-btn" data-action="swap" data-slot="${slot.slot_index}">⇄ Swap</button>
              </div>
            </div>
          </div>

          <div class="meal-card-body">
            <div class="meal-header-block">
              <h3 class="meal-title clickable-title" data-action="detail" data-id="${esc(r.id)}" title="Click for ingredients &amp; cooking instructions">${esc(r.name)}</h3>
              <p class="meal-meta">
                <span>${r.prep_time_min} min</span>
                <span class="dot">·</span>
                <span>${esc(r.category)}</span>
                ${steakTag}
              </p>
            </div>

            <p class="meal-ingredients">${esc(ingredientsText)}</p>
          </div>

          <div class="meal-card-footer">
            <div class="footer-left">
              ${renderStars(r.id, r.rating, true)}
              ${isDisliked(r.rating) ? `<span class="badge badge-danger">Hidden</span>` : ""}
              <button class="icon-btn icon-btn-subtle ${r.favorite ? "fav-active" : ""}" data-action="fav" data-id="${esc(r.id)}" data-fav="${r.favorite ? "1" : "0"}" title="Toggle favorite">
                ${r.favorite ? "♥" : "♡"}
              </button>
            </div>
            <div class="footer-right">
              <button class="btn btn-primary btn-sm" data-action="detail" data-id="${esc(r.id)}">
                View Recipe
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join("");
}

// -------------------- Tab 2: Grocery List --------------------
function renderGrocery() {
  const g = state.grocery;
  const s = state.settings;
  if (!g || !s) return;

  const days = s.days_per_dish || 2;
  document.getElementById("grocery-subtitle").textContent =
    `${g.dishes.join(" · ")} — scaled for ${days * 2} portions each (${days}× ${s.partner_name} + ${days}× ${s.user_name})`;
  document.getElementById("grocery-progress").textContent =
    `${g.checked_count} / ${g.total_items} checked`;

  const wrap = document.getElementById("grocery-aisles");
  if (!g.aisles.length) {
    wrap.innerHTML = `<div class="card empty-state">All items are already in your pantry! Check the drawer below if you're running low.</div>`;
  } else {
    wrap.innerHTML = g.aisles
      .map(
        (aisle) => `
      <div class="card aisle-card">
        <div class="aisle-title">
          <span>${esc(aisle.aisle)}</span>
          <span class="muted">${aisle.items.length}</span>
        </div>
        <div>
          ${aisle.items
            .map(
              (item) => `
            <div class="grocery-item ${item.checked ? "checked" : ""}">
              <label class="gi-check-wrap">
                <input type="checkbox" data-grocery-key="${esc(item.key)}" ${item.checked ? "checked" : ""} />
                <div class="gi-main">
                  <div>
                    <span class="gi-qty">${esc(fmtQty(item.amount, item.unit))}</span>
                    <span>${esc(item.name)}</span>
                    ${item.person_note ? `<span class="badge badge-accent" style="margin-left:5px">${esc(item.person_note)}</span>` : ""}
                    ${item.from_pantry ? `<span class="badge badge-green" style="margin-left:5px">Restock</span>` : ""}
                  </div>
                  <div class="gi-dishes">${esc(item.dishes.join(" + "))}</div>
                </div>
              </label>
              ${
                item.extra
                  ? `<button type="button" class="icon-btn" style="width:26px;height:26px;font-size:0.75rem" data-remove-extra="${esc(item.key)}" title="Remove">✕</button>`
                  : item.from_pantry
                  ? `<button type="button" class="gi-pantry-btn" data-pantry-unneed="${esc(item.canonical)}" title="Move back to Pantry (have enough)">🏠</button>`
                  : `<button type="button" class="gi-pantry-btn" data-pantry-add="${esc(item.canonical)}" title="Always at home (move to Pantry)">🏠</button>`
              }
            </div>
          `
            )
            .join("")}
        </div>
      </div>
    `
      )
      .join("");
  }

  const pantryWrap = document.getElementById("grocery-pantry");
  if (!pantryWrap) return;
  const pItems = g.pantry_items || [];
  if (!pItems.length) {
    pantryWrap.innerHTML = "";
    return;
  }
  const wasOpen = Boolean(document.getElementById("pantry-drawer-details")?.open || state.pantryDrawerOpen);
  pantryWrap.innerHTML = `
    <details class="card pantry-drawer" id="pantry-drawer-details" ${wasOpen ? "open" : ""}>
      <summary class="pantry-drawer-summary">
        <span class="pantry-drawer-title">
          <span class="pantry-drawer-chev">▶</span>
          <span>🏠 At Home (${pItems.length} ${pItems.length === 1 ? "staple" : "staples"} — check if low)</span>
        </span>
        <button type="button" class="btn btn-ghost btn-sm" data-open-pantry-settings="1">Manage</button>
      </summary>
      <div class="pantry-drawer-list">
        ${pItems
          .map(
            (item) => `
          <div class="pantry-row">
            <div class="gi-main">
              <div>
                <span class="gi-qty">${esc(fmtQty(item.amount, item.unit))}</span>
                <span>${esc(item.name)}</span>
              </div>
              <div class="gi-dishes">${esc(item.dishes.join(" + "))}</div>
            </div>
            <div class="pantry-row-actions">
              <button type="button" class="btn btn-secondary btn-sm" data-pantry-need="${esc(item.canonical)}">+ Need</button>
              <button type="button" class="icon-btn" style="width:28px;height:28px;font-size:0.75rem" data-pantry-remove="${esc(item.canonical)}" title="Remove from Pantry Staples">✕</button>
            </div>
          </div>`
          )
          .join("")}
      </div>
    </details>
  `;
  const detailsEl = document.getElementById("pantry-drawer-details");
  if (detailsEl) {
    detailsEl.addEventListener("toggle", () => {
      state.pantryDrawerOpen = detailsEl.open;
    });
  }
}

// -------------------- Tab 3: Recipe Book --------------------
function renderRecipes() {
  const s = state.settings;
  if (!s) return;

  const userCount = state.recipes.filter((r) => r.source === "user").length;
  const curatedCount = state.recipes.filter((r) => r.source === "curated").length;
  const customCount = state.recipes.filter((r) => r.source === "custom").length;
  const dislikedCount = state.recipes.filter((r) => isDisliked(r.rating)).length;
  const subEl = document.getElementById("recipes-subtitle");
  if (subEl) {
    subEl.textContent = `${state.recipes.length} recipes total (${userCount} our classics · ${curatedCount} curated healthy & Steak-Night · ${customCount} custom${dislikedCount ? ` · ${dislikedCount} hidden by star rating` : ""})`;
  }

  const q = document.getElementById("recipe-search").value.trim().toLowerCase();
  const mainF = document.getElementById("filter-main").value;
  const carbF = document.getElementById("filter-carb").value;
  const srcF = document.getElementById("filter-source").value;
  const ratingF = document.getElementById("filter-rating").value;
  const sortBy = document.getElementById("filter-sort").value;
  const fastOnly = document.getElementById("filter-fast").checked;
  const packOnly = document.getElementById("filter-packable").checked;
  const favOnly = document.getElementById("filter-fav").checked;

  const filtered = state.recipes.filter((r) => {
    if (mainF && r.main !== mainF) return false;
    if (carbF && r.carbs !== carbF) return false;
    if (srcF && r.source !== srcF) return false;
    if (fastOnly && r.prep_time_min > 45) return false;
    if (packOnly && r.packability === "fresh_best") return false;
    if (favOnly && !r.favorite) return false;
    const rt = Number(r.rating || 0);
    if (ratingF === "hide_disliked" && isDisliked(rt)) return false;
    if (ratingF === "4plus" && rt < 4) return false;
    if (ratingF === "5only" && rt !== 5) return false;
    if (ratingF === "unrated" && rt !== 0) return false;
    if (ratingF === "disliked" && !(rt > 0 && rt <= 2)) return false;
    if (q) {
      const hay = [
        r.name,
        r.category,
        r.main,
        r.carbs,
        ...(r.ingredients || []).map((i) => i.name),
      ]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortBy === "rating") {
      return (b.rating || 0) - (a.rating || 0) || b.health_score - a.health_score;
    }
    if (sortBy === "fiber") {
      return (b.partner_macros?.fiber_g || 0) - (a.partner_macros?.fiber_g || 0);
    }
    if (sortBy === "fast") {
      return a.prep_time_min - b.prep_time_min;
    }
    if (sortBy === "alpha") {
      return a.name.localeCompare(b.name);
    }
    // recommended: hide dislikes to bottom, boost favorites/high-rated/health
    const aScore = (isDisliked(a.rating) ? -50 : 0) + (a.rating || 0) * 2 + (a.favorite ? 3 : 0) + a.health_score;
    const bScore = (isDisliked(b.rating) ? -50 : 0) + (b.rating || 0) * 2 + (b.favorite ? 3 : 0) + b.health_score;
    return bScore - aScore;
  });

  document.getElementById("recipe-count").textContent =
    `Showing ${filtered.length} of ${state.recipes.length} recipes`;

  const grid = document.getElementById("recipe-grid");
  if (!filtered.length) {
    grid.innerHTML = `<div class="card empty-state">No recipes match those filters.</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((r) => {
      const pm = r.partner_macros;
      const um = r.user_macros;
      const disliked = isDisliked(r.rating);

      return `
        <div class="card recipe-card ${disliked ? "disliked-card" : ""}">
          <div class="recipe-thumb-wrap" data-action="detail" data-id="${esc(r.id)}">
            ${dishImgTag(r, "recipe-thumb-img", true)}
            <button class="hero-action-btn recipe-fav-float ${r.favorite ? "fav-active" : ""}" data-action="fav" data-id="${esc(r.id)}" data-fav="${r.favorite ? "1" : "0"}" title="Toggle favorite">
              ${r.favorite ? "♥" : "♡"}
            </button>
          </div>
          <div class="recipe-card-inner">
          <div class="recipe-card-head">
            <div>
              <div class="recipe-card-title clickable-title" data-action="detail" data-id="${esc(r.id)}">${esc(r.name)}</div>
              <div class="muted" style="font-size:0.79rem;margin-top:2px">
                ${esc(r.category)} · ${esc(r.main)} · ${esc(r.carbs)} · Health ${r.health_score}/10
              </div>
            </div>
          </div>

          <div class="badge-row">
            ${sourceBadge(r)}
            <span class="badge ${r.prep_time_min > 45 ? "badge-warn" : ""}">⏱ ${r.prep_time_min}m</span>
            ${packBadge(r.packability)}
            ${disliked ? `<span class="badge badge-danger">Hidden (${r.rating}★)</span>` : ""}
            ${r.last_cooked ? `<span class="badge">Last: ${esc(r.last_cooked)}</span>` : ""}
          </div>

          <div class="recipe-macros-line">
            <span><strong>${pm.protein_g}g</strong> protein · <strong>${pm.fiber_g}g</strong> fiber</span>
            <span class="muted">${esc(keyIngredientsSummary(r, 3))}</span>
          </div>

          <div class="recipe-actions">
            ${renderStars(r.id, r.rating)}
            <div class="control-group" style="gap:5px">
              <button class="btn btn-secondary btn-sm" data-action="detail" data-id="${esc(r.id)}">Cook</button>
              <button class="btn btn-ghost btn-sm" data-action="edit-recipe" data-id="${esc(r.id)}">Edit</button>
              <select class="btn-sm" data-assign-recipe="${esc(r.id)}" style="padding:5px 6px;font-size:0.78rem">
                <option value="">+ Week…</option>
                <option value="0">Slot 1</option>
                <option value="1">Slot 2</option>
                <option value="2">Slot 3</option>
              </select>
            </div>
          </div>
          </div>
        </div>
      `;
    })
    .join("");
}

// -------------------- Tab 4: History --------------------
function renderHistory() {
  const s = state.settings;
  if (s) {
    document.getElementById("history-subtitle").textContent =
      `Recommender avoids repeating dishes cooked in the last ${s.repeat_cooldown_weeks} logged weeks.`;
  }
  const wrap = document.getElementById("history-list");
  if (!state.history.length) {
    wrap.innerHTML = `
      <div class="card empty-state">
        <p><strong>No weeks logged yet!</strong></p>
        <p style="margin-top:6px">When you're happy with your 3 weekly lunches, click <strong>"✓ Log Week to History"</strong> on the This Week tab so they won't repeat too soon.</p>
      </div>
    `;
    return;
  }

  const byId = Object.fromEntries(state.recipes.map((r) => [r.id, r]));
  wrap.innerHTML = state.history
    .map(
      (h, idx) => `
      <div class="card history-card">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <strong>${esc(h.label || h.date)}</strong>
            <span class="muted">${esc(h.date)}</span>
            ${idx < (s?.repeat_cooldown_weeks ?? 4) ? `<span class="badge badge-warn">In repeat cooldown</span>` : ""}
            ${h.steak_night ? `<span class="badge badge-accent">🥩 Steak Night</span>` : ""}
            ${h.all_veggie ? `<span class="badge badge-green">🌿 All Veggie</span>` : ""}
          </div>
          <div class="history-dishes">
            ${(h.recipe_ids || [])
              .map((rid, i) => {
                const name = (h.recipe_names || [])[i] || byId[rid]?.name || rid;
                const rec = byId[rid];
                return `<span class="history-dish-pill">
                  <span>${esc(name)}</span>
                  ${rec ? renderStars(rec.id, rec.rating, true) : ""}
                </span>`;
              })
              .join("")}
          </div>
          ${h.notes ? `<div class="muted" style="margin-top:6px">${esc(h.notes)}</div>` : ""}
        </div>
        <div class="control-group" style="gap:6px">
          <button class="btn btn-secondary btn-sm" data-history-load="${esc(h.id)}">↺ Load Week</button>
          <button class="btn btn-ghost btn-sm" data-history-del="${esc(h.id)}">Delete</button>
        </div>
      </div>
    `
    )
    .join("");
}

// -------------------- Tab 5: Settings --------------------
function syncSettingsForm() {
  const s = state.settings;
  if (!s) return;
  document.getElementById("set-partner-name").value = s.partner_name;
  document.getElementById("set-partner-kcal").value = s.partner_target.kcal;
  document.getElementById("set-partner-protein").value = s.partner_target.protein_g;
  document.getElementById("set-partner-fiber").value = s.partner_target.fiber_g;

  document.getElementById("set-user-name").value = s.user_name;
  document.getElementById("set-user-kcal").value = s.user_target.kcal;
  document.getElementById("set-user-protein").value = s.user_target.protein_g;
  document.getElementById("set-user-fiber").value = s.user_target.fiber_g;

  document.getElementById("set-days-per-dish").value = s.days_per_dish;
  document.getElementById("set-max-prep").value = s.max_lunch_prep_min;
  document.getElementById("set-cooldown").value = s.repeat_cooldown_weeks;
  document.getElementById("set-health-prio").value = s.health_priority || "high";
  document.getElementById("set-exclude-rating").value = String(s.exclude_max_rating ?? 2);
  renderPantryManager();
}

function titleCase(str) {
  return String(str || "").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function renderPantryManager() {
  const wrap = document.getElementById("pantry-chips");
  if (!wrap || !state.settings) return;
  const staples = [...new Set((state.settings.pantry_staples || []).map((x) => String(x || "").trim().toLowerCase()).filter(Boolean))].sort();
  if (!staples.length) {
    wrap.innerHTML = `<span class="muted" style="font-size:0.84rem">No staples set yet — add items above or tap 🏠 on any grocery item.</span>`;
  } else {
    wrap.innerHTML = staples
      .map(
        (name) => `
      <span class="pantry-chip">
        <span>${esc(titleCase(name))}</span>
        <button type="button" class="pantry-chip-del" data-pantry-remove="${esc(name)}" aria-label="Remove ${esc(name)}">✕</button>
      </span>`
      )
      .join("");
  }

  const dl = document.getElementById("pantry-suggestions");
  if (dl) {
    const stapleSet = new Set(staples);
    const catalogNames = new Set();
    for (const r of state.recipes) {
      for (const ing of r.ingredients || []) {
        const norm = String(ing.name || "").trim().toLowerCase();
        if (norm && !stapleSet.has(norm)) catalogNames.add(norm);
      }
    }
    dl.innerHTML = [...catalogNames]
      .sort()
      .map((n) => `<option value="${esc(titleCase(n))}"></option>`)
      .join("");
  }
}

// -------------------- Modals --------------------
function openModal(id) {
  document.getElementById(id).classList.remove("hidden");
}

function closeModal(id) {
  document.getElementById(id).classList.add("hidden");
}

function renderPlateSummaryCard(r, pt) {
  const pm = pt.partner_macros;
  const um = pt.user_macros;
  const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : "");

  const sepCarbs = (pt.ingredients || []).filter(
    (i) => i.role === "carb" && i.plate_separately && (i.partner_per_lunch > 0 || i.user_per_lunch > 0)
  );
  const carbRows = sepCarbs
    .map((i) => {
      const pVal =
        i.is_dry_grain && i.partner_cooked
          ? `${fmtQty(i.partner_cooked, "g")} cooked`
          : fmtQty(i.partner_per_lunch, i.unit);
      const uVal =
        i.is_dry_grain && i.user_cooked
          ? `${fmtQty(i.user_cooked, "g")} cooked`
          : fmtQty(i.user_per_lunch, i.unit);
      const drySub = i.is_dry_grain
        ? `<span class="plate-sub">${esc(fmtQty(i.cook_total, i.unit))} dry (${pt.total_portions}×)</span>`
        : `<span class="plate-sub">${esc(fmtQty(i.cook_total, i.unit))} total (${pt.total_portions}×)</span>`;
      return `
        <div class="plate-row">
          <div class="plate-label">${esc(cap(i.name))}${drySub}</div>
          <div class="plate-val partner">${esc(pVal)}</div>
          <div class="plate-val user">${esc(uVal)}</div>
        </div>`;
    })
    .join("");

  let splitProteinRow = "";
  if (r.steak_night) {
    const pProt = (pt.ingredients || []).find((i) => i.for_person === "partner");
    const uProt = (pt.ingredients || []).find((i) => i.for_person === "user");
    if (pProt || uProt) {
      const pTxt = pProt ? `${fmtQty(pProt.partner_per_lunch, pProt.unit)} ${pProt.name}` : "—";
      const uTxt = uProt ? `${fmtQty(uProt.user_per_lunch, uProt.unit)} ${uProt.name}` : "—";
      splitProteinRow = `
        <div class="plate-row">
          <div class="plate-label">Protein</div>
          <div class="plate-val partner">${esc(pTxt)}</div>
          <div class="plate-val user">${esc(uTxt)}</div>
        </div>`;
    }
  }

  return `
    <div class="plate-summary-card">
      <div class="plate-row plate-row-head">
        <div class="plate-label">Per lunch</div>
        <div class="plate-col-title partner">${esc(pt.partner_name)}</div>
        <div class="plate-col-title user">${esc(pt.user_name)}</div>
      </div>
      <div class="plate-row plate-row-kcal">
        <div class="plate-label">Calories</div>
        <div class="plate-val plate-kcal partner">${pm.kcal} kcal</div>
        <div class="plate-val plate-kcal user">${um.kcal} kcal</div>
      </div>
      <div class="plate-row">
        <div class="plate-label">Pot split</div>
        <div class="plate-val partner">~${pt.pot_split.partner_pct}%</div>
        <div class="plate-val user">~${pt.pot_split.user_pct}%</div>
      </div>
      ${carbRows}
      ${splitProteinRow}
      <button type="button" class="plate-copy-btn" data-copy-partner-lunch="${esc(r.id)}">
        📋 Copy ${esc(pt.partner_name)}'s lunch (${pm.kcal} kcal)
      </button>
    </div>
  `;
}

async function openRecipeDetail(recipeId) {
  try {
    const data = await api(`/api/recipes/${encodeURIComponent(recipeId)}`);
    const r = data.recipe;
    const pt = data.portions;

    document.getElementById("detail-badges").innerHTML = `
      ${sourceBadge(r)}
      <span class="badge">⏱ ${r.prep_time_min} min</span>
      <span class="badge">${esc(r.category)}</span>
      ${r.equipment?.length ? `<span class="badge">🍳 ${esc(r.equipment.join(", "))}</span>` : ""}
    `;
    document.getElementById("detail-title").textContent = r.name;

    const ingRows = pt.ingredients
      .map((i) => {
        const tag =
          i.for_person === "partner"
            ? `<span class="badge badge-partner">${esc(pt.partner_name)} only</span>`
            : i.for_person === "user"
            ? `<span class="badge badge-user">${esc(pt.user_name)} only</span>`
            : "";
        const totCell = i.is_dry_grain && i.cook_total_cooked
          ? `${esc(fmtQty(i.cook_total, i.unit))} dry <span class="qty-sub">(~${esc(fmtQty(i.cook_total_cooked, "g"))} cooked)</span>`
          : esc(fmtQty(i.cook_total, i.unit));
        return `
          <tr>
            <td><strong>${esc(i.name)}</strong> ${tag}</td>
            <td class="col-total">${totCell}</td>
          </tr>
        `;
      })
      .join("");

    const tweaksHtml = r.healthy_tweaks?.length
      ? `<div class="callout callout-green">
           <strong>🌿 Healthy Fiber & Protein Tweaks</strong>
           <ul>${r.healthy_tweaks.map((t) => `<li>${esc(t)}</li>`).join("")}</ul>
         </div>`
      : "";

    const stepsHtml = r.steps?.length
      ? `<div class="cook-steps-box">
           <h3 class="section-heading">👨‍🍳 Cooking Instructions</h3>
           <ol class="cook-steps-list">
             ${r.steps
               .map(
                 (st, i) => `
               <li class="cook-step-item">
                 <label>
                   <input type="checkbox" class="step-check" />
                   <span class="step-num">${i + 1}</span>
                   <span class="step-text">${esc(st)}</span>
                 </label>
               </li>`
               )
               .join("")}
           </ol>
         </div>`
      : "";

    document.getElementById("detail-body").innerHTML = `
      <div class="detail-hero-wrap">
        <div id="detail-hero-img-slot">${dishImgTag(r, "detail-hero-img", false)}</div>
        <div class="detail-photo-actions">
          <label class="hero-action-btn" title="Upload your own photo from device or phone">
            📷 Upload Photo
            <input type="file" id="detail-photo-file" accept="image/jpeg,image/png,image/webp" data-photo-recipe="${esc(r.id)}" hidden />
          </label>
          <button type="button" class="hero-action-btn" data-photo-url-btn="${esc(r.id)}">🔗 Photo URL</button>
          ${r.image && r.image.startsWith("/uploads/") ? `<button type="button" class="hero-action-btn" data-photo-reset="${esc(r.id)}">↺ Default</button>` : ""}
        </div>
      </div>

      <div id="detail-rating-wrap">${renderStars(r.id, r.rating)}</div>

      ${renderPlateSummaryCard(r, pt)}

      <div>
        <h3 class="section-heading">⚖️ Ingredients (${pt.total_portions} portions · ${pt.days_per_dish} days)</h3>
        <table class="portion-table">
          <thead>
            <tr>
              <th>Ingredient</th>
              <th class="col-total-head">Total (${pt.total_portions}×)</th>
            </tr>
          </thead>
          <tbody>${ingRows}</tbody>
        </table>
      </div>

      ${stepsHtml}

      ${tweaksHtml}

      <div class="modal-footer">
        ${r.url ? `<a class="btn btn-secondary" href="${esc(r.url)}" target="_blank" rel="noopener">Open Original Recipe Link ↗</a>` : ""}
        <button class="btn btn-primary modal-close" data-close="modal-detail">Done</button>
      </div>
    `;
    openModal("modal-detail");
  } catch (err) {
    showToast(err.message);
  }
}

async function openSwapModal(slotIndex) {
  try {
    const data = await api("/api/week/swap-options", {
      method: "POST",
      body: JSON.stringify({ slot_index: slotIndex }),
    });
    state.swapContext = data;
    document.getElementById("swap-title").textContent = `Swap Lunch #${slotIndex + 1}`;
    document.getElementById("swap-search").value = "";
    renderSwapCandidates("");
    openModal("modal-swap");
  } catch (err) {
    showToast(err.message);
  }
}

function renderSwapCandidates(query) {
  const ctx = state.swapContext;
  if (!ctx) return;
  const s = state.settings;
  const q = query.trim().toLowerCase();

  let list = [];
  if (q) {
    // Allow searching across the entire recipe book
    list = state.recipes
      .filter((r) => {
        const hay = `${r.name} ${r.category} ${r.main} ${r.carbs}`.toLowerCase();
        return hay.includes(q);
      })
      .slice(0, 20)
      .map((r) => ({
        recipe: r,
        reasons: [r.category, r.carbs],
        partner_macros: r.partner_macros,
        user_macros: r.user_macros,
        recently_cooked_weeks_ago: null,
      }));
  } else {
    list = ctx.candidates;
  }

  const wrap = document.getElementById("swap-list");
  if (!list.length) {
    wrap.innerHTML = `<div class="empty-state">No matching recipes found.</div>`;
    return;
  }

  wrap.innerHTML = list
    .map(
      (c) => `
      <div class="swap-row">
        <div class="swap-row-main">
          ${dishImgTag(c.recipe, "swap-thumb", true)}
          <div>
            <div style="font-weight:700">${esc(c.recipe.name)}</div>
            <div class="badge-row" style="margin-top:4px">
              ${sourceBadge(c.recipe)}
              <span class="badge">⏱ ${c.recipe.prep_time_min}m</span>
              <span class="badge">${esc(c.recipe.category)}</span>
              ${c.recipe.carbs !== "None" ? `<span class="badge">${esc(c.recipe.carbs)}</span>` : ""}
              ${c.recently_cooked_weeks_ago ? `<span class="badge badge-warn">Cooked ${c.recently_cooked_weeks_ago}w ago</span>` : ""}
            </div>
            <div class="muted" style="font-size:0.78rem;margin-top:4px">
              ${c.partner_macros.protein_g}g protein · ${c.partner_macros.fiber_g}g fiber · ${esc(packLabel(c.recipe.packability))}
            </div>
          </div>
        </div>
        <button class="btn btn-primary btn-sm" data-choose-swap="${esc(c.recipe.id)}">Choose</button>
      </div>
    `
    )
    .join("");
}

function openRecipeForm(recipe = null) {
  document.getElementById("recipe-form-title").textContent = recipe ? "Edit Recipe" : "Add New Recipe";
  document.getElementById("rf-id").value = recipe ? recipe.id : "";
  document.getElementById("rf-name").value = recipe ? recipe.name : "";
  document.getElementById("rf-url").value = recipe ? recipe.url || "" : "";
  document.getElementById("rf-image").value = recipe ? recipe.image || "" : "";
  document.getElementById("rf-main").value = recipe ? recipe.main : "chicken";
  document.getElementById("rf-carbs").value = recipe ? recipe.carbs : "Rice";
  document.getElementById("rf-category").value = recipe ? recipe.category : "Mediterranean";
  document.getElementById("rf-prep").value = recipe ? recipe.prep_time_min : 30;
  document.getElementById("rf-packability").value = recipe ? recipe.packability : "excellent";
  document.getElementById("rf-health").value = recipe ? recipe.health_score : 8;
  document.getElementById("rf-steak").checked = Boolean(recipe?.steak_night);
  document.getElementById("rf-booster").value = recipe ? recipe.user_booster || "" : "";
  document.getElementById("rf-steps").value = recipe ? (recipe.steps || []).join("\n") : "";
  document.getElementById("rf-tweaks").value = recipe ? (recipe.healthy_tweaks || []).join("\n") : "";
  document.getElementById("rf-ingredients").value = recipe
    ? (recipe.ingredients || [])
        .map((i) => {
          const tag = i.for_person && i.for_person !== "both" ? ` [${i.for_person}]` : "";
          return `${i.amount}${i.unit} ${i.name}${tag}`;
        })
        .join("\n")
    : "";
  openModal("modal-recipe-form");
}

// -------------------- Actions --------------------
async function regenerateWithControls() {
  try {
    const payload = {
      all_veggie_week: document.getElementById("ctl-all-veggie").checked,
      max_lunch_prep_min: document.getElementById("ctl-lunch-time").checked ? 45 : 180,
      packable_only: document.getElementById("ctl-packable").checked,
      steak_night_mode: document.getElementById("ctl-steak-mode").value,
      new_recipes_per_week: Number(document.getElementById("ctl-new-mix").value),
      exclude_max_rating: Number(document.getElementById("ctl-rating-filter").value),
      avoid_current: true,
    };
    const data = await api("/api/week/generate", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    state.week = data.week;
    state.grocery = data.grocery;
    state.settings = data.settings;
    renderAll();
    showToast("Fresh 3-lunch week generated!");
  } catch (err) {
    showToast(err.message);
  }
}

function copyGroceryToClipboard() {
  if (!state.grocery) return;
  const lines = [`🛒 LunchCraft Weekly Grocery List (${state.grocery.dishes.join(", ")})`, ""];
  for (const aisle of state.grocery.aisles) {
    const unchecked = aisle.items.filter((i) => !i.checked);
    if (!unchecked.length) continue;
    lines.push(`## ${aisle.aisle}`);
    for (const i of unchecked) {
      const note = i.person_note ? ` ${i.person_note}` : "";
      lines.push(`- [ ] ${fmtQty(i.amount, i.unit)} ${i.name}${note}`);
    }
    lines.push("");
  }
  const text = lines.join("\n").trim();
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast("Unchecked grocery list copied!"));
  } else {
    prompt("Copy your grocery list:", text);
  }
}

// -------------------- Event Listeners --------------------
function bindEvents() {
  // Tabs
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => {
      const target = btn.dataset.tab;
      state.activeTab = target;
      document.querySelectorAll(".nav-tab").forEach((b) => {
        b.classList.toggle("active", b.dataset.tab === target);
        b.setAttribute("aria-selected", b.dataset.tab === target ? "true" : "false");
      });
      document.querySelectorAll(".tab-panel").forEach((p) => {
        p.classList.toggle("active", p.id === `tab-${target}`);
      });
    });
  });

  // Week controls & Filters drawer toggle
  document.getElementById("btn-regenerate").addEventListener("click", regenerateWithControls);
  document.getElementById("btn-toggle-filters").addEventListener("click", () => {
    const drawer = document.getElementById("filters-drawer");
    const btn = document.getElementById("btn-toggle-filters");
    const isHidden = drawer.classList.toggle("hidden");
    btn.setAttribute("aria-expanded", isHidden ? "false" : "true");
    btn.classList.toggle("is-open", !isHidden);
  });
  ["ctl-all-veggie", "ctl-lunch-time", "ctl-packable", "ctl-steak-mode", "ctl-new-mix", "ctl-rating-filter"].forEach((id) => {
    document.getElementById(id).addEventListener("change", regenerateWithControls);
  });

  document.getElementById("btn-commit-week").addEventListener("click", async () => {
    const notes = prompt("Optional note for this week (leave blank or Cancel to abort):", "");
    if (notes === null) return;
    try {
      const data = await api("/api/week/commit", {
        method: "POST",
        body: JSON.stringify({ notes }),
      });
      state.history = data.history;
      state.recipes = data.recipes;
      renderAll();
      showToast("Week logged to History (cooldown active)!");
    } catch (err) {
      showToast(err.message);
    }
  });

  // Grocery actions
  document.getElementById("btn-copy-grocery").addEventListener("click", copyGroceryToClipboard);
  document.getElementById("btn-reset-grocery").addEventListener("click", async () => {
    const data = await api("/api/grocery/check", {
      method: "POST",
      body: JSON.stringify({ reset: true }),
    });
    state.grocery = data.grocery;
    renderAll();
    showToast("Grocery checks reset");
  });

  document.getElementById("form-extra-grocery").addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = document.getElementById("extra-name").value.trim();
    if (!name) return;
    const data = await api("/api/grocery/extra", {
      method: "POST",
      body: JSON.stringify({
        action: "add",
        name,
        amount: Number(document.getElementById("extra-amount").value) || 1,
        unit: document.getElementById("extra-unit").value,
        aisle: document.getElementById("extra-aisle").value,
      }),
    });
    state.grocery = data.grocery;
    document.getElementById("extra-name").value = "";
    renderAll();
    showToast(`Added ${name} to grocery list`);
  });

  // Recipe book filters
  ["recipe-search", "filter-main", "filter-carb", "filter-source", "filter-rating", "filter-sort", "filter-fast", "filter-packable", "filter-fav"].forEach(
    (id) => {
      const ev = id === "recipe-search" ? "input" : "change";
      document.getElementById(id).addEventListener(ev, renderRecipes);
    }
  );

  document.getElementById("btn-add-recipe").addEventListener("click", () => openRecipeForm(null));

  document.getElementById("form-recipe").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const payload = {
        id: document.getElementById("rf-id").value || undefined,
        name: document.getElementById("rf-name").value.trim(),
        url: document.getElementById("rf-url").value.trim(),
        image: document.getElementById("rf-image").value.trim(),
        main: document.getElementById("rf-main").value,
        carbs: document.getElementById("rf-carbs").value,
        category: document.getElementById("rf-category").value.trim(),
        prep_time_min: Number(document.getElementById("rf-prep").value) || 30,
        packability: document.getElementById("rf-packability").value,
        health_score: Number(document.getElementById("rf-health").value) || 8,
        steak_night: document.getElementById("rf-steak").checked,
        packability_tip: "Pack in an airtight container.",
        user_booster: document.getElementById("rf-booster").value.trim(),
        steps: document
          .getElementById("rf-steps")
          .value.split("\n")
          .map((x) => x.trim())
          .filter(Boolean),
        healthy_tweaks: document
          .getElementById("rf-tweaks")
          .value.split("\n")
          .map((x) => x.trim())
          .filter(Boolean),
        ingredients: document.getElementById("rf-ingredients").value,
      };
      const data = await api("/api/recipes", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      state.recipes = data.recipes;
      state.week = data.week;
      state.grocery = data.grocery;
      closeModal("modal-recipe-form");
      renderAll();
      showToast(`Saved "${data.recipe.name}"`);
    } catch (err) {
      showToast(err.message);
    }
  });

  // Swap modal search
  document.getElementById("swap-search").addEventListener("input", (e) => {
    renderSwapCandidates(e.target.value);
  });

  // Settings form
  document.getElementById("form-settings").addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const payload = {
        partner_name: document.getElementById("set-partner-name").value.trim() || "Cristina",
        user_name: document.getElementById("set-user-name").value.trim() || "Phil",
        partner_target: {
          kcal: Number(document.getElementById("set-partner-kcal").value),
          protein_g: Number(document.getElementById("set-partner-protein").value),
          fiber_g: Number(document.getElementById("set-partner-fiber").value),
        },
        user_target: {
          kcal: Number(document.getElementById("set-user-kcal").value),
          protein_g: Number(document.getElementById("set-user-protein").value),
          fiber_g: Number(document.getElementById("set-user-fiber").value),
        },
        days_per_dish: Number(document.getElementById("set-days-per-dish").value) || 2,
        max_lunch_prep_min: Number(document.getElementById("set-max-prep").value) || 45,
        repeat_cooldown_weeks: Number(document.getElementById("set-cooldown").value) || 4,
        health_priority: document.getElementById("set-health-prio").value,
        exclude_max_rating: Number(document.getElementById("set-exclude-rating").value),
      };
      const data = await api("/api/settings", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      state.settings = data.settings;
      state.week = data.week;
      state.grocery = data.grocery;
      state.recipes = data.recipes;
      renderAll();
      showToast("Settings saved & all portions recalculated!");
    } catch (err) {
      showToast(err.message);
    }
  });

  document.getElementById("btn-reset-settings").addEventListener("click", async () => {
    const data = await api("/api/settings/reset", { method: "POST", body: "{}" });
    state.settings = data.settings;
    state.week = data.week;
    state.grocery = data.grocery;
    state.recipes = data.recipes;
    renderAll();
    showToast("Settings reset to defaults");
  });

  document.getElementById("form-add-pantry").addEventListener("submit", async (e) => {
    e.preventDefault();
    const input = document.getElementById("pantry-add-input");
    const name = input.value.trim();
    if (!name) return;
    const data = await api("/api/grocery/pantry", {
      method: "POST",
      body: JSON.stringify({ action: "add_staple", name }),
    });
    state.settings = data.settings;
    state.grocery = data.grocery;
    input.value = "";
    renderAll();
    showToast(`Added ${titleCase(name)} to Pantry Staples`);
  });

  document.getElementById("btn-reset-pantry").addEventListener("click", async () => {
    const data = await api("/api/grocery/pantry", {
      method: "POST",
      body: JSON.stringify({ action: "reset_defaults" }),
    });
    state.settings = data.settings;
    state.grocery = data.grocery;
    renderAll();
    showToast("Pantry staples reset to defaults");
  });

  // Delegated click & change handlers
  document.addEventListener("click", async (e) => {
    const closeBtn = e.target.closest("[data-close]");
    if (closeBtn) {
      closeModal(closeBtn.dataset.close);
      return;
    }
    if (e.target.classList.contains("modal-backdrop")) {
      e.target.classList.add("hidden");
      return;
    }

    const actionEl = e.target.closest("[data-action]");
    if (actionEl) {
      const act = actionEl.dataset.action;
      if (act === "detail") {
        openRecipeDetail(actionEl.dataset.id);
      } else if (act === "swap") {
        openSwapModal(Number(actionEl.dataset.slot));
      } else if (act === "lock") {
        const slot = Number(actionEl.dataset.slot);
        const locked = actionEl.dataset.locked !== "1";
        const data = await api("/api/week/lock", {
          method: "POST",
          body: JSON.stringify({ slot_index: slot, locked }),
        });
        state.week = data.week;
        renderWeek();
      } else if (act === "fav") {
        const id = actionEl.dataset.id;
        const fav = actionEl.dataset.fav !== "1";
        const data = await api(`/api/recipes/${encodeURIComponent(id)}/meta`, {
          method: "POST",
          body: JSON.stringify({ favorite: fav }),
        });
        state.recipes = data.recipes;
        state.week = data.week;
        renderAll();
      } else if (act === "edit-recipe") {
        const recipe = state.recipes.find((r) => r.id === actionEl.dataset.id);
        if (recipe) openRecipeForm(recipe);
      }
      return;
    }

    const swapChoice = e.target.closest("[data-choose-swap]");
    if (swapChoice && state.swapContext) {
      const data = await api("/api/week/set-slot", {
        method: "POST",
        body: JSON.stringify({
          slot_index: state.swapContext.slot_index,
          recipe_id: swapChoice.dataset.chooseSwap,
        }),
      });
      state.week = data.week;
      state.grocery = data.grocery;
      closeModal("modal-swap");
      renderAll();
      showToast("Dish swapped & grocery list updated!");
      return;
    }

    const starBtn = e.target.closest("[data-rate-id]");
    if (starBtn) {
      const id = starBtn.dataset.rateId;
      const clicked = Number(starBtn.dataset.rating);
      const current = Number(starBtn.dataset.currentRating || 0);
      const rating = clicked === current ? 0 : clicked;
      const data = await api(`/api/recipes/${encodeURIComponent(id)}/meta`, {
        method: "POST",
        body: JSON.stringify({ rating }),
      });
      state.recipes = data.recipes;
      state.week = data.week;
      renderAll();
      // If Detail modal is currently open for this recipe, refresh its rating bar
      const detailWrap = document.getElementById("detail-rating-wrap");
      if (detailWrap && !document.getElementById("modal-detail").classList.contains("hidden")) {
        detailWrap.innerHTML = renderStars(id, rating);
      }
      if (rating === 0) {
        showToast("Rating cleared (Unrated)");
      } else if (isDisliked(rating)) {
        showToast(`Rated ${rating}★ — will be filtered out of future weeks!`);
      } else {
        showToast(`Rated ${rating}★!`);
      }
      return;
    }

    const copyPartnerBtn = e.target.closest("[data-copy-partner-lunch]");
    if (copyPartnerBtn) {
      const r = state.recipes.find((x) => x.id === copyPartnerBtn.dataset.copyPartnerLunch);
      if (r && r.partner_macros) {
        const pName = state.settings?.partner_name || "Cristina";
        const pm = r.partner_macros;
        const summary = `${r.name} (${pName}'s lunch)\n${pm.kcal} kcal · ${pm.protein_g}g protein · ${pm.carbs_g}g carbs · ${pm.fat_g}g fat · ${pm.fiber_g}g fiber`;
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(summary).then(() => showToast(`Copied ${pName}'s lunch (${pm.kcal} kcal)!`));
        } else {
          prompt("Copy lunch macros:", summary);
        }
      }
      return;
    }

    const remExtra = e.target.closest("[data-remove-extra]");
    if (remExtra) {
      const data = await api("/api/grocery/extra", {
        method: "POST",
        body: JSON.stringify({ action: "remove", key: remExtra.dataset.removeExtra }),
      });
      state.grocery = data.grocery;
      renderAll();
      return;
    }

    const openPantrySettings = e.target.closest("[data-open-pantry-settings]");
    if (openPantrySettings) {
      e.preventDefault();
      switchTab("settings");
      const card = document.getElementById("pantry-settings-card");
      if (card) card.scrollIntoView({ behavior: "smooth", block: "start" });
      return;
    }

    const pantryAdd = e.target.closest("[data-pantry-add]");
    if (pantryAdd) {
      const name = pantryAdd.dataset.pantryAdd;
      const data = await api("/api/grocery/pantry", {
        method: "POST",
        body: JSON.stringify({ action: "add_staple", name }),
      });
      state.settings = data.settings;
      state.grocery = data.grocery;
      renderAll();
      showToast(`Moved ${titleCase(name)} to Pantry Staples`);
      return;
    }

    const pantryNeed = e.target.closest("[data-pantry-need]");
    if (pantryNeed) {
      const name = pantryNeed.dataset.pantryNeed;
      const data = await api("/api/grocery/pantry", {
        method: "POST",
        body: JSON.stringify({ action: "need_this_week", name, needed: true }),
      });
      state.settings = data.settings;
      state.grocery = data.grocery;
      renderAll();
      showToast(`Added ${titleCase(name)} to this week's buy list`);
      return;
    }

    const pantryUnneed = e.target.closest("[data-pantry-unneed]");
    if (pantryUnneed) {
      const name = pantryUnneed.dataset.pantryUnneed;
      const data = await api("/api/grocery/pantry", {
        method: "POST",
        body: JSON.stringify({ action: "need_this_week", name, needed: false }),
      });
      state.settings = data.settings;
      state.grocery = data.grocery;
      renderAll();
      showToast(`Tucked ${titleCase(name)} back into Pantry`);
      return;
    }

    const pantryRem = e.target.closest("[data-pantry-remove]");
    if (pantryRem) {
      const name = pantryRem.dataset.pantryRemove;
      const data = await api("/api/grocery/pantry", {
        method: "POST",
        body: JSON.stringify({ action: "remove_staple", name }),
      });
      state.settings = data.settings;
      state.grocery = data.grocery;
      renderAll();
      showToast(`Removed ${titleCase(name)} from Pantry Staples`);
      return;
    }

    const histLoad = e.target.closest("[data-history-load]");
    if (histLoad) {
      const data = await api(`/api/history/${encodeURIComponent(histLoad.dataset.historyLoad)}/load`, {
        method: "POST",
        body: "{}",
      });
      state.week = data.week;
      state.grocery = data.grocery;
      renderAll();
      document.querySelector('.nav-tab[data-tab="week"]').click();
      showToast("Loaded past week into This Week!");
      return;
    }

    const histDel = e.target.closest("[data-history-del]");
    if (histDel) {
      const data = await api(`/api/history/${encodeURIComponent(histDel.dataset.historyDel)}`, {
        method: "DELETE",
      });
      state.history = data.history;
      state.recipes = data.recipes;
      renderAll();
      showToast("Removed history entry");
      return;
    }

    const photoUrlBtn = e.target.closest("[data-photo-url-btn]");
    if (photoUrlBtn) {
      const rid = photoUrlBtn.dataset.photoUrlBtn;
      const url = prompt("Paste an image URL (https://...):", "");
      if (url === null) return;
      try {
        const data = await api(`/api/recipes/${encodeURIComponent(rid)}/photo`, {
          method: "POST",
          body: JSON.stringify({ image_url: url.trim() }),
        });
        state.recipes = data.recipes;
        state.week = data.week;
        renderAll();
        openRecipeDetail(rid);
        showToast("Dish photo updated!");
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const photoResetBtn = e.target.closest("[data-photo-reset]");
    if (photoResetBtn) {
      const rid = photoResetBtn.dataset.photoReset;
      try {
        const data = await api(`/api/recipes/${encodeURIComponent(rid)}/photo`, {
          method: "POST",
          body: JSON.stringify({ reset: true }),
        });
        state.recipes = data.recipes;
        state.week = data.week;
        renderAll();
        openRecipeDetail(rid);
        showToast("Photo reset to default");
      } catch (err) {
        showToast(err.message);
      }
    }
  });

  document.addEventListener("change", async (e) => {
    const photoFile = e.target.closest("#detail-photo-file");
    if (photoFile && photoFile.files && photoFile.files[0]) {
      const rid = photoFile.dataset.photoRecipe;
      const file = photoFile.files[0];
      const reader = new FileReader();
      reader.onload = async () => {
        try {
          const data = await api(`/api/recipes/${encodeURIComponent(rid)}/photo`, {
            method: "POST",
            body: JSON.stringify({ data_url: reader.result }),
          });
          state.recipes = data.recipes;
          state.week = data.week;
          renderAll();
          openRecipeDetail(rid);
          showToast("Uploaded your photo!");
        } catch (err) {
          showToast(err.message);
        }
      };
      reader.readAsDataURL(file);
      return;
    }
    const chk = e.target.closest("[data-grocery-key]");
    if (chk) {
      const data = await api("/api/grocery/check", {
        method: "POST",
        body: JSON.stringify({ key: chk.dataset.groceryKey, checked: chk.checked }),
      });
      state.grocery = data.grocery;
      renderAll();
      return;
    }

    const assignSel = e.target.closest("[data-assign-recipe]");
    if (assignSel && assignSel.value !== "") {
      const slotIndex = Number(assignSel.value);
      const recipeId = assignSel.dataset.assignRecipe;
      const data = await api("/api/week/set-slot", {
        method: "POST",
        body: JSON.stringify({ slot_index: slotIndex, recipe_id: recipeId }),
      });
      state.week = data.week;
      state.grocery = data.grocery;
      assignSel.value = "";
      renderAll();
      showToast(`Assigned to Lunch #${slotIndex + 1}!`);
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
    }
  });
}

// -------------------- Init --------------------
async function init() {
  bindEvents();
  try {
    const data = await api("/api/bootstrap");
    state.settings = data.settings;
    state.week = data.week;
    state.grocery = data.grocery;
    state.recipes = data.recipes;
    state.history = data.history;
    renderAll();
  } catch (err) {
    showToast("Failed to load app: " + err.message);
  }
}

init();
