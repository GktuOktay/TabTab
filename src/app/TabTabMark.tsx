/** TabTab logosu: ⇥⇥ (ilk ok soluk, ikinci ok kalın). */
export function TabTabMark({ size = 16 }: { size?: number }) {
  return (
    <svg className="i" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <path d="M2.5 8h7.5M7 5l3 3-3 3M11.5 5v6" opacity=".6" />
      <path d="M9 16h8.5M14.5 13l3 3-3 3M21 13v6" strokeWidth="2.4" />
    </svg>
  )
}
