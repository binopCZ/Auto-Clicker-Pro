Auto Clicker 4.0.2 — Chrome Manifest V3
========================================

A local Chrome extension for automating clicks on web pages.

Install in Chrome:
1. Download or extract this repository folder.
2. Open chrome://extensions
3. Enable Developer mode.
4. Click "Load unpacked" and select the extracted folder.

Quick start:
1. Open the web page where you want to use Auto Clicker.
2. Click the Auto Clicker toolbar icon. Chrome grants access to the current
   tab through the activeTab permission.
3. Click "+ Pick targets" (or press Alt+Shift+P).
4. Select the page elements you want to operate on and finish picking.
5. Set the interval and click Start (Alt+Shift+S).

Features:
- Multi-target selection and per-target settings.
- 50 ms default interval, configurable down to 10 ms (100 CPS theoretical maximum).
- Recorded macro pauses replay at their captured intervals without added timing variation.
- Sequential and parallel click modes.
- Per-site profiles, import/export, and four UI languages.
- Countdown, pause/resume, ESC and mouse-movement safety controls.
- Floating Mini-HUD and click telemetry.
- Click recording and target testing. Recorded intervals are measured between clicks; the final repeat gap uses the configured default interval.
- Correct mouse button state in generated mouse and pointer events.
- On-demand page-script injection using activeTab; no blanket <all_urls>
  host permission and no always-on content script on every website.

Permissions:
- activeTab: temporary access to the active tab after the user invokes the
  extension, so the extension can operate on the selected page.
- scripting: inject the extension's page logic into that active tab on demand.
- storage: save settings, profiles, and recorded targets locally.
- sidePanel: provide Chrome's side panel interface.

Technical limitation:
The click engine dispatches synthetic DOM events from the page context.
Websites can distinguish them from physical user input (for example,
Event.isTrusted is false). Chrome extensions cannot turn these page events
into guaranteed trusted physical mouse input or control arbitrary desktop apps.

Development checks:
- Run unit tests with Node.js 22+: `node --test`.
- GitHub Actions validates tests, manifest JSON, and JavaScript syntax.
- Manual Chrome interaction testing is required before publishing a release.

Keyboard shortcuts:
- Start / Stop: Alt+Shift+S
- Pick Targets: Alt+Shift+P
- Pause / Resume: Alt+Shift+X
- Toggle Mini-HUD: Alt+Shift+H

2027 · by Binop · https://ko-fi.com/binop
