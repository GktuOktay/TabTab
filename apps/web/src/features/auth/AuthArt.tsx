/** /giris marka çizimi (spec-0013, art-direction §7): dekoratif, yazısız, yalnız sınıfla boyanır ve canlandırılır (auth.css). */
export function AuthArt() {
  return (
    <svg className="auth-art-svg" viewBox="0 0 480 560" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
      <circle className="art-orb art-orb-a" cx="90" cy="90" r="120" />
      <circle className="art-orb art-orb-b" cx="410" cy="500" r="140" />

      <g className="art-float">
        <g className="art-card art-d2">
          <rect className="art-card-bg" x="150" y="60" width="180" height="96" rx="10" />
          <rect className="art-bar art-bar-info" x="150" y="60" width="6" height="96" rx="3" />
          <rect className="art-line" x="172" y="82" width="110" height="8" rx="4" />
          <rect className="art-line" x="172" y="102" width="140" height="8" rx="4" />
          <rect className="art-line art-line-short" x="172" y="122" width="70" height="8" rx="4" />
        </g>
      </g>

      <g className="art-motif">
        <g className="art-tab1">
          <path pathLength="1" d="M120 250h60M150 225l30 25-30 25M200 225v50" />
        </g>
        <g className="art-tab2">
          <path pathLength="1" d="M250 310h60M280 285l30 25-30 25M330 285v50" />
        </g>
      </g>

      <g className="art-col">
        <rect className="art-col-bg" x="40" y="370" width="120" height="150" rx="10" />
        <g className="art-card art-d3">
          <rect className="art-card-bg" x="52" y="384" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-info" x="52" y="384" width="4" height="30" rx="2" />
          <rect className="art-line" x="64" y="395" width="64" height="7" rx="3.5" />
        </g>
        <g className="art-card art-d4">
          <rect className="art-card-bg" x="52" y="424" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-teal" x="52" y="424" width="4" height="30" rx="2" />
          <rect className="art-line" x="64" y="435" width="48" height="7" rx="3.5" />
        </g>
      </g>
      <g className="art-col art-d1">
        <rect className="art-col-bg" x="180" y="370" width="120" height="150" rx="10" />
        <g className="art-card art-d3">
          <rect className="art-card-bg" x="192" y="384" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-purple" x="192" y="384" width="4" height="30" rx="2" />
          <rect className="art-line" x="204" y="395" width="56" height="7" rx="3.5" />
        </g>
      </g>
      <g className="art-col art-d2">
        <rect className="art-col-bg" x="320" y="370" width="120" height="150" rx="10" />
        <g className="art-card art-d3">
          <rect className="art-card-bg" x="332" y="384" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-teal" x="332" y="384" width="4" height="30" rx="2" />
          <rect className="art-line" x="344" y="395" width="60" height="7" rx="3.5" />
        </g>
        <g className="art-card art-d4">
          <rect className="art-card-bg" x="332" y="424" width="96" height="30" rx="6" />
          <rect className="art-bar art-bar-info" x="332" y="424" width="4" height="30" rx="2" />
          <rect className="art-line" x="344" y="435" width="40" height="7" rx="3.5" />
        </g>
      </g>
    </svg>
  )
}
