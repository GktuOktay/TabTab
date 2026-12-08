# 0013 P1: Art direction for /giris (login) visual refresh

Date: 2026-12-08 | Author: product-designer | Input: spec 0013 REQ-1..13, §3, §4, A-3 | Status: direction approved by CEO 2026-12-08 (A-3 resolved). Q2 (32 px button) moved to follow-up spec; Q3 stays P2 note. Visual not verified (see end).

## 1. Direction (one line)

Abstract geometry in brand tones: a big tab motif (two tab-arrows, like the TabTab mark) between a floating card above and a three-column board below. No human figures, no text in the art, no photo, no binary file.

Why: the mark (`TabTabMark.tsx`: two arrow-to-bar glyphs, stroke) is already the identity; columns plus cards say "work board"; abstract = no copyright or culture load (A-3).

## 2. Layout

Class contract (spec §4): `.auth-page` > `.auth-shell` > [`.auth-art` (aria-hidden) , `.auth-card`].

| Viewport | Layout |
|---|---|
| >= 880 px | `.auth-shell` two columns, `grid-template-columns: minmax(360px, 1.1fr) minmax(400px, 1fr)`, max-width 1040 px, centered, gap 0, one rounded container (`--r-xl`, `--elev-2`, border `--border`). Left `.auth-art` full height (min 560 px). Right `.auth-card` on `--surface`, no own shadow inside the shell, padding 40px 32px, form width max 400 px, vertically centered. |
| < 880 px | `.auth-shell` single column. `.auth-art` becomes a strip on top: `height: 96px` (REQ-10 cap 120), full width, radius `--r-lg` on top corners, margin-bottom 12px. `.auth-card` below, max-width 400, existing padding 28/24. |
| 375x667 | 16 px page padding + 96 strip + 12 gap leaves the card top at about y=124; the card must show up to `Giriş yap` without scroll (REQ-10). The engineer measures it; if short, shrink strip to 72 px (still shows the motif band). |

SVG fit: `preserveAspectRatio="xMidYMid slice"`, `width/height:100%`. viewBox 480x560. The key motif band is at y 225..335 (centered) so the strip crop (about y 203..357 at 375 px wide) always shows the tab motif plus the card edge. Keep everything critical inside x 40..440.

`AuthGate` states and `CodeFlowPage`: no `.auth-art`, plain centered card (as today), no entrance (REQ-11).

## 3. Colors (existing tokens only, REQ-4)

No raw color in SVG. Color and motion come from CSS classes only (spec 0013 §4, AC-2: no `style` attribute, `<style>`, `<script>`, `<foreignObject>`, `<use>`, `on*=` handler or `dangerouslySetInnerHTML` in `AuthArt`; animation delays via classes such as `.art-d1..d3`). [Corrected after gate round 1; the earlier "use `style` or CSS classes" is withdrawn.]

| Role | Token | Light | Dark |
|---|---|---|---|
| Panel background | `--brand-soft` | #E9F2FF | #092957 |
| Motif stroke (main) | `--brand` | #0C66E4 | #579DFF |
| Board column fill | `--surface` at opacity .7 | #FFFFFF | #22272B |
| Column/card outline | `--border` | #091E4224 | #A6C5E229 |
| Card fill | `--surface` | #FFFFFF | #22272B |
| Card accent bars | `--brand-bold`? not defined: use `--info-bold`, `--teal-bold`, `--purple-bold` | #1D7AFC / #2898BD / #8270DB | #579DFF / #6CC3E0 / #9F8FEF |
| Orbs (soft circles) | `--info-bold` opacity .12 | | |
| Card lines (fake text bars) | `--text-subtlest` opacity .35 | | |

Note: `--brand-bold` does not exist; do not invent it. Contrast: the art is decorative (REQ-3, aria-hidden), exempt from 4.5:1. Motif `--brand` on `--brand-soft`: light about 4.9:1, dark about 5.2:1 (estimates, not measured; non-text 3:1 met). Form text contrast unchanged (existing `--text` on `--surface`). Colour is never the only signal: art carries no information.

## 4. Animation list

All use existing tokens: `--dur-slow` 320ms, `--dur` 200ms, `--dur-fast` 120ms, `--ease-out`. Only transform, opacity, stroke-dashoffset (REQ-8). Entrance keyframes have only a `from` block, with `both` fill: with animation off, the element is already in its final state (REQ-5, REQ-7).

Entrance (`.auth-enter`, total <= 560 ms incl. delays, cap 800):

| # | Element | Effect | Duration | Delay | Easing |
|---|---|---|---|---|---|
| E1 | `.art-motif` paths | stroke draw (`pathLength=1`, dashoffset 1 -> 0) | 480 ms (custom, literal) | 0 | `--ease-out` |
| E2 | `.art-col` x3 | opacity 0->1, translateY 12px -> 0 | `--dur-slow` | 0 / 80 / 160 ms | `--ease-out` |
| E3 | `.art-card` (board cards, floating card) | opacity 0->1, scale .96 -> 1 | `--dur` | 160 / 220 / 280 ms | `--ease-spring` |
| E4 | `.auth-card` | opacity 0->1, translateY 8px -> 0 | `--dur-slow` | 120 ms | `--ease-out` |

Ends at 480 ms (E1), 480 (E2), 480 (E3), 440 (E4). Form stays interactive throughout (no pointer-events change, no disabled state).

Loops (art only, low amplitude, start after entrance via `animation-delay: 600ms` and use literal durations, so they must be killed by explicit rule):

| # | Element | Effect | Duration | Easing | Count |
|---|---|---|---|---|---|
| L1 | `.art-tab2` (second arrow of motif) | translateX 0 -> 6px -> 0 ("tab" nudge) | 4 s | ease-in-out | infinite |
| L2 | `.art-float` (floating card) | translateY 0 -> -8px -> 0 | 6 s | ease-in-out | infinite |
| L3 | `.art-orb` x2 | scale 1 -> 1.08 -> 1, opacity .12 -> .18 -> .12; second orb offset delay -3s | 9 s | ease-in-out | infinite |

Micro (REQ-6a-c), outside the art:
- M1 button hover/press: background transition `--dur-fast` (existing `.btn`), `:active` transform `translateY(1px)`, `--dur-fast`.
- M2 input focus: border/ring transition `--dur-fast` (existing `.input`).
- M3 `.auth-error` shows: opacity 0 -> 1 and translateY -4px -> 0, `--dur`, `--ease-out`, once (the node mounts on error; keyframe `from` only). Also `translateX` shake is NOT used (vestibular).

Motion preference (REQ-7), written in `auth.css`:
- OS reduce and not `data-motion="full"`: `.auth-art *`, `.auth-enter, .auth-enter *`, `.auth-error` -> `animation: none`.
- `data-motion="reduced"` or `"off"`: same `animation: none` for the same selectors (global reduced rule does not stop literal infinite loops).
- `data-motion="full"`: everything runs even with OS reduce.
- Result when stopped: static final state, fully visible, no layout jump.
- SVG elements animated via CSS need `transform-box: fill-box; transform-origin: center;`.

## 5. State table (login screen)

| State | Art panel | Card | Actions | Copy keys |
|---|---|---|---|---|
| Idle | entrance, then loops L1-L3 | form as is | type, submit, links | existing keys, no new |
| Focus | unchanged | focused input gets focus ring (`--focus`), `:focus-visible` outline 2px offset 2px on all controls (REQ-13) | tab order username, password, `Giriş yap`, [passkey], links | none new |
| Loading (`busy`) | loops continue (decor), art does not react | submit disabled, `Bekleniyor...` **plus a spinner** (SUPERSEDED: "no spinner" is replaced by spec 0013 REQ-15/G-2; spinner is on the button only, not in the art) | none until done | existing busy label |
| Error (wrong password) | unchanged (no red in art) | `.auth-error` (`--danger-soft` bg, `--danger` text) enters via M3, `role="alert"` kept | edit and resubmit | server text verbatim |
| Origin notice | unchanged | `OriginNotice` as is, above/inside card | as is | existing |
| Passkey available | unchanged | extra button + hint, must fit 375 px | as is | existing |
| AuthGate loading / unreachable | no art | plain card, no animation | as is | existing |
| Unauthorized / success | n/a: redirect via `Navigate`, no screen of its own | n/a | n/a | n/a |
| Offline / empty | n/a: art is inline, no request (REQ-12); empty state does not exist on this screen | | | |

## 6. Platform and a11y

- Web only; no HIG/Material mapping. Touch targets: existing `.btn` is 36 px high (`ui.css:15` overrides the 32 px of `tokens.css:94`; corrected after gate round 1); on the login card the engineer should keep the submit at >= 40 px or confirm existing; out of P1 scope, flagged as open question Q2.
- Reading order: the art is first in DOM for the strip but `aria-hidden`; screen readers meet the card (`h1`) first. Focus order unchanged (no focusable art).
- No text in SVG; `<title>` is omitted on purpose because `aria-hidden="true"` (decor); `focusable="false"` set for old browsers.
- Text scaling: card grows, art is height-bound by panel; strip fixed px height does not clip text.
- Colour-only signal: none.

## 7. SVG markup draft (`AuthArt.tsx` source, JSX attribute names)

Colors come from CSS classes (`auth-art` section of `auth.css`) mapping to tokens, so no `#`/`rgb` appears. P2 puts these rules in `auth.css`; token mapping per class is in the comment table below the markup.

```tsx
export function AuthArt() {
  return (
    <svg
      className="auth-art-svg"
      viewBox="0 0 480 560"
      preserveAspectRatio="xMidYMid slice"
      aria-hidden="true"
      focusable="false"
    >
      {/* soft orbs (L3) */}
      <circle className="art-orb art-orb-a" cx="90" cy="90" r="120" />
      <circle className="art-orb art-orb-b" cx="410" cy="500" r="140" />

      {/* floating card (L2), top area */}
      <g className="art-float">
        <g className="art-card">
          <rect className="art-card-bg" x="150" y="60" width="180" height="96" rx="10" />
          <rect className="art-bar art-bar-info" x="150" y="60" width="6" height="96" rx="3" />
          <rect className="art-line" x="172" y="82" width="110" height="8" rx="4" />
          <rect className="art-line" x="172" y="102" width="140" height="8" rx="4" />
          <rect className="art-line art-line-short" x="172" y="122" width="70" height="8" rx="4" />
        </g>
      </g>

      {/* tab motif, centered band y 225..335 */}
      <g className="art-motif" fill="none" strokeLinecap="round" strokeLinejoin="round">
        <g className="art-tab1">
          <path pathLength="1" d="M120 250h60M150 225l30 25-30 25M200 225v50" />
        </g>
        <g className="art-tab2">
          <path pathLength="1" d="M250 310h60M280 285l30 25-30 25M330 285v50" />
        </g>
      </g>

      {/* board: three columns with cards, bottom area */}
      <g className="art-col">
        <rect className="art-col-bg" x="40" y="370" width="120" height="150" rx="10" />
        <g className="art-card">
          <rect className="art-card-bg" x="52" y="384" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-info" x="52" y="384" width="4" height="30" rx="2" />
          <rect className="art-line" x="64" y="395" width="64" height="7" rx="3.5" />
        </g>
        <g className="art-card">
          <rect className="art-card-bg" x="52" y="424" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-teal" x="52" y="424" width="4" height="30" rx="2" />
          <rect className="art-line" x="64" y="435" width="48" height="7" rx="3.5" />
        </g>
      </g>
      <g className="art-col">
        <rect className="art-col-bg" x="180" y="370" width="120" height="150" rx="10" />
        <g className="art-card">
          <rect className="art-card-bg" x="192" y="384" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-purple" x="192" y="384" width="4" height="30" rx="2" />
          <rect className="art-line" x="204" y="395" width="56" height="7" rx="3.5" />
        </g>
      </g>
      <g className="art-col">
        <rect className="art-col-bg" x="320" y="370" width="120" height="150" rx="10" />
        <g className="art-card">
          <rect className="art-card-bg" x="332" y="384" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-teal" x="332" y="384" width="4" height="30" rx="2" />
          <rect className="art-line" x="344" y="395" width="60" height="7" rx="3.5" />
        </g>
        <g className="art-card">
          <rect className="art-card-bg" x="332" y="424" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-info" x="332" y="424" width="4" height="30" rx="2" />
          <rect className="art-line" x="344" y="435" width="40" height="7" rx="3.5" />
        </g>
      </g>
    </svg>
  )
}
```

Class -> token map (for `auth.css`; presentation via CSS, not attributes):

| Class | Property: token |
|---|---|
| `.auth-art` (panel) | background: `--brand-soft` |
| `.art-orb` | fill: `--info-bold`; opacity .12 |
| `.art-motif path` | stroke: `--brand`; stroke-width 14; stroke-dasharray 1 (pathLength 1) |
| `.art-col-bg` | fill: `--surface`; opacity .7; stroke: `--border` |
| `.art-card-bg` | fill: `--surface`; stroke: `--border` |
| `.art-bar-info / -teal / -purple` | fill: `--info-bold` / `--teal-bold` / `--purple-bold` |
| `.art-line` | fill: `--text-subtlest`; opacity .35 |
| `.art-tab2, .art-float, .art-orb, .art-col, .art-card` | `transform-box: fill-box; transform-origin: center` |

Shape check: the motif repeats the TabTabMark geometry (arrow to bar) at about 6x scale; E1 draws it, L1 nudges the second arrow.

## 8. Open questions

- Q1 (CEO, A-3): is this direction acceptable (abstract tab motif + board)? Alternatives if not: pure geometric pattern only; or a single large mark with orbs.
- Q2 (BA): button height 32 px (`.btn`) is below 40 px comfortable touch size on mobile; in scope for 0013 or leave?
- Q3 (engineer P2): `.auth-card p`/`h1` rules are scoped to `.auth-card`; keep them when moving to the two-column shell.

## Visual not verified

No browser, no render. To be seen by the main session or CEO (P4 screenshots): both themes (light, dark, via `data-theme`); 1280 px two-column; 879/880 px breakpoint; 375x667 strip crop (motif visible, form reaches `Giriş yap`); strip in dark; entrance order and loops with OS reduced-motion on, and with `data-motion` full/reduced/off; contrast of `--brand` motif on `--brand-soft` (estimates only); text scale 200% in the card.
