import * as React from "react";
import { LightGrid, Skeleton, SkeletonImageFrame } from "@avenick/ui";

/**
 * The storefront product grid, in one place.
 *
 * Five surfaces (home, /products, /search, /deals, /categories/[slug]) each wrote
 * their own column counts and gaps, so a card was 4-up on one page, 5-up on
 * another and 3-up on a third at the same viewport width and the whole storefront
 * lost its rhythm. The counts are looked up from a static map rather than
 * interpolated, because a class string built at runtime is invisible to
 * Tailwind's scanner and would simply not be generated.
 *
 * IT IS A <LightGrid>, WHICH IS THE POINT. One pointermove listener on the
 * container writes --mx/--my onto every tracked card from that card's own rect,
 * so a soft light travels across the whole grid and the cards read as one lit
 * material rather than as twenty-four independent hover states. The alternative
 * — a listener per card, which is the obvious implementation — is twenty-four
 * handlers doing twenty-four rAF writes, and it is exactly the mid-range-Android
 * jank the performance law names. The island early-RETURNS before attaching on a
 * coarse pointer, under reduced motion and under Save-Data, so on a phone
 * nothing is registered at all.
 *
 * NO STAGGERED REVEAL HERE, DELIBERATELY. Every grid this component renders is a
 * result set the visitor asked a question to get — a category, a search, a
 * filter. Staggering those is the canonical "this site is slow" generator: the
 * answer arrives in pieces after the answer already exists. Stagger belongs to
 * content nobody requested (a category strip on first paint, a hero's supporting
 * elements), which is where /search uses it.
 */
const COLUMNS: Record<4 | 5, string> = {
  4: "grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 xl:grid-cols-4",
  // 2xl (1536px) is the shell's own max width, so six tiles land at ~228px
  // each — the same tile width the 5-up grid gives at xl. Without this the
  // wider shell just stretched five tiles.
  5: "grid-cols-1 min-[420px]:grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6",
};

/**
 * FOUR TILES ON A PHONE, WHEN THE GRID IS A SAMPLE RATHER THAN AN ANSWER.
 *
 * The home page's rails are ten tiles each, which at 2-up is five rows of about
 * 480px. Three of them made up two thirds of an 11,331px page on a 390px
 * viewport, and the first of them opened with the same run of products as page
 * one of /products — so a phone buyer scrolled three screens of the catalogue's
 * first page before reaching the catalogue.
 *
 * `phoneLimit` hides every tile after the fourth below `sm`, so a rail is two
 * rows there and unchanged from `sm` up. The hidden tiles stay in the markup,
 * but `display: none` takes them out of the accessibility tree as well as out
 * of sight, so a phone screen reader hears four tiles too. What keeps the
 * rest reachable is the rail's "View all", one tap from the full set. That is
 * why this is for rails nobody asked for. A result set — /products, /search,
 * /deals, a category — never passes it; a grid the visitor filtered to get
 * must show what it found.
 *
 * The selector is a literal string for the same reason COLUMNS is a map: a
 * class assembled at runtime is invisible to Tailwind's scanner. It targets the
 * grid's DIRECT children, which on the home rails are the <Reveal> wrappers, so
 * a whole tile is hidden and never half of one.
 */
const PHONE_LIMIT = "max-sm:[&>*:nth-child(n+5)]:hidden";

export function ProductGrid({
  columns = 4,
  phoneLimit = false,
  children,
}: {
  columns?: 4 | 5;
  phoneLimit?: boolean;
  children: React.ReactNode;
}) {
  return (
    <LightGrid className={`grid gap-stack sm:gap-5 ${COLUMNS[columns]}${phoneLimit ? ` ${PHONE_LIMIT}` : ""}`}>
      {children}
    </LightGrid>
  );
}

/**
 * Stands in for a grid of <ProductCard>s while the catalog query resolves.
 *
 * It occupies the same box as the loaded card — the SAME <ImageFrame> at the
 * same 4:5 ratio, on the same lit plate, then the two record lines, two title lines,
 * a figure at card rank and a full-width control — so the page does not visibly
 * reassemble itself when the products land. The plate is already lit before the
 * photograph arrives, which is the whole point of a skeleton: a page that
 * assembles itself in front of you cannot look expensive no matter what it
 * assembles into.
 *
 * IT STILL HAS NO RATING ROW, EVEN THOUGH THE CARD NOW HAS ONE. The card's
 * star row is conditional on a real review aggregate and this catalogue has
 * almost none, so the overwhelmingly common loaded state is a tile with no
 * rating row at all. Reserving the line here would therefore GUARANTEE a shift
 * on the majority of tiles in order to avoid one on the minority — a skeleton
 * that promises an element the loaded state usually does not have is a layout
 * shift with extra steps. The card's own layout is what absorbs the variance:
 * the action block is `mt-auto`, so a rated and an unrated tile in the same row
 * still land their buttons on the same line.
 *
 * `label` is required rather than defaulted, because the one thing this
 * component says out loud has to come from the message tree: a Suspense fallback
 * renders synchronously and so cannot await a translator itself.
 */
export function ProductGridSkeleton({
  count = 8,
  columns = 4,
  label,
}: {
  count?: number;
  columns?: 4 | 5;
  label: string;
}) {
  return (
    <>
      {/* The tiles are hidden from assistive technology — a screen-reader user
          has no use for eight boxes of nothing — so the fact that the page is
          waiting has to be said in words somewhere, or the wait is silent. */}
      <p role="status" className="sr-only">
        {label}
      </p>
      <div className={`grid gap-stack sm:gap-5 ${COLUMNS[columns]}`}>
        {Array.from({ length: count }).map((_, i) => (
          // A plain rung-2 box rather than <Surface interactive>: the placeholder
          // must be the same OBJECT at the same rung as the card that replaces
          // it, but it must not offer a hover state for something that is not
          // there yet.
          <div
            key={i}
            data-rung={2}
            className="flex h-full flex-col overflow-hidden border border-border"
            aria-hidden="true"
          >
            <SkeletonImageFrame />
            {/* The 2px slot the brass rule occupies on the loaded card. Without
                it every tile jumps 2px the moment the products land. */}
            <div className="h-0.5" />
            <div className="flex flex-col gap-1 p-3.5">
              {/* The record: the eyebrow line and the SKU line, stacked as the
                  card stacks them, each in a box of its own line's height so
                  the title below lands where the loaded card's does. */}
              <div className="flex flex-col gap-0.5">
                <div className="flex h-[var(--lh-micro)] items-center">
                  <Skeleton className="h-2.5 w-20" />
                </div>
                <div className="flex h-[var(--lh-meta)] items-center">
                  <Skeleton className="h-2.5 w-28" />
                </div>
              </div>
              {/* The title block reserves the SAME two lines of the ACTIVE
                  script's own leading that the card's <h3> does — not two 16px
                  bars, which under-reserve by ten pixels in Latin and more in
                  Arabic and hand the page a layout shift on every tile. */}
              <div className="flex min-h-[calc(2*var(--lh-body))] flex-col justify-center gap-1">
                <Skeleton className="h-3 w-full" />
                <Skeleton className="h-3 w-2/3" />
              </div>
              <Skeleton className="mt-0.5 h-[var(--lh-fig-card)] w-28" />
              <Skeleton className="h-2.5 w-20" />
            </div>
            {/* p-3.5 pt-2.5, exactly as the card's action block is. It was
                pt-0 once, which is a twelve-pixel shift under every control on
                the page; it then tracked the card at p-4 pt-3, and it tracks it
                again now that the tile has taken the reference's density. */}
            <div className="mt-auto p-3.5 pt-2.5">
              <Skeleton className="h-control-md w-full rounded-nested" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}
