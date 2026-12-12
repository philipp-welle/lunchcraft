/**
 * LunchCraft — Shared Google Drive Sync Backend (Google Apps Script)
 *
 * Setup (2 minutes, 100% free inside your Google Drive):
 * 1. Create a new Google Sheet in your Google Drive (e.g. "LunchCraft Shared Data")
 *    and share it with Cristina if you'd like her to see the WeeklyOverview tab too.
 * 2. In the Sheet menu, click: Extensions -> Apps Script.
 * 3. Delete any default code, paste this entire file, and set your HOUSEHOLD_PIN below.
 * 4. Click Deploy -> New deployment -> Type: Web app
 *    - Execute as: Me
 *    - Who has access: Anyone   (protected by your HOUSEHOLD_PIN below!)
 * 5. Copy the Web App URL (ends in /exec) and paste it + your PIN into LunchCraft Settings.
 */

const HOUSEHOLD_PIN = "CHANGE_ME_1234"; // <-- Change to your shared PIN or passphrase!
const STATE_SHEET_NAME = "SyncState";
const OVERVIEW_SHEET_NAME = "WeeklyOverview";
const CHUNK_SIZE = 40000; // Google Sheets cell limit is 50,000 chars

function _jsonResponse(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function _getOrCreateSheet(ss, name) {
  let sh = ss.getSheetByName(name);
  if (!sh) sh = ss.insertSheet(name);
  return sh;
}

function _readState(ss) {
  const sh = ss.getSheetByName(STATE_SHEET_NAME);
  if (!sh || sh.getLastRow() < 1) return null;
  const vals = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  const raw = vals.map(r => r[0] || "").join("");
  if (!raw.trim()) return null;
  return JSON.parse(raw);
}

function _writeState(ss, stateObj) {
  const sh = _getOrCreateSheet(ss, STATE_SHEET_NAME);
  const raw = JSON.stringify(stateObj);
  const chunks = [];
  for (let i = 0; i < raw.length; i += CHUNK_SIZE) {
    chunks.push([raw.slice(i, i + CHUNK_SIZE)]);
  }
  sh.clearContents();
  if (chunks.length > 0) {
    sh.getRange(1, 1, chunks.length, 1).setValues(chunks);
  }
}

function _writeOverview(ss, overview) {
  if (!overview) return;
  const sh = _getOrCreateSheet(ss, OVERVIEW_SHEET_NAME);
  sh.clearContents();
  const rows = [
    ["LunchCraft — This Week", "Updated: " + (overview.updated || new Date().toISOString()), "", ""],
    ["Slot", "Dish", "Prep", "Cuisine"],
  ];
  (overview.dishes || []).forEach(d => {
    rows.push([d.slot || "", d.name || "", d.prep || "", d.cuisine || ""]);
  });
  rows.push(["", "", "", ""]);
  rows.push(["Aisle", "Grocery Item", "Checked", ""]);
  (overview.groceries || []).forEach(g => {
    rows.push([g.aisle || "", g.item || "", g.checked ? "YES" : "", ""]);
  });
  sh.getRange(1, 1, rows.length, 4).setValues(rows);
}

function doGet(e) {
  try {
    const pin = (e && e.parameter && e.parameter.pin) ? String(e.parameter.pin).trim() : "";
    if (!HOUSEHOLD_PIN || HOUSEHOLD_PIN === "CHANGE_ME_1234") {
      return _jsonResponse({ ok: false, error: "Set HOUSEHOLD_PIN in Apps Script first" });
    }
    if (pin !== HOUSEHOLD_PIN) {
      return _jsonResponse({ ok: false, error: "Invalid Household PIN" });
    }
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const state = _readState(ss);
    return _jsonResponse({ ok: true, state: state });
  } catch (err) {
    return _jsonResponse({ ok: false, error: String(err) });
  }
}

function doPost(e) {
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(10000);
    const bodyText = (e && e.postData && e.postData.contents) ? e.postData.contents : "{}";
    const payload = JSON.parse(bodyText);
    const pin = String(payload.pin || "").trim();
    if (!HOUSEHOLD_PIN || HOUSEHOLD_PIN === "CHANGE_ME_1234") {
      return _jsonResponse({ ok: false, error: "Set HOUSEHOLD_PIN in Apps Script first" });
    }
    if (pin !== HOUSEHOLD_PIN) {
      return _jsonResponse({ ok: false, error: "Invalid Household PIN" });
    }

    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (payload.state) {
      _writeState(ss, payload.state);
    }
    if (payload.overview) {
      _writeOverview(ss, payload.overview);
    }
    return _jsonResponse({ ok: true, saved_at: Date.now() });
  } catch (err) {
    return _jsonResponse({ ok: false, error: String(err) });
  } finally {
    lock.releaseLock();
  }
}
