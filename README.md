# Acadally Quiz Solver

A Chrome Manifest V3 extension that solves Acadally quizzes and Boost challenges using **Gemini Vision** (`chrome.tabs.captureVisibleTab`) combined with **full-resolution DOM image & text extraction**.

---

## Features

- **No Focus Loss / No "Test Paused":** Runs from an in-page floating toolbar (**Auto Boost** & **Solve Question**) or `Alt+Shift+S` so the tab never loses focus.
- **High-Res Visual + DOM Context:** Extracts question text, options (`A`–`D`), and full-resolution `<img>` / `<svg>` diagrams directly from the DOM alongside the visible tab screenshot.
- **Auto-Solve Entire Quiz:** Automatically clicks the predicted answer, advances through **Next Question**, submits the quiz, and optionally chains across quests and chapters (**Go to journey** → **Attempt Quest** → **Start**).
- **Auto Boost:** Automatically navigates **Boost** → **Let's Go** → **Boost to Mastery** / **Boost**, skips **Solution / Review** screens without wasting API calls, and skips topics on 24-hour cooldown.
- **Built-in Error & Activity Logs:** View, copy, and clear timestamped diagnostic logs directly from the extension popup.

---

## Installation

### Option 1: Load Unpacked (Chrome / Edge / Brave — Easiest)
1. Download or clone this repository (or download the latest source zip from [Releases](https://github.com/cursedvector/auto-acadally/releases)).
2. Open `chrome://extensions` in your browser and enable **Developer mode** (top right).
3. Click **Load unpacked** and select the `Auto Acadally` folder.

### Option 2: Self-Hosted `.crx` with Auto-Updates (Windows Chrome)
Standard Windows Chrome blocks drag-and-dropping off-store `.crx` files with `REQUIRED_PROOF_MISSING`. To install the self-hosted `.crx` with automatic updates from GitHub Pages, run this in an **Administrator** PowerShell window:

```powershell
$path = "HKLM:\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist"
New-Item -Path $path -Force | Out-Null
Set-ItemProperty -Path $path -Name "1" -Value "mkggikcbijhkmkhppgiphbdiecmlhpno;https://cursedvector.github.io/auto-acadally/updates.xml"
```

Then restart Chrome (or open `chrome://policy` → **Reload policies**). Chrome will install and auto-update the extension from `https://cursedvector.github.io/auto-acadally/updates.xml`.

To uninstall later (Administrator PowerShell):

```powershell
Remove-ItemProperty -Path "HKLM:\SOFTWARE\Policies\Google\Chrome\ExtensionInstallForcelist" -Name "1"
```

### Option 3: Self-Hosted `.crx` Drag-and-Drop (Brave / Chromium / Linux Chrome)
1. Download `acadally-quiz-solver.crx` from [Releases](https://github.com/cursedvector/auto-acadally/releases) or [`docs/acadally-quiz-solver.crx`](https://cursedvector.github.io/auto-acadally/acadally-quiz-solver.crx).
2. Open `brave://extensions` (or `chrome://extensions` on Linux/Chromium) and turn **ON** **Developer mode**.
3. **Drag and drop** the `.crx` file onto the Extensions page and click **Add extension**.
4. The extension will automatically check `https://cursedvector.github.io/auto-acadally/updates.xml` for new versions.

---

## Setup & Usage

1. Get a free Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey).
2. Click the extension icon in your toolbar, paste your **Gemini API Key**, and choose a model:
   - `gemini-3.5-flash-lite` (fastest)
   - `gemini-3.5-flash` (recommended for visual/diagram questions)
   - `gemini-3.5-pro` (highest reasoning)
3. Toggle your preferences:
   - **Highlight answer on page**
   - **Auto-click answer option**
   - **Auto-solve entire quiz**
   - **Auto-continue & start next quest on chapter page**
4. Open `app.acadally.com` and use the floating **Solve Question** or **Auto Boost** buttons in the bottom-right corner (or press **`Alt+Shift+S`**).

---

## Privacy & API Key Storage

- Your Gemini API key is stored locally on your device in `chrome.storage.local` (never synced to the cloud and never included in this repository).
- Requests are sent directly from the extension's background service worker to `generativelanguage.googleapis.com` using the `x-goog-api-key` header.
- Use the **Clear** button in the popup anytime to remove your saved key.

---

## Releasing Updates (Maintainers)

1. Bump `"version"` in `manifest.json` (e.g., `"1.0.0"` → `"1.0.1"`).
2. Run the release script in Git Bash (requires `key.pem` in the project root):
   ```bash
   bash scripts/release.sh
   ```
3. Commit and push to `main`:
   ```bash
   git add -A
   git commit -m "Release v1.0.1"
   git push
   ```
