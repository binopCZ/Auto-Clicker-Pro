import test from 'node:test';
import assert from 'node:assert/strict';
import '../shared.js';

const AC = globalThis.ACShared;

test('clampNumber safely bounds numeric input and uses fallback for invalid input', () => {
  assert.equal(AC.clampNumber('25', 20, 100, 50), 25);
  assert.equal(AC.clampNumber(-10, 20, 100, 50), 20);
  assert.equal(AC.clampNumber(999, 20, 100, 50), 100);
  assert.equal(AC.clampNumber('nope', 20, 100, 50), 50);
});

test('normalizeTarget sanitizes target fields and button type', () => {
  const target = AC.normalizeTarget({
    label: '  Submit  ',
    selector: '#submit',
    intervalMs: 1,
    fixedInterval: true,
    button: 'not-a-button',
    enabled: false,
    fallbacks: [{ kind: 'testid', value: '  submit-button ' }, null],
  });
  assert.equal(target.label, 'Submit');
  assert.equal(target.intervalMs, 10);
  assert.equal(target.fixedInterval, true);
  assert.equal(target.button, 'default');
  assert.equal(target.enabled, false);
  assert.equal(target.fallbacks.length, 1);
  assert.equal(target.fallbacks[0].value, 'submit-button');
});

test('migrateConfig upgrades legacy settings and keeps a valid profile', () => {
  const config = AC.migrateConfig({ intervalMs: 250, button: 'right', lang: 'cs' });
  assert.equal(config.version, 3);
  assert.equal(config.lang, 'cs');
  assert.equal(config.profiles.length, 1);
  assert.equal(config.profiles[0].intervalMs, 250);
  assert.equal(config.profiles[0].button, 'right');
  assert.equal(config.activeProfileId, 'default');
});

test('matchUrlPattern supports case-insensitive substring and wildcard matching', () => {
  assert.equal(AC.matchUrlPattern('https://example.com/shop', 'EXAMPLE.COM'), true);
  assert.equal(AC.matchUrlPattern('https://example.com/shop', '*://example.com/*'), true);
  assert.equal(AC.matchUrlPattern('https://other.com/', '*://example.com/*'), false);
  assert.equal(AC.matchUrlPattern('', '*'), false);
});

test('sampleDelay never returns a value below the 10ms minimum', () => { 
  assert.equal(AC.sampleDelay(50, 0), 50);
  assert.equal(AC.sampleDelay(10, 0), 10);
  for (const type of ['uniform', 'gaussian']) {
    for (let i = 0; i < 100; i += 1) {
      assert.ok(AC.sampleDelay(10, 500, type) >= 10);
    }
  }
});

test('mouseButtonState exposes the correct button and pressed-button bitmask', () => {
  assert.deepEqual(AC.mouseButtonState('left'), { button: 0, buttons: 1 });
  assert.deepEqual(AC.mouseButtonState('double'), { button: 0, buttons: 1 });
  assert.deepEqual(AC.mouseButtonState('right'), { button: 2, buttons: 2 });
  assert.deepEqual(AC.mouseButtonState('middle'), { button: 1, buttons: 4 });
  assert.deepEqual(AC.mouseButtonState('default'), { button: 0, buttons: 1 });
});

test('new profiles use a 50ms interval and fixed timing by default', () => {
  const profile = AC.createProfile();
  assert.equal(profile.intervalMs, 50);
  assert.equal(profile.jitterMs, 0);
});

test('missing target intervals default to 50ms', () => {
  const target = AC.normalizeTarget({ selector: '#target' });
  assert.equal(target.intervalMs, 50);
  assert.equal(target.fixedInterval, false);
});

test('trustedClick defaults to false and preserves true override', () => {
  assert.equal(AC.createProfile().trustedClick, false);
  assert.equal(AC.createProfile({ trustedClick: true }).trustedClick, true);
  const cfg = AC.migrateConfig({
    version: 3,
    lang: 'en',
    activeProfileId: 'p1',
    profiles: [{ id: 'p1', name: 'CPS', trustedClick: true }],
  });
  assert.equal(cfg.profiles[0].trustedClick, true);
});

