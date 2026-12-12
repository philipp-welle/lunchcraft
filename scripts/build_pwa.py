"""Build the GitHub Pages iPhone PWA bundle in docs/ from the single Python source of truth.

Run anytime you add new recipes or Nano Banana dish photos:
    python scripts/build_pwa.py
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from app.nutrition_db import ALIASES, NUTRITION_TABLE  # noqa: E402
from app.recipes_seed import build_seed_recipes  # noqa: E402

DOCS_DIR = ROOT / "docs"
SRC_IMG_DIR = ROOT / "static" / "images" / "dishes"
DST_IMG_DIR = DOCS_DIR / "images" / "dishes"
ICONS_DIR = DOCS_DIR / "icons"
DATA_DIR = DOCS_DIR / "data"

MOBILE_PWA_CSS = """
/* =========================================================================
   iPhone PWA Extensions (Safe Areas, Sync Pill, Native Bottom Tab Bar)
   ========================================================================= */
body {
  -webkit-tap-highlight-color: transparent;
  padding-top: env(safe-area-inset-top);
}

.topbar {
  padding-top: 0;
}

.sync-pill {
  border: 1px solid var(--border-strong);
  background: var(--surface-soft);
  color: var(--muted);
  border-radius: 999px;
  padding: 6px 12px;
  font-size: 0.78rem;
  font-weight: 650;
  display: inline-flex;
  align-items: center;
  gap: 6px;
  cursor: pointer;
  white-space: nowrap;
  transition: all 0.15s ease;
}

.sync-pill:hover {
  border-color: var(--primary);
  color: var(--primary);
}

.sync-dot {
  width: 8px;
  height: 8px;
  border-radius: 999px;
  background: #a5b0aa;
}

.sync-synced {
  background: var(--good-soft);
  border-color: #bfe3ce;
  color: var(--good);
}
.sync-synced .sync-dot { background: var(--good); }

.sync-syncing {
  background: var(--user-soft);
  border-color: #c2dcef;
  color: var(--user);
}
.sync-syncing .sync-dot { background: var(--user); }

.sync-offline {
  background: var(--warn-soft);
  border-color: #efd4a2;
  color: var(--warn);
}
.sync-offline .sync-dot { background: var(--warn); }

.sync-error {
  background: var(--danger-soft);
  border-color: #f1c0c0;
  color: var(--danger);
}
.sync-error .sync-dot { background: var(--danger); }

.sync-card {
  border-left: 4px solid var(--primary);
}

.settings-subgrid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 16px;
}

.mobile-tabbar {
  display: none;
}

@media (max-width: 760px) {
  .desktop-nav {
    display: none !important;
  }

  .topbar-inner {
    padding: 10px 14px;
    flex-wrap: nowrap;
  }

  .brand-sub {
    display: none;
  }

  .container {
    padding: 14px 14px calc(86px + env(safe-area-inset-bottom));
  }

  .settings-subgrid {
    grid-template-columns: 1fr;
  }

  .mobile-tabbar {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    position: fixed;
    left: 0;
    right: 0;
    bottom: 0;
    z-index: 60;
    background: rgba(255, 255, 255, 0.94);
    backdrop-filter: blur(14px);
    -webkit-backdrop-filter: blur(14px);
    border-top: 1px solid var(--border);
    padding: 6px 4px calc(6px + env(safe-area-inset-bottom));
  }

  .m-tab {
    border: none;
    background: transparent;
    color: var(--muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 2px;
    padding: 4px 2px;
    cursor: pointer;
    font-family: inherit;
  }

  .m-tab.active {
    color: var(--primary);
  }

  .m-icon {
    position: relative;
    font-size: 1.25rem;
    line-height: 1.1;
  }

  .m-label {
    font-size: 0.67rem;
    font-weight: 700;
  }

  .m-badge {
    position: absolute;
    top: -4px;
    right: -12px;
    min-width: 17px;
    height: 17px;
    padding: 0 4px;
    border-radius: 999px;
    background: var(--accent);
    color: #fff;
    font-size: 0.64rem;
    font-weight: 800;
    display: inline-grid;
    place-items: center;
  }

  .toast {
    bottom: calc(84px + env(safe-area-inset-bottom));
    left: 14px;
    right: 14px;
    text-align: center;
  }

  .grocery-item {
    padding: 10px 0;
    cursor: pointer;
  }

  .grocery-item input[type="checkbox"] {
    width: 20px;
    height: 20px;
  }

  .modal-backdrop {
    padding: 10px;
    align-items: end;
  }

  .modal {
    max-height: 92vh;
    border-radius: 18px 18px 12px 12px;
  }
}
"""


def _generate_ios_icons() -> None:
    """Create crisp LunchCraft PNG icons (180, 192, 512) using Windows .NET System.Drawing."""
    ICONS_DIR.mkdir(parents=True, exist_ok=True)
    ps = f"""
Add-Type -AssemblyName System.Drawing
function Make-Icon([int]$size, [string]$path) {{
  $bmp = New-Object System.Drawing.Bitmap($size, $size)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.Clear([System.Drawing.Color]::FromArgb(34, 84, 61))

  # Soft inner cream plate circle
  $pad = [int]($size * 0.14)
  $d = $size - ($pad * 2)
  $cream = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(250, 247, 242))
  $g.FillEllipse($cream, $pad, $pad, $d, $d)

  # Inner sage ring
  $penW = [Math]::Max(2, [int]($size * 0.025))
  $ringPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(201, 98, 46), $penW)
  $pad2 = [int]($size * 0.21)
  $d2 = $size - ($pad2 * 2)
  $g.DrawEllipse($ringPen, $pad2, $pad2, $d2, $d2)

  # Stylized bowl half-circle (herb green)
  $bowlBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(34, 84, 61))
  $bx = [int]($size * 0.27)
  $by = [int]($size * 0.34)
  $bw = [int]($size * 0.46)
  $bh = [int]($size * 0.42)
  $g.FillPie($bowlBrush, $bx, $by, $bw, $bh, 0, 180)

  # Two fresh salad/herb leaves & warm carrot dot above bowl
  $leafBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(56, 134, 92))
  $g.FillEllipse($leafBrush, [int]($size * 0.34), [int]($size * 0.34), [int]($size * 0.16), [int]($size * 0.20))
  $g.FillEllipse($leafBrush, [int]($size * 0.50), [int]($size * 0.32), [int]($size * 0.16), [int]($size * 0.22))
  $accentBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(201, 98, 46))
  $g.FillEllipse($accentBrush, [int]($size * 0.44), [int]($size * 0.40), [int]($size * 0.12), [int]($size * 0.12))

  $bmp.Save($path, [System.Drawing.Imaging.ImageFormat]::Png)
  $g.Dispose(); $bmp.Dispose()
}}
Make-Icon 180 "{(ICONS_DIR / 'apple-touch-icon.png').as_posix()}"
Make-Icon 192 "{(ICONS_DIR / 'icon-192.png').as_posix()}"
Make-Icon 512 "{(ICONS_DIR / 'icon-512.png').as_posix()}"
"""
    subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True)


def _sync_and_optimize_images() -> int:
    """Copy & downscale dish JPEGs to <=640px (quality 82) for snappy iPhone 4G loading."""
    DST_IMG_DIR.mkdir(parents=True, exist_ok=True)
    ps = f"""
Add-Type -AssemblyName System.Drawing
$srcDir = "{SRC_IMG_DIR}"
$dstDir = "{DST_IMG_DIR}"
$jpegCodec = [System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object {{ $_.MimeType -eq 'image/jpeg' }} | Select-Object -First 1
$encParams = New-Object System.Drawing.Imaging.EncoderParameters(1)
$encParams.Param[0] = New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality, [long]82)

$count = 0
Get-ChildItem -Path $srcDir -Filter "*.jpg" | ForEach-Object {{
  $dst = Join-Path $dstDir $_.Name
  if ((Test-Path $dst) -and ((Get-Item $dst).LastWriteTimeUtc -ge $_.LastWriteTimeUtc)) {{
    $count++
    return
  }}
  $img = [System.Drawing.Image]::FromFile($_.FullName)
  $maxW = 640
  if ($img.Width -gt $maxW) {{
    $newW = $maxW
    $newH = [int][Math]::Round($img.Height * ($maxW / [double]$img.Width))
    $bmp = New-Object System.Drawing.Bitmap($newW, $newH)
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
    $g.DrawImage($img, 0, 0, $newW, $newH)
    $bmp.Save($dst, $jpegCodec, $encParams)
    $g.Dispose(); $bmp.Dispose()
  }} else {{
    [System.IO.File]::Copy($_.FullName, $dst, $true)
  }}
  $img.Dispose()
  (Get-Item $dst).LastWriteTimeUtc = $_.LastWriteTimeUtc
  $count++
}}
Write-Output $count
"""
    res = subprocess.run(["powershell", "-NoProfile", "-Command", ps], check=True, capture_output=True, text=True)
    return int(res.stdout.strip().splitlines()[-1])


def main() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DOCS_DIR / ".nojekyll").write_text("", encoding="utf-8")

    # 1. Build docs/styles.css from static/styles.css + mobile iPhone PWA extensions
    base_css = (ROOT / "static" / "styles.css").read_text(encoding="utf-8")
    (DOCS_DIR / "styles.css").write_text(base_css + "\n" + MOBILE_PWA_CSS, encoding="utf-8")

    # 2. Generate crisp iOS/PWA icons
    _generate_ios_icons()

    # 3. Sync & optimize all 200 dish photos for fast iPhone loading
    img_count = _sync_and_optimize_images()
    total_mb = sum(p.stat().st_size for p in DST_IMG_DIR.glob("*.jpg")) / (1024 * 1024)

    # 4. Export all 200 recipes + nutrition DB into docs/data/seed.json with cache-busted relative paths
    recipes = build_seed_recipes()
    exported_recipes = []
    for r in recipes:
        d = r.to_dict()
        img_file = DST_IMG_DIR / f"{r.id}.jpg"
        if img_file.is_file():
            d["image"] = f"./images/dishes/{r.id}.jpg?v={int(img_file.stat().st_mtime)}"
        exported_recipes.append(d)

    seed_payload = {
        "version": 1,
        "recipe_count": len(exported_recipes),
        "recipes": exported_recipes,
        "nutrition_table": {k: list(v) for k, v in NUTRITION_TABLE.items()},
        "aliases": ALIASES,
    }
    (DATA_DIR / "seed.json").write_text(
        json.dumps(seed_payload, ensure_ascii=False, separators=(",", ":")),
        encoding="utf-8",
    )
    seed_kb = (DATA_DIR / "seed.json").stat().st_size / 1024

    print(f"Built PWA in {DOCS_DIR}:")
    print(f"  - Recipes exported: {len(exported_recipes)} (seed.json: {seed_kb:.1f} KB)")
    print(f"  - Dish photos optimized: {img_count} ({total_mb:.1f} MB total)")
    print(f"  - iOS icons ready in {ICONS_DIR}")


if __name__ == "__main__":
    main()
