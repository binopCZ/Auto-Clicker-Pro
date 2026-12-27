import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const manifest = JSON.parse(readFileSync(resolve(root, 'manifest.json'), 'utf8'));

test('Chrome Web Store build requests only required limited permissions', () => {
  assert.deepEqual(
    [...manifest.permissions].sort(),
    ['activeTab', 'scripting', 'sidePanel', 'storage']
  );
  assert.equal(Object.hasOwn(manifest, 'host_permissions'), false);
  assert.equal(Object.hasOwn(manifest, 'optional_host_permissions'), false);
  assert.equal(Object.hasOwn(manifest, 'content_scripts'), false);
  assert.doesNotMatch(JSON.stringify(manifest), /<all_urls>|debugger/);
});

test('Trusted Debugger input is not part of the store build', () => {
  const background = readFileSync(resolve(root, 'background.js'), 'utf8');
  const content = readFileSync(resolve(root, 'content.js'), 'utf8');
  const popupHtml = readFileSync(resolve(root, 'popup.html'), 'utf8');
  const popupJs = readFileSync(resolve(root, 'popup.js'), 'utf8');

  assert.doesNotMatch(background, /chrome\.debugger|AC_TRUSTED_CLICK|AC_DEBUGGER_/);
  assert.doesNotMatch(content, /trustedClick|AC_TRUSTED_CLICK|AC_DEBUGGER_/);
  assert.doesNotMatch(popupHtml, /trusted-click-toggle|Trusted hardware click/i);
  assert.doesNotMatch(popupJs, /trusted-click-toggle|trustedClick/);
});
