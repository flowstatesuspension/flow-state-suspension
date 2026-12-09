/**
 * Marks a job as promo work — sponsored, giveaway, demo, prize.
 *
 * Tinted rather than solid, and in pink because every status colour is taken
 * (blue booked in, red awaiting parts, purple ready, orange in progress, grey
 * on hold, green complete). Enough to catch the eye, not enough to shout.
 */
export default function PromoFlag({ small = false, className = '' }) {
  return (
    <span
      title="Promo job"
      className={`inline-flex items-center rounded-full bg-pink-50 text-pink-600 border border-pink-200 font-semibold shrink-0 ${
        small ? 'px-1.5 py-[1px] text-[9px]' : 'px-2 py-0.5 text-[10px]'
      } ${className}`}
    >
      Promo
    </span>
  )
}
