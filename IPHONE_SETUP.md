# LunchCraft — Shared iPhone App Setup Guide (GitHub Pages + Google Drive)

Your iPhone PWA is pre-built in the **`docs/`** folder — 100% free, offline-capable in Woolies/Coles, and synced privately through a **Google Sheet in your own Google Drive**.

---

## Step 1: Create Your Shared Google Drive Sync (2 minutes)

1. Open **Google Drive** and create a blank **Google Sheet** (e.g. `LunchCraft Shared Data`).
   - *(Optional: Share the Sheet with Cristina so she can also view the auto-updated `WeeklyOverview` tab if she likes.)*
2. In the Sheet's top menu, click **Extensions → Apps Script**.
3. Delete the placeholder `function myFunction() {}` code and paste the full contents of **`apps-script/Code.gs`**.
4. Near the top of the script, change:
   ```js
   const HOUSEHOLD_PIN = "CHANGE_ME_1234";
   ```
   to your own private shared PIN or passphrase (e.g. `"847291"` or `"sydney-lunch-42"`). Save (`Ctrl+S`).
5. Click **Deploy → New deployment**:
   - Click the gear icon → select **Web app**.
   - **Execute as:** `Me`
   - **Who has access:** `Anyone` *(safe — every read/write requires your `HOUSEHOLD_PIN`!)*
   - Click **Deploy**, authorize your own Google account (if Google warns "App isn't verified", click **Advanced → Go to Untitled project (unsafe) → Allow** — it's your own script running on your own Drive).
6. Copy the **Web app URL** (it looks like `https://script.google.com/macros/s/AKfycb.../exec`).

---

## Step 2: Host Free on GitHub Pages (2 minutes)

From `d:\Projects\cookingRecommender`:

```powershell
git init
git add .
git commit -m "Initial LunchCraft PWA"
```

1. Create a new repository on GitHub (e.g. `lunchcraft` — public is required for free GitHub Pages; your personal ratings/history/grocery data stay private in your Google Drive, never in Git!).
2. Push your code:
   ```powershell
   git branch -M main
   git remote add origin https://github.com/<your-username>/lunchcraft.git
   git push -u origin main
   ```
3. In your GitHub repo go to **Settings → Pages**:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` and folder **`/docs`** → click **Save**.
4. Wait ~60 seconds — your live app URL will be:
   `https://<your-username>.github.io/lunchcraft/`

---

## Step 3: Install on Both iPhones (1 minute)

### On Your iPhone
1. Open `https://<your-username>.github.io/lunchcraft/` in **Safari** (must be Safari on iOS for Add to Home Screen).
2. Tap the **Share** button (square with up arrow) → **Add to Home Screen** → **Add**.
3. Open **LunchCraft** from your Home Screen → tap **Connect Drive** (top right) or **Settings**.
4. Paste your **Google Apps Script Web App URL** and your **Household PIN**, then tap **Connect & Sync Now**.

### On Cristina's iPhone
1. In your app's **Settings**, tap **📤 Copy Cristina's Setup Link** and text/WhatsApp it to Cristina (along with your PIN).
2. Cristina opens the link in **Safari** on her iPhone → enters the **PIN** → taps **Connect & Sync**.
3. She taps **Share → Add to Home Screen** — done!

Now whenever either of you checks off an item in Woolies/Coles, swaps a meal, rates a dish, or logs a week, it saves locally immediately (works offline!) and syncs to your Google Drive every 15 seconds.

---

## Updating Later (New Nano Banana Photos or Recipes)

Whenever we generate more Nano Banana photos or edit recipes locally on your PC, just run:

```powershell
python scripts/build_pwa.py
git add docs
git commit -m "Update dish photos"
git push
```

Both iPhones automatically pick up the new photos the next time you open the app!
