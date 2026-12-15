/* LunchCraft iPhone PWA Controller (Offline-First + Google Drive Shared Sync) */

const E = window.LunchCraftEngine;
const Sync = window.LunchCraftSync;

const app = {
  seedRecipes: [],
  seedById: {},
  // Synced household state (saved in localStorage + Google Sheet via Apps Script):
  doc: null, // { settings, current_week, history, grocery_checked, grocery_extras, overrides, custom_recipes, updated_at }
  // Derived view models:
  recipes: [],
  week: null,
  grocery: null,
  activeTab: "week",
  swapContext: null,
};

// -------------------- Utilities --------------------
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

function packLabel(p) {
  if (p === "excellent") return "Great work lunch";
  if (p === "good") return "Packs well";
  return "Best fresh";
}

function packBadge(p) {
  if (p === "excellent") return `<span class="badge badge-green">🥡 Great Work Lunch</span>`;
  if (p === "good") return `<span class="badge">🥡 Packs Well</span>`;
  return `<span class="badge badge-warn">🍳 Best Fresh</span>`;
}

function sourceBadge(r) {
  if (r.steak_night) return `<span class="badge badge-accent">🥩 Steak Night</span>`;
  if (r.source === "curated") return `<span class="badge badge-green">✨ Curated</span>`;
  if (r.source === "custom") return `<span class="badge badge-user">✎ Custom</span>`;
  return `<span class="badge">★ Classic</span>`;
}

function dishEmoji(r) {
  if (r.steak_night) return "🥩";
  const map = { chicken: "🍗", vegetarian: "🥗", fish: "🐟", shrimp: "🍤", beef: "🥘", pork: "🍖", "bacon/ham": "🥓", sausage: "🌭" };
  return map[r.main] || "🍽️";
}

function resolveImgSrc(src) {
  if (!src) return "";
  if (src.startsWith("/images/")) return "." + src;
  return src;
}

function dishImgTag(r, cls, lazy = false) {
  const src = resolveImgSrc(r.image || "");
  if (!src) return `<div class="${cls} dish-img-placeholder" aria-hidden="true">${dishEmoji(r)}</div>`;
  const lazyAttr = lazy ? 'loading="lazy" decoding="async"' : 'decoding="async"';
  return `<img class="${cls}" src="${esc(src)}" alt="${esc(r.name)}" ${lazyAttr} onerror="this.outerHTML='<div class=&quot;${cls} dish-img-placeholder&quot;>${dishEmoji(r)}</div>'" />`;
}

function isDisliked(rating) {
  const maxEx = Number(app.doc?.settings?.exclude_max_rating ?? 2);
  return maxEx > 0 && rating > 0 && rating <= maxEx;
}

function renderStars(recipeId, rating, compact = false) {
  const r = Number(rating || 0);
  const bad = isDisliked(r);
  const btns = [1, 2, 3, 4, 5]
    .map((n) => {
      const cls = r >= n ? (bad ? "on disliked" : "on") : "";
      return `<button type="button" class="star-btn ${cls}" data-rate-id="${esc(recipeId)}" data-rating="${n}" data-current-rating="${r}" title="Rate ${n}★">★</button>`;
    })
    .join("");
  if (compact) return `<span class="stars">${btns}</span>`;
  const label = r === 0 ? "Unrated" : bad ? `${r}★ (hidden)` : `${r}★`;
  return `<span class="rating-bar"><span class="stars">${btns}</span><span class="rating-label">${label}</span></span>`;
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
  return picked.map((n, i) => (i === 0 ? n.charAt(0).toUpperCase() + n.slice(1) : n)).join(", ");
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
      parts.push(`${esc(mainCarb.name)}${mainCarb.is_dry_grain ? " (cooked)" : ""}: ${esc(pVal)} / ${esc(uVal)}`);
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

// -------------------- State Derivation & Persistence --------------------
function normalizeDoc(raw) {
  const mergedSettings = {
    ...E.DEFAULT_SETTINGS,
    ...(raw?.settings || {}),
    partner_target: { ...E.DEFAULT_SETTINGS.partner_target, ...(raw?.settings?.partner_target || {}) },
    user_target: { ...E.DEFAULT_SETTINGS.user_target, ...(raw?.settings?.user_target || {}) },
    pantry_staples: Array.isArray(raw?.settings?.pantry_staples)
      ? raw.settings.pantry_staples.map(E.normalizePantryName).filter(Boolean)
      : [...E.DEFAULT_PANTRY_STAPLES],
  };
  if (String(mergedSettings.user_name || "").trim().toLowerCase() === "you") {
    mergedSettings.user_name = "Phil";
  }
  const base = {
    settings: mergedSettings,
    current_week: Array.isArray(raw?.current_week) ? raw.current_week : null,
    history: Array.isArray(raw?.history) ? raw.history : [],
    grocery_checked: Array.isArray(raw?.grocery_checked) ? raw.grocery_checked : [],
    grocery_extras: Array.isArray(raw?.grocery_extras) ? raw.grocery_extras : [],
    grocery_need_this_week: Array.isArray(raw?.grocery_need_this_week) ? raw.grocery_need_this_week : [],
    overrides: raw?.overrides && typeof raw.overrides === "object" ? raw.overrides : {},
    custom_recipes: Array.isArray(raw?.custom_recipes) ? raw.custom_recipes : [],
    deleted_ids: Array.isArray(raw?.deleted_ids) ? raw.deleted_ids : [],
    updated_at: raw?.updated_at || Date.now(),
  };
  return base;
}

function buildEffectiveRecipes() {
  const deleted = new Set(app.doc.deleted_ids || []);
  const overrides = app.doc.overrides || {};
  const list = [];

  for (const seed of app.seedRecipes) {
    if (deleted.has(seed.id)) continue;
    const ov = overrides[seed.id] || {};
    list.push({ ...seed, ...ov, id: seed.id });
  }
  for (const custom of app.doc.custom_recipes || []) {
    if (deleted.has(custom.id)) continue;
    const ov = overrides[custom.id] || {};
    list.push({ ...custom, ...ov });
  }

  // Enrich with last_cooked & live macros
  const lastCooked = {};
  for (const h of app.doc.history || []) {
    for (const rid of h.recipe_ids || []) {
      if (!lastCooked[rid]) lastCooked[rid] = h.date || "";
    }
  }
  return list.map((r) => {
    const dual = E.calculateDualPortions(r, app.doc.settings);
    return {
      ...r,
      partner_macros: dual.partner_macros,
      user_macros: dual.user_macros,
      last_cooked: lastCooked[r.id] || null,
    };
  });
}

function buildSheetOverview() {
  if (!app.week || !app.grocery) return null;
  return {
    updated: new Date().toISOString(),
    dishes: app.week.slots.map((s) => ({
      slot: s.slot_label,
      name: s.recipe.name,
      prep: `${s.recipe.prep_time_min} min`,
      cuisine: s.recipe.category,
    })),
    groceries: app.grocery.aisles.flatMap((a) =>
      a.items.map((i) => ({
        aisle: a.aisle,
        item: `${fmtQty(i.amount, i.unit)} ${i.name}`,
        checked: i.checked,
      }))
    ),
  };
}

function recomputeViews() {
  app.recipes = buildEffectiveRecipes();
  const byId = Object.fromEntries(app.recipes.map((r) => [r.id, r]));
  if (
    !app.doc.current_week ||
    app.doc.current_week.length !== 3 ||
    app.doc.current_week.some((ref) => !byId[ref.recipe_id])
  ) {
    app.doc.current_week = E.generateWeeklyRefs(app.recipes, app.doc.settings, app.doc.history);
  }
  app.week = E.hydrateWeekFromRefs(app.doc.current_week, app.recipes, app.doc.settings);
  const weekRecipes = app.week.slots.map((s) => s.recipe);
  app.grocery = E.buildGroceryList(
    weekRecipes,
    app.doc.settings,
    app.doc.grocery_checked,
    app.doc.grocery_extras,
    app.doc.grocery_need_this_week
  );
}

function commitChange(shouldRender = true) {
  recomputeViews();
  Sync.schedulePush(app.doc, buildSheetOverview());
  if (shouldRender) renderAll();
}

// -------------------- Rendering --------------------
function renderSyncStatus(status) {
  const pill = document.getElementById("btn-sync-pill");
  const txt = document.getElementById("sync-pill-text");
  const badge = document.getElementById("sync-card-badge");
  if (!pill || !txt) return;

  pill.className = `sync-pill sync-${status.state}`;
  if (status.state === "local") {
    txt.textContent = "Connect Drive";
  } else {
    txt.textContent = status.text;
  }
  if (badge) {
    badge.textContent = status.text;
    badge.className = `badge ${status.state === "synced" ? "badge-green" : status.state === "error" ? "badge-danger" : status.state === "offline" ? "badge-warn" : ""}`;
  }
}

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
  const s = app.doc.settings;
  const days = s.days_per_dish || 2;
  document.getElementById("brand-sub").textContent =
    `3 lunches/wk · ${days * 2} portions (${days}× ${s.partner_name} + ${days}× ${s.user_name})`;

  const remaining = Math.max(0, app.grocery.total_items - app.grocery.checked_count);
  document.getElementById("badge-grocery").textContent = `${app.grocery.checked_count}/${app.grocery.total_items}`;
  const mb = document.getElementById("mbadge-grocery");
  if (mb) {
    mb.textContent = String(remaining);
    mb.style.display = remaining > 0 ? "inline-grid" : "none";
  }
  document.getElementById("badge-recipes").textContent = String(app.recipes.length);
  document.getElementById("badge-history").textContent = String(app.doc.history.length);
}

function syncControls() {
  const s = app.doc.settings;
  document.getElementById("ctl-all-veggie").checked = Boolean(s.all_veggie_week);
  document.getElementById("ctl-lunch-time").checked = Number(s.max_lunch_prep_min) <= 45 && Number(s.max_lunch_prep_min) > 0;
  document.getElementById("ctl-packable").checked = Boolean(s.packable_only);
  document.getElementById("ctl-steak-mode").value = s.steak_night_mode || "auto";
  document.getElementById("ctl-new-mix").value = String(s.new_recipes_per_week ?? 1);
  document.getElementById("ctl-rating-filter").value = String(s.exclude_max_rating ?? 2);

  const tags = [];
  if (s.all_veggie_week) tags.push("All-Veggie");
  if (Number(s.max_lunch_prep_min) <= 45 && Number(s.max_lunch_prep_min) > 0) tags.push("≤45m");
  if (s.packable_only) tags.push("Packable");
  if (s.steak_night_mode === "force") tags.push("Steak Night");
  else if (s.steak_night_mode === "off") tags.push("No Steak");
  const ex = Number(s.exclude_max_rating ?? 2);
  if (ex > 0) tags.push(`Hide ≤${ex}★`);
  const el = document.getElementById("active-filters-summary");
  if (el) el.textContent = tags.length ? tags.join(" · ") : "Default";
}

function renderWeek() {
  const s = app.doc.settings;
  const sum = app.week.summary;

  document.getElementById("week-summary").innerHTML = `
    <span><strong>${sum.total_lunches} lunches</strong> (${(s.days_per_dish || 2) * 2} portions/dish)</span>
    <span class="dot">·</span>
    <span>${esc(sum.unique_cuisines.join(", "))}</span>
  `;

  document.getElementById("week-grid").innerHTML = app.week.slots
    .map((slot) => {
      const r = slot.recipe;
      const steakTag = r.steak_night ? `<span class="dot">·</span><span class="tag-inline tag-accent">🥩 Steak Night</span>` : "";

      return `
        <article class="card meal-card ${r.steak_night ? "steak-card" : ""}">
          <div class="meal-hero" data-action="detail" data-id="${esc(r.id)}">
            ${dishImgTag(r, "meal-hero-img", false)}
            <div class="meal-hero-scrim"></div>
            <div class="meal-hero-top">
              <span class="hero-slot-pill ${r.steak_night ? "hero-slot-steak" : ""}">${slot.slot_index + 1} · ${esc(slot.slot_label)}</span>
              <div class="card-top-actions" data-action="noop">
                <button class="hero-action-btn ${slot.locked ? "active" : ""}" data-action="lock" data-slot="${slot.slot_index}" data-locked="${slot.locked ? "1" : "0"}">
                  ${slot.locked ? "🔒" : "🔓"}
                </button>
                <button class="hero-action-btn hero-swap-btn" data-action="swap" data-slot="${slot.slot_index}">⇄ Swap</button>
              </div>
            </div>
          </div>

          <div class="meal-card-body">
            <div class="meal-header-block">
              <h3 class="meal-title clickable-title" data-action="detail" data-id="${esc(r.id)}">${esc(r.name)}</h3>
              <p class="meal-meta">
                <span>${r.prep_time_min} min</span>
                <span class="dot">·</span>
                <span>${esc(r.category)}</span>
                ${steakTag}
              </p>
            </div>

            <p class="meal-ingredients">${esc(keyIngredientsSummary(r, 6))}</p>
          </div>

          <div class="meal-card-footer">
            <div class="footer-left">
              ${renderStars(r.id, r.rating, true)}
              ${isDisliked(r.rating) ? `<span class="badge badge-danger">Hidden</span>` : ""}
              <button class="icon-btn icon-btn-subtle ${r.favorite ? "fav-active" : ""}" data-action="fav" data-id="${esc(r.id)}" data-fav="${r.favorite ? "1" : "0"}">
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

function renderGrocery() {
  const g = app.grocery;
  const s = app.doc.settings;
  const days = s.days_per_dish || 2;
  document.getElementById("grocery-subtitle").textContent =
    `${g.dishes.join(" · ")} (${days * 2} portions each)`;
  document.getElementById("grocery-progress").textContent = `${g.checked_count} / ${g.total_items} checked`;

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
            </div>`
            )
            .join("")}
        </div>
      </div>`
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
  const wasOpen = Boolean(document.getElementById("pantry-drawer-details")?.open || app.pantryDrawerOpen);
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
      app.pantryDrawerOpen = detailsEl.open;
    });
  }
}

function renderRecipes() {
  const userCount = app.recipes.filter((r) => r.source === "user").length;
  const curatedCount = app.recipes.filter((r) => r.source === "curated").length;
  const customCount = app.recipes.filter((r) => r.source === "custom").length;
  const dislikedCount = app.recipes.filter((r) => isDisliked(r.rating)).length;
  document.getElementById("recipes-subtitle").textContent =
    `${app.recipes.length} recipes (${userCount} classics · ${curatedCount} curated · ${customCount} custom${dislikedCount ? ` · ${dislikedCount} hidden` : ""})`;

  const q = document.getElementById("recipe-search").value.trim().toLowerCase();
  const mainF = document.getElementById("filter-main").value;
  const carbF = document.getElementById("filter-carb").value;
  const srcF = document.getElementById("filter-source").value;
  const ratingF = document.getElementById("filter-rating").value;
  const sortBy = document.getElementById("filter-sort").value;
  const fastOnly = document.getElementById("filter-fast").checked;
  const packOnly = document.getElementById("filter-packable").checked;
  const favOnly = document.getElementById("filter-fav").checked;

  const filtered = app.recipes.filter((r) => {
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
      const hay = [r.name, r.category, r.main, r.carbs, ...(r.ingredients || []).map((i) => i.name)]
        .join(" ")
        .toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (sortBy === "rating") return (b.rating || 0) - (a.rating || 0) || b.health_score - a.health_score;
    if (sortBy === "fiber") return (b.partner_macros?.fiber_g || 0) - (a.partner_macros?.fiber_g || 0);
    if (sortBy === "fast") return a.prep_time_min - b.prep_time_min;
    if (sortBy === "alpha") return a.name.localeCompare(b.name);
    const aScore = (isDisliked(a.rating) ? -50 : 0) + (a.rating || 0) * 2 + (a.favorite ? 3 : 0) + a.health_score;
    const bScore = (isDisliked(b.rating) ? -50 : 0) + (b.rating || 0) * 2 + (b.favorite ? 3 : 0) + b.health_score;
    return bScore - aScore;
  });

  document.getElementById("recipe-count").textContent = `Showing ${filtered.length} of ${app.recipes.length} recipes`;
  const grid = document.getElementById("recipe-grid");
  if (!filtered.length) {
    grid.innerHTML = `<div class="card empty-state">No recipes match those filters.</div>`;
    return;
  }

  grid.innerHTML = filtered
    .map((r) => {
      const pm = r.partner_macros;
      const disliked = isDisliked(r.rating);
      return `
        <div class="card recipe-card ${disliked ? "disliked-card" : ""}">
          <div class="recipe-thumb-wrap" data-action="detail" data-id="${esc(r.id)}">
            ${dishImgTag(r, "recipe-thumb-img", true)}
            <button class="hero-action-btn recipe-fav-float ${r.favorite ? "fav-active" : ""}" data-action="fav" data-id="${esc(r.id)}" data-fav="${r.favorite ? "1" : "0"}">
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
        </div>`;
    })
    .join("");
}

function renderHistory() {
  const s = app.doc.settings;
  document.getElementById("history-subtitle").textContent =
    `Recommender avoids repeating dishes cooked in the last ${s.repeat_cooldown_weeks} logged weeks.`;
  const wrap = document.getElementById("history-list");
  if (!app.doc.history.length) {
    wrap.innerHTML = `<div class="card empty-state"><p><strong>No weeks logged yet!</strong></p><p style="margin-top:6px">Tap <strong>✓ Log Week</strong> on the Week tab once you've picked your 3 lunches.</p></div>`;
    return;
  }
  const byId = Object.fromEntries(app.recipes.map((r) => [r.id, r]));
  wrap.innerHTML = app.doc.history
    .map(
      (h, idx) => `
      <div class="card history-card">
        <div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">
            <strong>${esc(h.label || h.date)}</strong>
            <span class="muted">${esc(h.date)}</span>
            ${idx < (s.repeat_cooldown_weeks ?? 4) ? `<span class="badge badge-warn">In cooldown</span>` : ""}
            ${h.steak_night ? `<span class="badge badge-accent">🥩 Steak Night</span>` : ""}
            ${h.all_veggie ? `<span class="badge badge-green">🌿 All Veggie</span>` : ""}
          </div>
          <div class="history-dishes">
            ${(h.recipe_ids || [])
              .map((rid, i) => {
                const name = (h.recipe_names || [])[i] || byId[rid]?.name || rid;
                const rec = byId[rid];
                return `<span class="history-dish-pill"><span>${esc(name)}</span>${rec ? renderStars(rec.id, rec.rating, true) : ""}</span>`;
              })
              .join("")}
          </div>
          ${h.notes ? `<div class="muted" style="margin-top:6px">${esc(h.notes)}</div>` : ""}
        </div>
        <div class="control-group" style="gap:6px">
          <button class="btn btn-secondary btn-sm" data-history-load="${esc(h.id)}">↺ Load</button>
          <button class="btn btn-ghost btn-sm" data-history-del="${esc(h.id)}">Delete</button>
        </div>
      </div>`
    )
    .join("");
}

function syncSettingsForm() {
  const s = app.doc.settings;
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

  const sc = Sync.getConfig();
  document.getElementById("sync-url").value = sc.scriptUrl || "";
  document.getElementById("sync-pin").value = sc.pin || "";
  renderPantryManager();
}

function titleCase(str) {
  return String(str || "").replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function renderPantryManager() {
  const wrap = document.getElementById("pantry-chips");
  if (!wrap) return;
  const staples = [...new Set((app.doc.settings.pantry_staples || []).map(E.normalizePantryName).filter(Boolean))].sort();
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
    for (const r of app.recipes) {
      for (const ing of r.ingredients || []) {
        const norm = E.normalizePantryName(ing.name);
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

function openRecipeDetail(recipeId) {
  const r = app.recipes.find((x) => x.id === recipeId);
  if (!r) return;
  const steps = r.steps && r.steps.length ? r.steps : E.generateFallbackSteps(r);
  const pt = E.calculateDualPortions(r, app.doc.settings);

  document.getElementById("detail-badges").innerHTML = `
    ${sourceBadge(r)}
    <span class="badge">⏱ ${r.prep_time_min} min</span>
    <span class="badge">${esc(r.category)}</span>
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
        </tr>`;
    })
    .join("");

  const hasCustomPhoto = Boolean(app.doc.overrides?.[r.id]?.image);

  document.getElementById("detail-body").innerHTML = `
    <div class="detail-hero-wrap">
      ${dishImgTag(r, "detail-hero-img", false)}
      <div class="detail-photo-actions">
        <label class="hero-action-btn">
          📷 Camera / Photo
          <input type="file" id="detail-photo-file" accept="image/*" data-photo-recipe="${esc(r.id)}" hidden />
        </label>
        <button type="button" class="hero-action-btn" data-photo-url-btn="${esc(r.id)}">🔗 URL</button>
        ${hasCustomPhoto ? `<button type="button" class="hero-action-btn" data-photo-reset="${esc(r.id)}">↺ Default</button>` : ""}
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

    <div class="cook-steps-box">
      <h3 class="section-heading">👨‍🍳 Cooking Instructions</h3>
      <ol class="cook-steps-list">
        ${steps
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
    </div>

    ${r.healthy_tweaks?.length ? `<div class="callout callout-green"><strong>🌿 Healthy Tweaks</strong><ul>${r.healthy_tweaks.map((t) => `<li>${esc(t)}</li>`).join("")}</ul></div>` : ""}

    <div class="modal-footer">
      ${r.url ? `<a class="btn btn-secondary" href="${esc(r.url)}" target="_blank" rel="noopener">Original Recipe ↗</a>` : ""}
      <button class="btn btn-primary modal-close" data-close="modal-detail">Done</button>
    </div>
  `;
  openModal("modal-detail");
}

function openSwapModal(slotIndex) {
  const slot = app.week.slots[slotIndex];
  const others = app.week.slots.filter((s) => s.slot_index !== slotIndex).map((s) => s.recipe.id);
  const candidates = E.getSwapCandidates(
    app.recipes,
    slot.slot_type,
    others,
    slot.recipe.id,
    app.doc.settings,
    app.doc.history,
    15
  );
  app.swapContext = { slot_index: slotIndex, slot_type: slot.slot_type, candidates };
  document.getElementById("swap-title").textContent = `Swap Lunch #${slotIndex + 1}`;
  document.getElementById("swap-search").value = "";
  renderSwapCandidates("");
  openModal("modal-swap");
}

function renderSwapCandidates(query) {
  const ctx = app.swapContext;
  if (!ctx) return;
  const q = query.trim().toLowerCase();
  const list = q
    ? app.recipes
        .filter((r) => `${r.name} ${r.category} ${r.main} ${r.carbs}`.toLowerCase().includes(q))
        .slice(0, 20)
        .map((r) => ({ recipe: r, partner_macros: r.partner_macros, recently_cooked_weeks_ago: null }))
    : ctx.candidates;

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
              ${c.recently_cooked_weeks_ago ? `<span class="badge badge-warn">Cooked ${c.recently_cooked_weeks_ago}w ago</span>` : ""}
            </div>
            <div class="muted" style="font-size:0.78rem;margin-top:4px">
              ${c.partner_macros.protein_g}g protein · ${c.partner_macros.fiber_g}g fiber · ${esc(packLabel(c.recipe.packability))}
            </div>
          </div>
        </div>
        <button class="btn btn-primary btn-sm" data-choose-swap="${esc(c.recipe.id)}">Choose</button>
      </div>`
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
        .map((i) => `${i.amount}${i.unit} ${i.name}${i.for_person && i.for_person !== "both" ? ` [${i.for_person}]` : ""}`)
        .join("\n")
    : "";
  openModal("modal-recipe-form");
}

// -------------------- Actions --------------------
function switchTab(target) {
  app.activeTab = target;
  document.querySelectorAll("[data-tab]").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === target);
    if (b.getAttribute("role") === "tab") {
      b.setAttribute("aria-selected", b.dataset.tab === target ? "true" : "false");
    }
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${target}`);
  });
  window.scrollTo({ top: 0, behavior: "instant" });
}

function regenerateWithControls() {
  app.doc.settings.all_veggie_week = document.getElementById("ctl-all-veggie").checked;
  app.doc.settings.max_lunch_prep_min = document.getElementById("ctl-lunch-time").checked ? 45 : 180;
  app.doc.settings.packable_only = document.getElementById("ctl-packable").checked;
  app.doc.settings.steak_night_mode = document.getElementById("ctl-steak-mode").value;
  app.doc.settings.new_recipes_per_week = Number(document.getElementById("ctl-new-mix").value);
  app.doc.settings.exclude_max_rating = Number(document.getElementById("ctl-rating-filter").value);

  const lockedSlots = {};
  const excludeIds = new Set();
  for (const ref of app.doc.current_week || []) {
    if (ref.locked) lockedSlots[ref.slot_index] = ref.recipe_id;
    else excludeIds.add(ref.recipe_id);
  }
  app.doc.current_week = E.generateWeeklyRefs(app.recipes, app.doc.settings, app.doc.history, lockedSlots, excludeIds);
  app.doc.grocery_checked = [];
  app.doc.grocery_need_this_week = [];
  commitChange(true);
  showToast("Fresh 3-lunch week generated!");
}

function copyTextToClipboard(text, successMsg) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard
      .writeText(text)
      .then(() => showToast(successMsg))
      .catch(() => fallbackCopyText(text, successMsg));
  } else {
    fallbackCopyText(text, successMsg);
  }
}

function fallbackCopyText(text, successMsg) {
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    if (ok) {
      showToast(successMsg);
      return;
    }
  } catch (_) {}
  prompt("Copy text:", text);
}

function copyGroceryToClipboard() {
  const lines = [`🛒 LunchCraft Grocery List (${app.grocery.dishes.join(", ")})`, ""];
  for (const aisle of app.grocery.aisles) {
    const unchecked = aisle.items.filter((i) => !i.checked);
    if (!unchecked.length) continue;
    lines.push(`## ${aisle.aisle}`);
    for (const i of unchecked) {
      lines.push(`- [ ] ${fmtQty(i.amount, i.unit)} ${i.name}${i.person_note ? " " + i.person_note : ""}`);
    }
    lines.push("");
  }
  const text = lines.join("\n").trim();
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(() => showToast("Grocery list copied!"));
  } else {
    prompt("Copy your grocery list:", text);
  }
}

function setRecipeOverride(recipeId, patch) {
  if (!app.doc.overrides) app.doc.overrides = {};
  app.doc.overrides[recipeId] = { ...(app.doc.overrides[recipeId] || {}), ...patch };
  commitChange(true);
}

// -------------------- Events --------------------
function bindEvents() {
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.getElementById("btn-sync-pill").addEventListener("click", async () => {
    if (!Sync.isConfigured()) {
      switchTab("settings");
      document.getElementById("sync-url").focus();
      return;
    }
    const res = await Sync.pullRemote();
    if (res.ok) showToast(res.action === "pulled" ? "Updated from Google Drive!" : "Already up to date!");
    else if (res.error) showToast(res.error);
  });

  document.getElementById("btn-regenerate").addEventListener("click", regenerateWithControls);
  document.getElementById("btn-toggle-filters").addEventListener("click", () => {
    const drawer = document.getElementById("filters-drawer");
    const btn = document.getElementById("btn-toggle-filters");
    const hidden = drawer.classList.toggle("hidden");
    btn.setAttribute("aria-expanded", hidden ? "false" : "true");
    btn.classList.toggle("is-open", !hidden);
  });
  ["ctl-all-veggie", "ctl-lunch-time", "ctl-packable", "ctl-steak-mode", "ctl-new-mix", "ctl-rating-filter"].forEach((id) => {
    document.getElementById(id).addEventListener("change", regenerateWithControls);
  });

  document.getElementById("btn-commit-week").addEventListener("click", () => {
    const notes = prompt("Optional note for this week (Cancel to abort):", "");
    if (notes === null) return;
    const now = new Date();
    const dateStr = now.toISOString().slice(0, 10);
    app.doc.history.unshift({
      id: `hist-${Date.now().toString(36)}`,
      date: dateStr,
      label: `Week of ${dateStr}`,
      recipe_ids: app.week.slots.map((s) => s.recipe.id),
      recipe_names: app.week.slots.map((s) => s.recipe.name),
      steak_night: app.week.steak_night_active,
      all_veggie: app.week.all_veggie_week,
      notes: notes.trim(),
    });
    commitChange(true);
    showToast("Week logged to History!");
  });

  document.getElementById("btn-copy-grocery").addEventListener("click", copyGroceryToClipboard);
  document.getElementById("btn-reset-grocery").addEventListener("click", () => {
    app.doc.grocery_checked = [];
    commitChange(true);
    showToast("Grocery checks reset");
  });

  document.getElementById("form-extra-grocery").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = document.getElementById("extra-name").value.trim();
    if (!name) return;
    app.doc.grocery_extras.push({
      key: `extra|${Date.now().toString(36)}`,
      name,
      amount: Number(document.getElementById("extra-amount").value) || 1,
      unit: document.getElementById("extra-unit").value,
      aisle: document.getElementById("extra-aisle").value,
    });
    document.getElementById("extra-name").value = "";
    commitChange(true);
    showToast(`Added ${name}`);
  });

  ["recipe-search", "filter-main", "filter-carb", "filter-source", "filter-rating", "filter-sort", "filter-fast", "filter-packable", "filter-fav"].forEach(
    (id) => document.getElementById(id).addEventListener(id === "recipe-search" ? "input" : "change", renderRecipes)
  );
  document.getElementById("btn-add-recipe").addEventListener("click", () => openRecipeForm(null));
  document.getElementById("swap-search").addEventListener("input", (e) => renderSwapCandidates(e.target.value));

  document.getElementById("form-recipe").addEventListener("submit", (e) => {
    e.preventDefault();
    const name = document.getElementById("rf-name").value.trim();
    if (!name) return;
    let id = document.getElementById("rf-id").value.trim();
    const isNew = !id;
    if (!id) {
      id = `custom-${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").slice(0, 28)}-${Date.now().toString(36).slice(-4)}`;
    }
    const parsedIngs = E.parseIngredientsText(document.getElementById("rf-ingredients").value);
    const patch = {
      id,
      name,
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
      steps: document.getElementById("rf-steps").value.split("\n").map((x) => x.trim()).filter(Boolean),
      healthy_tweaks: document.getElementById("rf-tweaks").value.split("\n").map((x) => x.trim()).filter(Boolean),
      ingredients: parsedIngs.length ? parsedIngs : undefined,
    };

    if (isNew) {
      app.doc.custom_recipes.push({ ...patch, source: "custom", favorite: false, rating: 0, equipment: ["stainless pan", "pot"] });
    } else if (app.seedById[id]) {
      setRecipeOverride(id, patch);
      closeModal("modal-recipe-form");
      showToast(`Updated "${name}"`);
      return;
    } else {
      const idx = app.doc.custom_recipes.findIndex((r) => r.id === id);
      if (idx >= 0) app.doc.custom_recipes[idx] = { ...app.doc.custom_recipes[idx], ...patch };
    }
    closeModal("modal-recipe-form");
    commitChange(true);
    showToast(`Saved "${name}"`);
  });

  // Sync settings form
  document.getElementById("form-sync-config").addEventListener("submit", async (e) => {
    e.preventDefault();
    const scriptUrl = document.getElementById("sync-url").value.trim();
    const pin = document.getElementById("sync-pin").value.trim();
    if (!scriptUrl || !pin) {
      showToast("Enter both the Apps Script URL and your shared PIN");
      return;
    }
    Sync.saveConfig({ scriptUrl, pin });
    const res = await Sync.pullRemote();
    if (res.ok) {
      showToast("Connected & synced with Google Drive!");
    } else {
      showToast(res.error || "Could not connect — check URL & PIN");
    }
  });

  document.getElementById("btn-sync-now").addEventListener("click", async () => {
    if (!Sync.isConfigured()) return showToast("Enter your Drive URL & PIN first");
    const res = await Sync.pullRemote();
    if (res.ok) showToast("Synced with Google Drive!");
    else showToast(res.error || "Sync failed");
  });

  document.getElementById("btn-share-link").addEventListener("click", () => {
    const link = Sync.buildShareLink();
    if (!link) return showToast("Save your Apps Script URL first");
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(link).then(() => showToast("Copied Cristina's setup link! Send it + your PIN."));
    } else {
      prompt("Send this link to Cristina (she'll just enter your shared PIN):", link);
    }
  });

  document.getElementById("btn-sync-disconnect").addEventListener("click", () => {
    Sync.saveConfig({ scriptUrl: "", pin: "" });
    syncSettingsForm();
    showToast("Disconnected from Google Drive (local data kept)");
  });

  document.getElementById("form-pin-modal").addEventListener("submit", async (e) => {
    e.preventDefault();
    const pin = document.getElementById("pin-modal-input").value.trim();
    if (!pin) return;
    const cfg = Sync.getConfig();
    Sync.saveConfig({ scriptUrl: cfg.scriptUrl, pin });
    closeModal("modal-pin");
    const res = await Sync.pullRemote();
    if (res.ok) showToast("Connected to your shared LunchCraft!");
    else {
      showToast(res.error || "Wrong PIN — try again in Settings");
      switchTab("settings");
    }
  });

  // Nutrition & workflow settings form
  document.getElementById("form-settings").addEventListener("submit", (e) => {
    e.preventDefault();
    app.doc.settings = {
      ...app.doc.settings,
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
    commitChange(true);
    showToast("Settings saved & portions recalculated!");
  });

  document.getElementById("btn-reset-settings").addEventListener("click", () => {
    const keepPantry = [...(app.doc.settings.pantry_staples || E.DEFAULT_PANTRY_STAPLES)];
    app.doc.settings = {
      ...E.DEFAULT_SETTINGS,
      partner_target: { ...E.DEFAULT_SETTINGS.partner_target },
      user_target: { ...E.DEFAULT_SETTINGS.user_target },
      pantry_staples: keepPantry,
    };
    commitChange(true);
    showToast("Settings reset to defaults");
  });

  // Pantry staples manager
  document.getElementById("form-add-pantry").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = document.getElementById("pantry-add-input");
    const norm = E.normalizePantryName(input.value);
    if (!norm) return;
    const set = new Set((app.doc.settings.pantry_staples || []).map(E.normalizePantryName).filter(Boolean));
    set.add(norm);
    app.doc.settings.pantry_staples = [...set].sort();
    app.doc.grocery_need_this_week = (app.doc.grocery_need_this_week || []).filter((x) => E.normalizePantryName(x) !== norm);
    input.value = "";
    commitChange(true);
    showToast(`Added ${titleCase(norm)} to Pantry Staples`);
  });

  document.getElementById("btn-reset-pantry").addEventListener("click", () => {
    app.doc.settings.pantry_staples = [...E.DEFAULT_PANTRY_STAPLES];
    app.doc.grocery_need_this_week = [];
    commitChange(true);
    showToast("Pantry staples reset to defaults");
  });

  // Delegated click handler
  document.addEventListener("click", (e) => {
    const closeBtn = e.target.closest("[data-close]");
    if (closeBtn) return closeModal(closeBtn.dataset.close);
    if (e.target.classList.contains("modal-backdrop")) return e.target.classList.add("hidden");

    const actionEl = e.target.closest("[data-action]");
    if (actionEl) {
      const act = actionEl.dataset.action;
      if (act === "noop") return;
      if (act === "detail") return openRecipeDetail(actionEl.dataset.id);
      if (act === "swap") return openSwapModal(Number(actionEl.dataset.slot));
      if (act === "lock") {
        const idx = Number(actionEl.dataset.slot);
        app.doc.current_week[idx].locked = actionEl.dataset.locked !== "1";
        return commitChange(true);
      }
      if (act === "fav") {
        const id = actionEl.dataset.id;
        return setRecipeOverride(id, { favorite: actionEl.dataset.fav !== "1" });
      }
      if (act === "edit-recipe") {
        const r = app.recipes.find((x) => x.id === actionEl.dataset.id);
        if (r) openRecipeForm(r);
      }
      return;
    }

    const swapChoice = e.target.closest("[data-choose-swap]");
    if (swapChoice && app.swapContext) {
      const idx = app.swapContext.slot_index;
      const rid = swapChoice.dataset.chooseSwap;
      const rec = app.recipes.find((x) => x.id === rid);
      if (rec) {
        app.doc.current_week[idx].recipe_id = rec.id;
        app.doc.current_week[idx].slot_type = rec.steak_night ? "steak_night" : app.doc.current_week[idx].slot_type;
        app.doc.current_week[idx].reasons = ["Custom pick"];
        closeModal("modal-swap");
        commitChange(true);
        showToast("Dish swapped & grocery list updated!");
      }
      return;
    }

    const starBtn = e.target.closest("[data-rate-id]");
    if (starBtn) {
      const id = starBtn.dataset.rateId;
      const clicked = Number(starBtn.dataset.rating);
      const current = Number(starBtn.dataset.currentRating || 0);
      const rating = clicked === current ? 0 : clicked;
      setRecipeOverride(id, { rating });
      const detailWrap = document.getElementById("detail-rating-wrap");
      if (detailWrap && !document.getElementById("modal-detail").classList.contains("hidden")) {
        detailWrap.innerHTML = renderStars(id, rating);
      }
      showToast(rating === 0 ? "Rating cleared" : isDisliked(rating) ? `Rated ${rating}★ (hidden in future weeks)` : `Rated ${rating}★!`);
      return;
    }

    const remExtra = e.target.closest("[data-remove-extra]");
    if (remExtra) {
      app.doc.grocery_extras = app.doc.grocery_extras.filter((x) => x.key !== remExtra.dataset.removeExtra);
      return commitChange(true);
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
      const norm = E.normalizePantryName(pantryAdd.dataset.pantryAdd);
      if (norm) {
        const set = new Set((app.doc.settings.pantry_staples || []).map(E.normalizePantryName).filter(Boolean));
        set.add(norm);
        app.doc.settings.pantry_staples = [...set].sort();
        app.doc.grocery_need_this_week = (app.doc.grocery_need_this_week || []).filter((x) => E.normalizePantryName(x) !== norm);
        commitChange(true);
        showToast(`Moved ${titleCase(norm)} to Pantry Staples`);
      }
      return;
    }

    const pantryNeed = e.target.closest("[data-pantry-need]");
    if (pantryNeed) {
      const norm = E.normalizePantryName(pantryNeed.dataset.pantryNeed);
      if (norm) {
        const set = new Set((app.doc.grocery_need_this_week || []).map(E.normalizePantryName).filter(Boolean));
        set.add(norm);
        app.doc.grocery_need_this_week = [...set].sort();
        commitChange(true);
        showToast(`Added ${titleCase(norm)} to this week's buy list`);
      }
      return;
    }

    const pantryUnneed = e.target.closest("[data-pantry-unneed]");
    if (pantryUnneed) {
      const norm = E.normalizePantryName(pantryUnneed.dataset.pantryUnneed);
      if (norm) {
        app.doc.grocery_need_this_week = (app.doc.grocery_need_this_week || []).filter((x) => E.normalizePantryName(x) !== norm);
        commitChange(true);
        showToast(`Tucked ${titleCase(norm)} back into Pantry`);
      }
      return;
    }

    const pantryRem = e.target.closest("[data-pantry-remove]");
    if (pantryRem) {
      const norm = E.normalizePantryName(pantryRem.dataset.pantryRemove);
      if (norm) {
        app.doc.settings.pantry_staples = (app.doc.settings.pantry_staples || []).filter(
          (x) => E.normalizePantryName(x) !== norm
        );
        app.doc.grocery_need_this_week = (app.doc.grocery_need_this_week || []).filter((x) => E.normalizePantryName(x) !== norm);
        commitChange(true);
        showToast(`Removed ${titleCase(norm)} from Pantry Staples`);
      }
      return;
    }

    const histLoad = e.target.closest("[data-history-load]");
    if (histLoad) {
      const target = app.doc.history.find((h) => h.id === histLoad.dataset.historyLoad);
      if (target) {
        const byId = Object.fromEntries(app.recipes.map((r) => [r.id, r]));
        const refs = (target.recipe_ids || []).slice(0, 3).map((rid, idx) => ({
          slot_index: idx,
          slot_type: byId[rid]?.steak_night ? "steak_night" : E.recipeSlot(byId[rid] || {}),
          recipe_id: rid,
          locked: false,
          reasons: [`From ${target.label}`],
        }));
        if (refs.length === 3) {
          app.doc.current_week = refs;
          commitChange(true);
          switchTab("week");
          showToast("Loaded past week!");
        }
      }
      return;
    }

    const histDel = e.target.closest("[data-history-del]");
    if (histDel) {
      app.doc.history = app.doc.history.filter((h) => h.id !== histDel.dataset.historyDel);
      commitChange(true);
      showToast("Removed history entry");
      return;
    }

    const photoUrlBtn = e.target.closest("[data-photo-url-btn]");
    if (photoUrlBtn) {
      const rid = photoUrlBtn.dataset.photoUrlBtn;
      const url = prompt("Paste an image URL (https://...):", "");
      if (url !== null && url.trim()) {
        setRecipeOverride(rid, { image: url.trim() });
        openRecipeDetail(rid);
        showToast("Dish photo updated!");
      }
      return;
    }

    const photoResetBtn = e.target.closest("[data-photo-reset]");
    if (photoResetBtn) {
      const rid = photoResetBtn.dataset.photoReset;
      if (app.doc.overrides?.[rid]) {
        delete app.doc.overrides[rid].image;
        commitChange(true);
        openRecipeDetail(rid);
        showToast("Photo reset to default");
      }
      return;
    }

    const copyPartnerBtn = e.target.closest("[data-copy-partner-lunch]");
    if (copyPartnerBtn) {
      const r = app.recipes.find((x) => x.id === copyPartnerBtn.dataset.copyPartnerLunch);
      if (r) {
        const pt = E.calculateDualPortions(r, app.doc.settings);
        const pm = pt.partner_macros;
        const summary = `${r.name} (${pt.partner_name}'s lunch)\n${pm.kcal} kcal · ${pm.protein_g}g protein · ${pm.carbs_g}g carbs · ${pm.fat_g}g fat · ${pm.fiber_g}g fiber`;
        copyTextToClipboard(summary, `Copied ${pt.partner_name}'s lunch (${pm.kcal} kcal)!`);
      }
      return;
    }
  });

  // Delegated change handler
  document.addEventListener("change", async (e) => {
    const photoFile = e.target.closest("#detail-photo-file");
    if (photoFile && photoFile.files?.[0]) {
      const rid = photoFile.dataset.photoRecipe;
      try {
        showToast("Compressing photo…");
        const dataUrl = await Sync.compressImageFile(photoFile.files[0], 640, 0.78);
        setRecipeOverride(rid, { image: dataUrl });
        openRecipeDetail(rid);
        showToast("Photo saved & synced!");
      } catch (err) {
        showToast(err.message);
      }
      return;
    }

    const chk = e.target.closest("[data-grocery-key]");
    if (chk) {
      const set = new Set(app.doc.grocery_checked || []);
      if (chk.checked) set.add(chk.dataset.groceryKey);
      else set.delete(chk.dataset.groceryKey);
      app.doc.grocery_checked = [...set];
      commitChange(true);
      return;
    }

    const assignSel = e.target.closest("[data-assign-recipe]");
    if (assignSel && assignSel.value !== "") {
      const idx = Number(assignSel.value);
      const rid = assignSel.dataset.assignRecipe;
      const rec = app.recipes.find((x) => x.id === rid);
      if (rec) {
        app.doc.current_week[idx].recipe_id = rec.id;
        app.doc.current_week[idx].slot_type = rec.steak_night ? "steak_night" : app.doc.current_week[idx].slot_type;
        assignSel.value = "";
        commitChange(true);
        showToast(`Assigned to Lunch #${idx + 1}!`);
      }
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      document.querySelectorAll(".modal-backdrop").forEach((m) => m.classList.add("hidden"));
    }
  });
}

// -------------------- Bootstrap --------------------
async function init() {
  bindEvents();

  // Register offline service worker & refresh smoothly on new deployments
  if ("serviceWorker" in navigator) {
    const hadController = Boolean(navigator.serviceWorker.controller);
    let reloaded = false;
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (hadController && !reloaded) {
        reloaded = true;
        window.location.reload();
      }
    });
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }

  try {
    const res = await fetch("./data/seed.json", { cache: "no-cache" });
    const seed = await res.json();
    E.initNutrition(seed.nutrition_table, seed.aliases);
    app.seedRecipes = seed.recipes || [];
    app.seedById = Object.fromEntries(app.seedRecipes.map((r) => [r.id, r]));

    // Load local household state (or initialize fresh)
    app.doc = normalizeDoc(Sync.loadLocalState());
    recomputeViews();
    Sync.saveLocalState(app.doc, false);
    renderAll();

    // Start Google Drive sync
    const { invited, configured } = Sync.start(renderSyncStatus, (remoteDoc) => {
      app.doc = normalizeDoc(remoteDoc);
      recomputeViews();
      renderAll();
    });

    if (invited && !configured) {
      openModal("modal-pin");
    } else if (configured) {
      Sync.pullRemote();
    }
  } catch (err) {
    showToast("Failed to load LunchCraft: " + err.message);
  }
}

init();
