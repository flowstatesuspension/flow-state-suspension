/**
 * Marks a job as promo work — sponsored, giveaway, demo, prize.
 *
 * Pink on purpose: every status colour is taken (blue booked in, red awaiting
 * parts, purple ready, orange in progress, grey on hold, green complete), and
 * a solid pill with a word in it can't be mistaken for one of those.
 */
export default function PromoFlag({ small = false, className = '' }) {
  return (
    <span
      title="Promo job — not charged"
      className={`inline-flex items-center gap-1 rounded-full bg-pink-500 text-white font-bold uppercase tracking-wider shrink-0 ${
        small ? 'px-1.5 py-[1px] text-[9px]' : 'px-2 py-0.5 text-[10px]'
      } ${className}`}
    >
      <svg viewBox="0 0 24 24" className={small ? 'w-2 h-2' : 'w-2.5 h-2.5'}
        fill="none" stroke="currentColor" strokeWidth={2.5}>
        <path strokeLinecap="round" strokeLinejoin="round"
          d="M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z" />
        <path strokeLinecap="round" strokeLinejoin="round" d="M6 6h.008v.008H6V6Z" />
      </svg>
      Promo
    </span>
  )
}
