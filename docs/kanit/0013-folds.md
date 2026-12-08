# 0013 gate round 1: fold table (finding id -> section/AC changed)

Spec: `specs/active/0013-giris-gorsel-yenileme.md` (Draft, unsigned). Sources: spec-critic rows SC-1..12, appsec S-01..S-07, ux UX-1/UX-2. Decisions: main session (Type 2), 2026-12-08.
Note: the BA did not have the critic table text, only the main-session decision list. SC-2..SC-12 rows below are keyed by topic as listed in the brief; ids are given as a range where the one-to-one mapping was not stated.

| Finding | Severity | Decision | Changed |
|---|---|---|---|
| SC-1 | HIGH | `enter` default false; only LoginPage opts in (`art enter`); CodeFlowPage.tsx and AuthGate.tsx not edited | Summary Bulgu, REQ-9, REQ-11, §4 class contract, AC-8c (diff empty), AC-10, §8 P2a (AuthGate.tsx removed, LoginPage.tsx added), A-2 |
| SC-6 | - | SecurityTab tab order (input then toggle) accepted and stated; single prop names `showLabel`/`hideLabel` | REQ-14h, §4 (G-1 row, DOM order), §5, A-9, Summary Etki |
| UX-1 | - | Constant accessible name `Karakterleri göster` + `aria-pressed` (APG); no name switch | REQ-14b, §3, AC-7, A-7, §4 G-1 row (LoginPage passes same string to both labels), §8 U1 |
| UX-2 | - | Loading announcement out of scope | §10 G-7 (ii) |
| S-05 | - | busy not cleared if login throws (no try/finally): follow-up | REQ-15 (last sentence), §6 residual risk, §10 G-7 (i); evidence `LoginPage.tsx:32-36,43-47` verified |
| S-04 + SC-7 | - | reset `shown=false` on submit, `pagehide`, `visibilitychange` hidden; hide native reveal `::-ms-reveal`/`::-ms-clear` | REQ-14e,g, §6 (2), AC-7, §8 P2b (`ui.css`) |
| S-01 | - | `spellCheck={false} autoCapitalize="off" autoCorrect="off"` always | REQ-14f, §6 (2), AC-7, Summary Bulgu (LoginPage.tsx:55 had none) |
| S-03 | - | AC-7 asserts `autocomplete=current-password`, `required`, username `autocomplete=username` | REQ-14c, AC-7 (username autoComplete verified existing at `LoginPage.tsx:54`) |
| S-02 | - | class-only SVG; no style attr/`<style>`/`<script>`/`<foreignObject>`/`<use>`/`on*=`/`dangerouslySetInnerHTML`; delays via classes | §4 "SVG güvenlik kuralı", REQ-2 scope, §6 (3), AC-2; `0013-art-direction.md` §3 line replaced, §5 Loading row marked SUPERSEDED (spinner on the button, REQ-15) |
| SC input focus ring | - | wrapper `:focus-within` box-shadow | REQ-6b, AC-5(b), §3 |
| SC name elements | - | `.auth-enter` on `.auth-shell`; `.auth-art` = aria-hidden panel div; `.auth-art *`, `.auth-enter .auth-card`, `.auth-error` named | §4 class contract, REQ-5, REQ-7, AC-4 |
| SC per-case e2e motion setup | - | each case new context: `addInitScript` `localStorage['tabtab-hareket']` + `emulateMedia`; app always writes data-motion (`preferences.ts:79-89`), so "data-motion absent" case replaced by "store empty + OS reduce" | AC-6, §8 P3, A-5 |
| SC Bulgu correction | - | `reduced` does not stop literal loops (`tokens.css:69,72`); `off` stops everything incl. `.spin` (`:71`); OS reduce stops all but `.spin` (`:76`), `.spin` 1.6 s (`ui.css:45`) | Summary Bulgu (motion bullet) |
| SC `.spin` under off | - | `.spin` out of REQ-7 selectors; existing behavior kept (off: static arc; verified `tokens.css:71`) | REQ-7, §4 selectors, AC-6 (".spin dışında") |
| SC contrast | - | unit check on token pairs, WCAG formula; A-6 non-gating | AC-12(b) (`auth-contrast.test.ts`), A-6, §8 P2a |
| SC REQ-15 vs A-8 + passkey | - | REQ-15 covers passkey busy; AC-14 passkey case | REQ-15, §3, AC-14, A-8 |
| SC AC-5 | - | made discriminating (CSSTransition on hover, focus-within box-shadow diff, `auth-error-in` CSSAnimation); also corrected: `.btn` transition is an explicit list, not `all` (`ui.css:15`), and none under OS reduce (`ui.css:45`) | AC-5 |
| SC regex/parser/`all` | - | `rgba?\(`, `hsla?\(`; parser named (hand-written paren-counting, no new dependency); `all` banned in transition declarations | AC-2, AC-13, REQ-8 |
| SC G-6 evidence | - | real heights: `.btn` 36 px (`ui.css:15`), `.btn-lg` 44 (`:17`), `a.btn` min 44 (`:231`); CEO said "32 px" | §1 CEO kararları (4), §10 G-6, Summary Bulgu G-2; `0013-art-direction.md` §6 corrected |
| SC WP lists | - | LoginPage.tsx in P2a and P2b; AuthGate.tsx removed; new test files listed (`auth-contrast.test.ts`, `ui/ui.css`) | §8 P2a, P2b |
| SC AC-4 infinite loops | - | sum <= 800 ms over finite animations only; loops asserted separately (`iterations===Infinity`) | AC-4, REQ-5 |
| SC 880 px | - | 879 px strip, 880 px side by side | AC-1 |

## Round 2

| Finding | Severity | Decision | Changed |
|---|---|---|---|
| SC-2r2 | - | hex/rgba/hsla regex applies to property values only, not selectors | AC-2 |
| SC-8c | - | `docs/kanit/`, `docs/copy/` and the spec file exempt from the "only §8 files" diff rule | AC-8c |
| SC-10r2 | - | focus ring check: input wrapper `.input:focus-within` box-shadow; buttons/links outline width > 0 under `:focus-visible` | REQ-13, AC-9 |
| SC-12a | - | Sensitive area: none, with one-line reason (no auth logic/trust boundary change; password toggle appsec PASS) | header line 3 |
| Size | - | trimmed prose to stay <= 25 KB: Status line, Tarih line (context refs), §0 last sentence, Bulgu last bullet (list -> AC-8a) | header, Tarih, §0, Summary Bulgu |
| AC-11 | CEO 2026-12-08 | AC-11 (§7) | font istisnası @fontsource/inter (d2c2715); kaydeden: ana oturum |

Follow-up batch: G-3..G-7 (5 jobs, the batch cap): G-7 merges S-05 and UX-2.
Size: spec kept under 25 KB by trimming prose (no AC removed); ACs = 15; Summary 18 lines.
| AC-15 | CEO 2026-12-08 | AC-15 (§7) | gerçek kontrol komutları |
| POST-SIGN-TRIM | CEO 2026-12-08 | başlık, §0 | 7dedb10'daki boyut kırpması onaylandı (kriter/lane/Unlocks değişmedi) |
| QA-LOW-1 | defer | §10 | koyu tema busy düğme kontrastı, follow-up |
