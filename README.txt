Auto Clicker 4.1 — Chrome Manifest V3
======================================

A fast, 100% local Chrome extension for automating clicks on web pages.

Install in Chrome:
1. Download or extract this repository folder.
2. Open chrome://extensions
3. Enable Developer mode.
4. Click "Load unpacked" and select the extracted folder.

Quick start:
1. Open the web page where you want to use Auto Clicker.
2. Click the Auto Clicker toolbar icon (or press Alt+Shift+P).
3. Select one or more target elements on the page and click Done.
4. Set the interval (down to 10 ms / 100 CPS) and click Start (Alt+Shift+S).
5. For CPS tests or anti-bot sites (e.g. cpstest.org), enable
   "Trusted hardware click (CPS / anti-bot)" in Settings.

Features:
- Multi-target selection (smart container promotion for clickable div pads) and per-target settings.
- Trusted Click mode using Chrome Debugger native mouse events (isTrusted: true) for CPS tests and strict websites.
- Standard ultra-fast mode (50 ms default, down to 10 ms / 100 CPS) with throttled click ripples and cached visibility checks.
- Recorded macro pauses replay at their captured intervals without added timing variation.
- Sequential and parallel click modes.
- Per-site profiles with automatic URL matching, JSON import/export, and four UI languages (EN, ES, DE, CS).
- Countdown, pause/resume, ESC and mouse-movement safety controls.
- Floating Mini-HUD and click telemetry.

Permissions:
- activeTab & <all_urls>: automatic content-script readiness across tabs so keyboard shortcuts, Mini-HUD, and per-site profiles work seamlessly even after page reloads.
- scripting: inject the extension's page engine into open tabs right after installation or update.
- debugger: optional native mouse input (isTrusted: true) only when "Trusted hardware click" is enabled for a profile.
- storage: save settings, profiles, and recorded targets locally.
- sidePanel: provide Chrome's side panel interface.

Development checks:
- Run unit tests with Node.js 22+: `node --test`.
- GitHub Actions validates tests, manifest JSON, and JavaScript syntax.

Keyboard shortcuts:
- Start / Stop: Alt+Shift+S
- Pick Targets: Alt+Shift+P
- Pause / Resume: Alt+Shift+X
- Toggle Mini-HUD: Alt+Shift+H

2027 · by Binop · https://ko-fi.com/binop
