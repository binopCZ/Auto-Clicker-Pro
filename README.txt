Auto Clicker — v4 development branch (Chrome Manifest V3)
==========================================================

This branch is the isolated development track for the next major release.
The stable `main` branch is not modified by development commits.

Install in Chrome:
1. Download or extract this repository folder.
2. Open chrome://extensions
3. Enable Developer mode.
4. Click "Load unpacked" and select the extracted folder.

Quick start:
1. Open a web page and click the Auto Clicker extension icon.
2. Click "+ Pick targets" (or press Alt+Shift+P).
3. Select the page elements you want to operate on and finish picking.
4. Set the interval and click Start (Alt+Shift+S).

Current functionality:
- Multi-target selection and per-target settings.
- Sequential and parallel click modes.
- Per-site profiles, import/export, and four UI languages.
- Countdown, pause/resume, ESC and mouse-movement safety controls.
- Floating Mini-HUD and click telemetry.
- Click recording and target testing.

Important technical limitation:
This extension dispatches synthetic DOM events from the page context. Websites can
distinguish them from physical user input (for example, Event.isTrusted is false),
and browser security prevents an extension content script from guaranteeing a
physical mouse click or controlling arbitrary desktop applications.

Development checks:
- Run unit tests with `node --test` (Node.js 22+ recommended).
- GitHub Actions checks tests, manifest JSON, and JavaScript syntax on pushes
  to this branch and pull requests targeting main.

Planned v4 work:
- Expand regression coverage and harden event handling.
- Improve recorder into an editable, replayable macro workflow.
- Add resilient target resolution and explicit run diagnostics.
- Refine the interface around saved automation workflows.

Keyboard shortcuts:
- Start / Stop: Alt+Shift+S
- Pick targets: Alt+Shift+P
- Pause / Resume: Alt+Shift+X
- Toggle Mini-HUD: Alt+Shift+H

2027 · by Binop · https://ko-fi.com/binop
