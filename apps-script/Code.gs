const HOUSEHOLD_PIN = "CHANGE_ME_1234"; // <-- Set your shared PIN!
const STATE_SHEET_NAME = "SyncState";
const OVERVIEW_SHEET_NAME = "WeeklyOverview";
const CHUNK_SIZE = 40000;

function jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function getOrCreateSheet(ss, name) {
  var sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}

function readState(ss) {
  var sh = ss.getSheetByName(STATE_SHEET_NAME);
  if (!sh || sh.getLastRow() < 1) return null;
  var vals = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  var raw = vals.map(function (r) { return r[0] || ""; }).join("");
  if (!raw.trim()) return null;
  return JSON.parse(raw);
}

function writeState(ss, stateObj) {
  var sh = getOrCreateSheet(ss, STATE_SHEET_NAME);
  var raw = JSON.stringify(stateObj);
  var chunks = [];
  for (var i = 0; i < raw.length; i += CHUNK_SIZE) {
    chunks.push([raw.slice(i, i + CHUNK_SIZE)]);
  }
  sh.clearContents();
  if (chunks.length > 0) {
    sh.getRange(1, 1, chunks.length, 1).setValues(chunks);
  }
}

function writeOverview(ss, overview) {
  if (!overview) return;
  var sh = getOrCreateSheet(ss, OVERVIEW_SHEET_NAME);
  sh.clearContents();
  var rows = [
    ["LunchCraft — This Week", "Updated: " + (overview.updated || new Date().toISOString()), "", ""],
    ["Slot", "Dish", "Prep", "Cuisine"]
  ];
  (overview.dishes || []).forEach(function (d) {
    rows.push([d.slot || "", d.name || "", d.prep || "", d.cuisine || ""]);
  });
  rows.push(["", "", "", ""]);
  rows.push(["Aisle", "Grocery Item", "Checked", ""]);
  (overview.groceries || []).forEach(function (g) {
    rows.push([g.aisle || "", g.item || "", g.checked ? "YES" : "", ""]);
  });
  sh.getRange(1, 1, rows.length, 4).setValues(rows);
}

function doGet(e) {
  try {
    var pin = (e && e.parameter && e.parameter.pin) ? String(e.parameter.pin).trim() : "";
    if (!HOUSEHOLD_PIN || HOUSEHOLD_PIN === "CHANGE_ME_1234") {
      return jsonResponse({ ok: false, error: "Set HOUSEHOLD_PIN in Apps Script first" });
    }
    if (pin !== HOUSEHOLD_PIN) {
      return jsonResponse({ ok: false, error: "Invalid Household PIN" });
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    return jsonResponse({ ok: true, state: readState(ss) });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    var bodyText = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    var payload = JSON.parse(bodyText);
    var pin = String(payload.pin || "").trim();
    if (!HOUSEHOLD_PIN || HOUSEHOLD_PIN === "CHANGE_ME_1234") {
      return jsonResponse({ ok: false, error: "Set HOUSEHOLD_PIN in Apps Script first" });
    }
    if (pin !== HOUSEHOLD_PIN) {
      return jsonResponse({ ok: false, error: "Invalid Household PIN" });
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    if (payload.state) writeState(ss, payload.state);
    if (payload.overview) writeOverview(ss, payload.overview);
    return jsonResponse({ ok: true, saved_at: Date.now() });
  } catch (err) {
    return jsonResponse({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
