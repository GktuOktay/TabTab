// CI audit gate: `npm audit --omit=dev --json` with a time-boxed allowlist.
// Matches bare `npm audit` default: any severity (level "low") fails unless listed.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ID_RE = /^GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/;

function validDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T23:59:59Z`);
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== s ? null : d;
}

export function evaluate(audit, exceptions, now = new Date()) {
  const errors = [];
  const applied = [];
  if (!Array.isArray(exceptions)) {
    return { ok: false, errors: ['malformed exceptions file: expected a JSON array'], applied };
  }
  const valid = [];
  exceptions.forEach((e, i) => {
    const ok = e && typeof e === 'object' && ID_RE.test(e.id) &&
      typeof e.package === 'string' && e.package.trim() &&
      typeof e.reason === 'string' && e.reason.trim() && validDate(e.expires);
    if (!ok) errors.push(`malformed exception entry #${i}: needs id (GHSA-xxxx-xxxx-xxxx), package, reason, expires (YYYY-MM-DD)`);
    else valid.push(e);
  });
  if (!audit || typeof audit !== 'object' || audit.error || typeof audit.vulnerabilities !== 'object') {
    errors.push('npm audit did not return a usable report (registry/network error?)');
    return { ok: false, errors, applied };
  }
  const found = new Map(); // id -> package
  for (const v of Object.values(audit.vulnerabilities)) {
    for (const via of v.via ?? []) {
      if (via && typeof via === 'object') {
        const id = String(via.url ?? '').split('/').pop();
        found.set(id || `source-${via.source}`, via.name ?? v.name);
      }
    }
  }
  for (const e of valid) {
    if (validDate(e.expires) < now) errors.push(`exception ${e.id} (${e.package}) expired on ${e.expires}: fix or renew with CEO approval`);
  }
  for (const [id, pkg] of found) {
    const e = valid.find((x) => x.id === id && x.package === pkg);
    if (!e) errors.push(`unlisted advisory ${id} in ${pkg}`);
    else if (validDate(e.expires) >= now) applied.push(`${id} (${pkg}) excepted until ${e.expires}: ${e.reason}`);
  }
  return { ok: errors.length === 0, errors, applied };
}

function main() {
  const exceptions = JSON.parse(readFileSync(new URL('./audit-exceptions.json', import.meta.url), 'utf8'));
  const r = spawnSync('npm', ['audit', '--omit=dev', '--json'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  let audit;
  try { audit = JSON.parse(r.stdout); } catch { audit = null; }
  const res = evaluate(audit, exceptions);
  res.applied.forEach((l) => console.log(`audit exception applied: ${l}`));
  res.errors.forEach((l) => console.error(`audit FAIL: ${l}`));
  console.log(res.ok ? 'audit gate: pass' : 'audit gate: FAIL');
  process.exit(res.ok ? 0 : 1);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
