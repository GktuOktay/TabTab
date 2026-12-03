import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluate } from './audit-gate.mjs';

const NOW = new Date('2026-12-03T00:00:00Z');
const adv = (id, name = 'cross-spawn', severity = 'high') => ({
  vulnerabilities: {
    [name]: {
      name, severity,
      via: [{ source: 1, name, title: 't', url: `https://github.com/advisories/${id}`, severity }],
    },
    parent: { name: 'parent', severity, via: [name] },
  },
});
const entry = (o = {}) => ({ id: 'GHSA-ghv9-86vm-4v8m', package: 'cross-spawn', reason: 'r', expires: '2027-01-02', ...o });

test('clean audit passes', () => {
  assert.equal(evaluate({ vulnerabilities: {} }, [], NOW).ok, true);
});
test('unlisted advisory fails', () => {
  const r = evaluate(adv('GHSA-aaaa-bbbb-cccc'), [entry()], NOW);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /GHSA-aaaa-bbbb-cccc/);
});
test('listed and not expired passes and reports applied exception', () => {
  const r = evaluate(adv('GHSA-ghv9-86vm-4v8m'), [entry()], NOW);
  assert.equal(r.ok, true);
  assert.match(r.applied.join('\n'), /GHSA-ghv9-86vm-4v8m/);
});
test('listed and expired fails', () => {
  const r = evaluate(adv('GHSA-ghv9-86vm-4v8m'), [entry({ expires: '2026-12-02' })], NOW);
  assert.equal(r.ok, false);
  assert.match(r.errors.join('\n'), /expired/i);
});
test('expired entry fails even when advisory no longer present', () => {
  const r = evaluate({ vulnerabilities: {} }, [entry({ expires: '2026-12-02' })], NOW);
  assert.equal(r.ok, false);
});
test('expiry day itself still valid', () => {
  assert.equal(evaluate(adv('GHSA-ghv9-86vm-4v8m'), [entry({ expires: '2026-12-03' })], NOW).ok, true);
});
for (const [name, bad] of [
  ['missing reason', entry({ reason: '' })],
  ['missing id', entry({ id: undefined })],
  ['bad id format', entry({ id: 'CVE-1' })],
  ['bad date', entry({ expires: 'soon' })],
  ['impossible date', entry({ expires: '2027-02-30' })],
  ['missing package', entry({ package: undefined })],
  ['not an object', 'x'],
]) {
  test(`malformed entry fails: ${name}`, () => {
    const r = evaluate(adv('GHSA-ghv9-86vm-4v8m'), [bad], NOW);
    assert.equal(r.ok, false);
    assert.match(r.errors.join('\n'), /malformed/i);
  });
}
test('non-array exceptions file fails', () => {
  assert.equal(evaluate({ vulnerabilities: {} }, {}, NOW).ok, false);
});
test('package mismatch does not exempt', () => {
  assert.equal(evaluate(adv('GHSA-ghv9-86vm-4v8m', 'other'), [entry()], NOW).ok, false);
});
test('any severity fails when unlisted (npm audit default level is low)', () => {
  assert.equal(evaluate(adv('GHSA-aaaa-bbbb-cccc', 'x', 'low'), [], NOW).ok, false);
});
test('audit error payload fails', () => {
  assert.equal(evaluate({ error: { code: 'ENOTFOUND' } }, [entry()], NOW).ok, false);
});
