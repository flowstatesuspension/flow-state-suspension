/**
 * Marks a job as promo work. Ink rather than colour: every status colour is
 * already spoken for, and this is a quiet note on the card, not a status.
 */
export default function PromoFlag({ small = false, className = '' }) {
  return (
    <span
      title="Promo job"
      className={`inline-flex items-center rounded-full bg-slate-900 text-white font-semibold shrink-0 ${
        small ? 'px-1.5 py-[1px] text-[9px]' : 'px-2 py-0.5 text-[10px]'
      } ${className}`}
    >
      Promo
    </span>
  )
}
