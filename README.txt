Auto Clicker 4.2.0 — Chrome Manifest V3
========================================

A local Chrome extension for automating repeated clicks on web pages.

Install in Chrome:
1. Download or extract this repository folder.
2. Open chrome://extensions
3. Enable Developer mode.
4. Click "Load unpacked" and select the extracted folder.

Quick start:
1. Open the web page where you want to use Auto Clicker.
2. Click the Auto Clicker toolbar icon, or invoke one of its keyboard shortcuts.
   This grants temporary activeTab access to the selected tab.
3. Select one or more target elements on the page and click Done.
4. Set the interval (down to 10 ms / 100 CPS) and click Start (Alt+Shift+S).

Features:
- Multi-target selection (including clickable containers) and per-target settings.
- Standard click mode with a 50 ms default interval and a 10 ms minimum.
- Macro recording and playback with recorded inter-click pauses.
- Sequential and parallel click modes.
- Per-site profiles with automatic URL matching and JSON import/export.
- Four UI languages (EN, ES, DE, CS).
- Countdown, pause/resume, ESC and mouse-movement safety controls.
- Floating Mini-HUD and click telemetry.

Permissions:
- activeTab: temporary access to the tab the user explicitly invokes the extension on.
- scripting: inject the page engine into that active tab on demand.
- storage: save settings, profiles, and recorded targets locally.
- sidePanel: provide Chrome's side panel interface.

Privacy and access model:
- No <all_urls> host permission.
- No always-on content script running on every website.
- No debugger permission or Trusted Click mode.
- The extension injects its page engine only after the user invokes the toolbar action
  or a keyboard shortcut for the current tab.
- After switching to a different website or tab, invoke the extension again to grant
  access to that tab. If you use the side panel directly on a tab that has not been
  granted access, click the toolbar icon or use a keyboard shortcut first.

Technical limitation:
The click engine dispatches synthetic DOM events. Websites can distinguish these
from physical user input (for example, Event.isTrusted is false), and some sites
may ignore automated clicks or apply their own restrictions. Chrome's debugger-based
trusted hardware click mode is not included in this Chrome Web Store build.

Development checks:
- Run unit tests with Node.js 22+: node --test
- GitHub Actions validates tests, manifest JSON, JavaScript syntax, and the
  store-build permission policy.

Keyboard shortcuts:
- Start / Stop: Alt+Shift+S
- Pick Targets: Alt+Shift+P
- Pause / Resume: Alt+Shift+X
- Toggle Mini-HUD: Alt+Shift+H

2027 · by Binop · https://ko-fi.com/binop
