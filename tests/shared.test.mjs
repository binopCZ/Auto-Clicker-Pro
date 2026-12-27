const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const context = { console, Math, Date, Number, String, Boolean, Array, Set, RegExp };
context.globalThis = context;
vm.runInNewContext(fs.readFileSync(new URL('../shared.js', import.meta.url), 'utf8'), context);
const AC = context.ACShared;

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
    button: 'not-a-button',
    enabled: false,
    fallbacks: [{ kind: 'testid', value: '  submit-button ' }, null],
  });
  assert.equal(target.label, 'Submit');
  assert.equal(target.intervalMs, 20);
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

test('sampleDelay never returns a value below the 20ms minimum', () => {
  for (const type of ['uniform', 'gaussian']) {
    for (let i = 0; i < 100; i += 1) {
      assert.ok(AC.sampleDelay(20, 500, type) >= 20);
    }
  }
});
