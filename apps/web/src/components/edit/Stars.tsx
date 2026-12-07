/** Five stars. Tapping the star that is already the rating clears it. */
export function Stars(p: { value: number; onChange: (n: number) => void; className?: string }) {
  return (
    <span className={`stars ${p.className ?? ''}`} role="radiogroup" aria-label="Star rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <span
          key={n}
          role="radio"
          aria-checked={p.value === n}
          aria-label={`${n} star${n > 1 ? 's' : ''}`}
          className={n <= p.value ? 'on' : ''}
          onClick={(e) => {
            e.stopPropagation()
            p.onChange(p.value === n ? 0 : n)
          }}
        >
          ★
        </span>
      ))}
    </span>
  )
}
