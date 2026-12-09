# 0011 Quality office record

Spec: `specs/active/0011-ajan-dogrudan-proje-acma.md` (Signed, Lane 3) · Head: ed655eb · Base: 95490e9 · Date: 2026-12-05
Inputs: `0011-qa.md` (rounds on 76c6f84 and 5e0461f), `0011-appsec.md` (code rounds 1-2), `0011-folds.md`. QA's AC table is referenced, not copied; evidence below is QA's or AppSec's, not produced here. This record reads reports and runs `git` queries only.

## 1. Traceability: REQ -> AC -> test -> evidence

Mapping REQ -> AC is from spec §7 (threat table) and §8 text. Evidence column points to the QA table row (`0011-qa.md`, "Criterion to evidence").

| REQ | AC | Test (spec §8 / QA) | Evidence | Status |
|---|---|---|---|---|
| REQ-1 | AC-1 | `claude-connect.test.ts`, web `agentsLib.test.ts`, `tokenModal.test.tsx` | QA row AC-1, broken-by-mutation | MET (QA) |
| REQ-2 | AC-2 | `test/agents/write-projects-grant.test.ts` | QA row AC-2, mutation: ttl and `'*'` checks | MET (QA) |
| REQ-3 | AC-2 | same file, gate + write:projects 422 | QA row AC-2 | MET (QA) |
| REQ-4 | AC-4 | `direct.test.ts` happy path | QA row AC-4 | MET (QA) |
| REQ-5 | AC-4, AC-8 | `direct.test.ts` (internal, created_by; strict extra fields 422) | QA rows AC-4, AC-8 | MET (QA) |
| REQ-6 | AC-3 | domain `authz.test.ts`, `direct.test.ts`, `agent-forbidden.test.ts` | QA row AC-3, mutation | MET (QA) |
| REQ-7 | AC-7 | `direct.test.ts` AC-7 (4 tests) | QA row AC-7, mutation | MET (QA) |
| REQ-8 | AC-9 | `direct.test.ts` idempotency | QA row AC-9 (not mutation-checked) | MET (QA) |
| REQ-9 | AC-10 | `direct.test.ts`, `policy.test.ts` | QA row AC-10, mutation | MET (QA) |
| REQ-10 | AC-10 | project-scope `set` -> 422 `global_only` | QA row AC-10 | MET (QA) |
| REQ-11 | AC-11 | `direct.test.ts` quota, inTransaction spy, +24h boundary | QA row AC-11, mutation `>=`->`>` | MET (QA) |
| REQ-12 | AC-6 | `direct.test.ts` atomicity (2 throw injections) | QA row AC-6 | MET (QA) |
| REQ-13 | AC-12 | `direct.test.ts` notification | QA row AC-12 | MET (QA) |
| REQ-14 | AC-5 | `direct.test.ts` audit + `verifyAudit` | QA row AC-5 | MET (QA) |
| REQ-15 | AC-8 | `capture-tools.test.ts`, `direct.test.ts` (SR1, SRABCD, sr, S) | QA row AC-8, mutation | MET (QA) |
| REQ-16 | AC-3 | no delete route/tool; `PATCH` archive 403 `agent_not_allowed` | QA row AC-3 | MET (QA) |
| REQ-17 | AC-7 | pending request approved after direct create -> `code_taken` | QA row AC-7, mutation | MET (QA) |
| REQ-18 | AC-7 | CEO `POST /projects:init` on agent project -> 409 | QA row AC-7 | MET (QA) |
| REQ-19 | AC-8 | multiline title, U+0007 customerName -> 422 | QA row AC-8, mutation | MET (QA) |
| REQ-20 | AC-8 | agentkit `forCeo` escape test | QA row AC-8 | MET (QA) |
| (no REQ: data/web/docs) | AC-13 | `migrate.test.ts`, `transfer/roundtrip.test.ts` | QA row AC-13; `migration-lint` not run by QA | PARTIAL: UNPROVEN for lint |
| (no REQ: web/§4) | AC-14 | `policies.test.tsx`, `tokenModal.test.tsx`, `setup.test.tsx`, snapshot, `tsc -b` | QA row AC-14 + round 2; IA-2 folds: `npm run verify:quick` EXIT 0 at cfc496a | `check --fast` UNPROVEN (substituted, see Breaks) |
| (no REQ: docs) | AC-15 | grep | QA row AC-15 | MET (QA) |

Fresh runs (per QA): server 207 passed, domain 161 passed, web 815 passed (round 2, 5e0461f), `tsc -b` clean.

## 2. Break checks

- Requirement without AC: none; REQ-1..20 all map to an AC.
- AC without test: none. AC-15 is grep-based by design (doc evidence).
- Orphan tests: none reported by QA ("tests verifying implementation instead of behavior: none").
- Stale evidence (head ed655eb vs report heads):
  - QA round 1 on 76c6f84, round 2 on 5e0461f. `git diff --name-only 5e0461f HEAD` = only `docs/kanit/0011-{appsec,folds,qa}.md`; no code, test or package file changed after 5e0461f. Round 2 evidence is current for code. Round 1 evidence for files touched by the fix commit 116a113 is superseded by round 2.
  - AppSec round 2 diff 2f1d07b..5e0461f covers `apps` only; same code state as head. Current.
  - `0011-appsec.md` says "Kod tur 1 baş 76c6f84" but AppSec round 2 was not at head ed655eb itself; the only later changes are docs. Accepted, no code drift.
- Broken links in chain:
  1. AC-1 map names `AgentPanel.lib.test.ts` (file absent); coverage in `agentsLib.test.ts` (QA-4, INFO, spec text stale; spec is signed and not edited).
  2. AC-14 `harness/bin/check --fast` does not exist in repo (IA-2); `npm run verify:quick` used instead. The criterion text is not met literally; substitute run recorded by auditor, exit 0 on cfc496a, code unchanged since. Needs CEO or auditor acceptance as substitute.
  3. AC-13 `migration-lint` clause: QA states "not run". Folds do not show a later run. UNPROVEN.
  4. AC-14 "tam check PR başında bir kez" (full check once at PR head): not yet run; belongs to delivery chain.
  5. Browser rendering of §4 states: QA-3, UNPROVEN, accepted residual (INFO in QA round 2, LOW in folds/IA-4; severity label inconsistent between QA and audit, count is 1 either way).
  6. Folds rows QA-3/4/6 and AS-C-1/2 name gate reports (`0011-qa.md`, `0011-appsec.md`) in the "Kod incelemesi" section; QA round 2 noted missing paths, now present in folds. Closed.
  7. QA-6: design draft still says "N CEO kararı" (not an AC target, no effect).

Fold trace (checked): all 21 gate-1 rows carry a finding id and spec section/AC; none loosens a criterion, lane or Unlocks (confirms QA). AS-1..AS-4 verified closed in code by AppSec round 1 (file:line in `0011-appsec.md`). AS-5, AS-6, AS-7 handled as spec text (K-c, K-a) and AC-11. SC-1..13 and AB-1..6 trace to spec sections; code verification of AB-1 (ADR-0010, three comment sites) by AC-15 grep.

## 3. Compliance checklist (no legal opinion)

| Area | Finding | Status |
|---|---|---|
| Personal data: new data? | One new free-text field with possible personal data: `customerName` (<= 200, single line), plus free-text title/description (spec §6, §7 row "Kişisel veri"). Stored in the existing `project` table, `internal` visibility, not written to logs (spec §7). Agent id and token id enter the audit payload (already existing personal-or-pseudonymous identifiers). No special category (identity, health, payment, location, children) in the spec. The spec has no dedicated data table (purpose, retention, deletion path, transfer) for `customerName`; it states only visibility and log exclusion. | LAWYER REQUIRED: whether `customerName` is personal data and whether the existing privacy notice covers agent-entered values; spec lacks purpose/retention/deletion statement (see gap G-1) |
| Deletion path | No delete for agent projects: archive only, CEO only (REQ-16, out of scope: permanent delete, A-1). Data stays in DB while archived. Erasure on request for `customerName` therefore has no stated path in this spec. | LAWYER REQUIRED (path is a legal question; gap G-1) |
| Audit retention | `agentCreateProject` audit rows are anchored in the hash chain (ADR-0004, REQ-14); `denied` rows written outside the transaction. No retention period or purge rule appears in the spec or in ADR-0004/0005 grep (`retention`/`saklama`: no hit). Chain anchoring makes selective deletion detectable (`verifyAudit`). | NOT VERIFIED: no retention period defined; LAWYER REQUIRED for the period (gap G-2) |
| Third-party transfer | None: self-hosted server, no new external call, no env or infra (spec Summary "Etki"). CEO notification via existing notifier. | MET (spec Summary; AppSec round 1 found no new external call) |
| Dependency licenses | `git diff --name-only 95490e9 HEAD` filtered for `package.json`, `package-lock.json`, `pnpm-lock`, `yarn.lock`, `*.csproj`, `*.props`: no match (exit 1), in the root, `apps/*`, `packages/*`. (`packages/api-contract/{openapi,mcp-tools}.json` are generated contracts, not manifests.) AppSec states "paket dosyası değişmedi". No new dependency, so no new licenses. Existing licenses not re-extracted here (no `npm ls` run; no new input). | MET (git diff 95490e9..ed655eb, no manifest change) |
| Store rules | No mobile or store work. | NOT APPLICABLE (web and server only) |
| Security reference | AppSec code round 1 PASS (INFO x2), round 2 PASS no new finding; both at or equal to the current code state. 0 CRITICAL/HIGH/MEDIUM. Residual INFO: AS-C-1 (Unicode line/bidi chars pass single-line rule; markdown-escaped), AS-C-2 (onDecided check outside write tx). Not scanned: dependency audit, secret history scan, DAST. | MET (`0011-appsec.md`); scans listed above NOT RUN |
| Accessibility | QA-2 (aria-label on span) fixed and mutation-verified in round 2. No axe run recorded; jsdom component tests only. | NOT MET as axe evidence: UNPROVEN (no axe result; QA-3) |
| Residual risks accepted | K-a..K-f signed by CEO; AS-C-1, AS-C-2, QA-3 recorded in folds. Open LOWs/INFO = 1 LOW (QA-3), limit 3. No open MEDIUM. | MET (`0011-folds.md`, IA-4) |

## 4. Gaps

- G-1 Personal data: spec has no data table (purpose, retention, deletion path) for `customerName` and free-text. Per playbook, this is a Type 1 return item when user data exists; here the data is business-contact free text in a single-tenant internal tool, flagged not blocked. CEO decides; legal assessment to a lawyer.
- G-2 Audit retention period undefined.
- G-3 AC-13 `migration-lint` not shown run; AC-14 `check --fast` absent (substitute `verify:quick`); full `check` at PR head pending.
- G-4 No axe/browser evidence (QA-3).
- G-5 Spec text stale in two places (`AgentPanel.lib.test.ts` name; design draft "N CEO kararı"); signed spec not edited.

## Result

OPEN ITEMS (4): G-1 and G-2 LAWYER REQUIRED; G-3 and G-4 UNPROVEN. Requirement chain REQ-1..20 -> AC -> test -> evidence is complete and current for code at ed655eb. No legal verdict is given. No finding blocks delivery by itself; CEO decides on G-1..G-4.
