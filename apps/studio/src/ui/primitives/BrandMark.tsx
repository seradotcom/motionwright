/** The two halves of the M at full size, in the symbol's own 144 80 480 608 box. */
export const BRAND_HALVES = [
  "M174.869 179.161C193.459 172.059 214.502 177.164 227.771 191.994L368 348.72V492.691L240 349.633V576C240 602.51 218.51 624 192 624C165.49 624 144 602.51 144 576V224C144 204.1 156.28 186.264 174.869 179.161Z",
  "M540.229 143.994C553.498 129.164 574.542 124.059 593.131 131.161C611.72 138.264 624 156.1 624 176V528C624 554.51 602.51 576 576 576C549.49 576 528 554.51 528 528V301.633L400 444.691V300.72L540.229 143.994Z",
] as const;

/**
 * The Motionwright symbol: an M split by the splice line. The M follows the
 * text colour and the splice uses the safelight. At 32 px or less the optical
 * cut (wider joint, heavier splice) keeps the line visible.
 */
export function BrandMark({ size = 22, className, title }: { size?: number; className?: string; title?: string }) {
  const small = size <= 32;
  return (
    <svg className={"mw-brand-mark" + (className ? " " + className : "")} viewBox="144 80 480 608"
      height={size} width={Math.round(size * 480 / 608)} role={title ? "img" : undefined}
      aria-hidden={title ? undefined : true} aria-label={title} focusable="false">
      <path d={small ? "M408 80V688H360V80Z" : "M396 80V688H372V80Z"} fill="var(--safelight, #F5BE6A)" />
      <path fill="currentColor" d={small
        ? "M174.869 179.161C193.459 172.059 214.502 177.164 227.771 191.994L336 312.72V456.691L240 349.633V576C240 602.51 218.51 624 192 624C165.49 624 144 602.51 144 576V224C144 204.1 156.28 186.264 174.869 179.161Z"
        : BRAND_HALVES[0]} />
      <path fill="currentColor" d={small
        ? "M540.229 143.994C553.498 129.164 574.542 124.059 593.131 131.161C611.72 138.264 624 156.1 624 176V528C624 554.51 602.51 576 576 576C549.49 576 528 554.51 528 528V301.633L432 408.691V264.72L540.229 143.994Z"
        : BRAND_HALVES[1]} />
    </svg>
  );
}
