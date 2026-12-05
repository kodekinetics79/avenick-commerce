"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@avenick/utils";
import { LogOut } from "lucide-react";
import { Button, Divider, Eyebrow, Layer, ThemeToggle } from "@avenick/ui";
import { LocaleToggle } from "./locale-toggle";

/**
 * The mobile navigation.
 *
 * It used to be a <details> dropdown hanging off the top-right corner: a 64px
 * wide panel of 36px rows, anchored at the far end of the screen — the single
 * hardest place on a phone for a thumb to reach — with no focus trap, no
 * Escape, and no scroll lock behind it.
 *
 * It is now the shared <Layer> docked to the BOTTOM edge, which is what makes
 * it one-handed: the sheet opens into the thumb zone, every row is 48px, and
 * the one commit action sits in the pinned footer, closest of all to the thumb.
 * It is the same object as the seller's bulk-edit sheet and the admin's
 * approval modal, which is a large part of why the three portals read as one
 * product.
 *
 * The hrefs come from header.tsx — the registered navigation source CI checks
 * every destination against — so this file carries none of its own.
 */
export interface MobileNavItem {
  href: string;
  label: string;
  icon?: React.ElementType;
}

export interface MobileNavProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** Accessible name for the sheet's dismiss control, in the active locale. */
  closeLabel: string;
  navLabel: string;
  accountLabel: string;
  businessLabel: string;
  items: MobileNavItem[];
  accountItems: MobileNavItem[];
  businessItems: MobileNavItem[];
  /*
   * The session control. Without it the sheet was the only chrome a phone has
   * and it offered no way to sign in and NO WAY TO SIGN OUT AT ALL — that
   * control existed only in the desktop account menu, which is hidden below lg.
   * Sign-out is a real <button> because it is an action, not a destination, so
   * it cannot be one of the link rows above.
   */
  signIn: MobileNavItem;
  signOut?: { label: string; onSelect: () => void } | null;
  /*
   * The discovery panel's phone launcher. Below lg the panel has no floating
   * pill (it sat over in-flow controls on every page), so this row is how a
   * phone opens it. It is a real <button> for the same reason sign-out is: it
   * opens a panel and navigates nowhere. Absent whenever the panel has nothing
   * to say, so the sheet never offers an empty panel.
   */
  discovery?: { label: string; icon?: React.ElementType; onSelect: () => void } | null;
  /** Identity line shown above the session control when there is a session. */
  signedInAs?: string | null;
  action: { href: string; label: string; icon?: React.ElementType };
  /** The theme switch's accessible names, in the active locale. */
  themeLabels: { toDark: string; toLight: string };
  isActive: (href: string) => boolean;
}

/** One row shape for the sheet, so a link row and the sign-out button cannot
 *  drift apart in height, focus ring or hit area. */
const ROW =
  "u-body relative flex min-h-12 w-full items-center gap-3 rounded-nested ps-4 pe-3 text-start outline-none transition-colors duration-hover ease-standard";

export function MobileNav({
  open,
  onOpenChange,
  title,
  closeLabel,
  navLabel,
  accountLabel,
  businessLabel,
  items,
  accountItems,
  businessItems,
  signIn,
  signOut,
  discovery,
  signedInAs,
  action,
  themeLabels,
  isActive,
}: MobileNavProps) {
  const pathname = usePathname();
  const ActionIcon = action.icon as any;
  const DiscoveryIcon = discovery?.icon as any;

  // Layer has no Dialog.Trigger: the header owns the opener. Remember it before
  // the portal takes focus, and restore it only if navigation left focus idle.
  const opener = React.useRef<HTMLElement | null>(null);
  React.useLayoutEffect(() => {
    if (
      open &&
      document.activeElement instanceof HTMLElement &&
      !document.activeElement.closest('[role="dialog"]')
    ) {
      opener.current = document.activeElement;
    }
  }, [open]);
  React.useEffect(() => {
    if (open || !opener.current) return;
    const target = opener.current;
    const timer = window.setTimeout(() => {
      const active = document.activeElement;
      const exitingSheet = active?.closest('[role="dialog"][data-state="closed"]');
      if (target.isConnected && (active === document.body || exitingSheet)) {
        target.focus({ preventScroll: true });
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [open]);

  function dismissOnNavigation(event: React.MouseEvent<HTMLAnchorElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey ||
      (event.currentTarget.target && event.currentTarget.target !== "_self") ||
      event.currentTarget.hasAttribute("download")
    )
      return;
    // Includes Enter activation and links whose only change is the query.
    // Leave the event intact so Next and the browser still perform navigation.
    onOpenChange(false);
  }

  // Also dismiss after navigation initiated outside these links.
  //
  // The first run is skipped deliberately: the effect fires once on mount, and
  // an unconditional close there would slam the sheet shut on any caller that
  // mounts this component already open.
  const seenRoute = React.useRef(pathname);
  React.useEffect(() => {
    if (seenRoute.current === pathname) return;
    seenRoute.current = pathname;
    onOpenChange(false);
    // onOpenChange is a setState wrapper from the header and is stable enough;
    // the dependency that matters is the route.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  return (
    <Layer
      open={open}
      onOpenChange={onOpenChange}
      side="bottom"
      size="full"
      title={title}
      closeLabel={closeLabel}
      footer={
        <Button asChild variant="primary" size="lg" className="w-full">
          <Link href={action.href} onClick={dismissOnNavigation}>
            {ActionIcon && <ActionIcon className="h-4 w-4" aria-hidden="true" />}
            {action.label}
          </Link>
        </Button>
      }
    >
      <nav aria-label={navLabel} className="space-y-0.5">
        {items.map((item) => (
          <MobileRow
            key={item.href}
            item={item}
            active={isActive(item.href)}
            onClick={dismissOnNavigation}
          />
        ))}
        {discovery && (
          <button
            type="button"
            onClick={discovery.onSelect}
            data-rung={0}
            data-focus-lift=""
            className={cn(ROW, "text-ink-2 hover:bg-ink-1/[0.05] hover:text-ink-1")}
          >
            {DiscoveryIcon && (
              <DiscoveryIcon
                aria-hidden="true"
                className="h-[1.15rem] w-[1.15rem] shrink-0 text-ink-3"
              />
            )}
            <span className="truncate">{discovery.label}</span>
          </button>
        )}
      </nav>

      <Divider className="my-4" />

      <Eyebrow as="h3" className="mb-2 px-3">
        {accountLabel}
      </Eyebrow>
      <nav aria-label={accountLabel} className="space-y-0.5">
        {accountItems.map((item) => (
          <MobileRow
            key={item.href}
            item={item}
            active={isActive(item.href)}
            onClick={dismissOnNavigation}
          />
        ))}
      </nav>
      {signedInAs && <p className="u-meta mt-2 truncate px-4 text-ink-3">{signedInAs}</p>}

      {businessItems.length > 0 && (
        <>
          <Divider className="my-4" />
          <Eyebrow as="h3" className="mb-2 px-3">
            {businessLabel}
          </Eyebrow>
          <nav aria-label={businessLabel} className="space-y-0.5">
            {businessItems.map((item) => (
              <MobileRow
                key={item.href}
                item={item}
                active={isActive(item.href)}
                onClick={dismissOnNavigation}
              />
            ))}
          </nav>
        </>
      )}
      <div className="mt-0.5">
        {signOut ? (
          <button
            type="button"
            onClick={signOut.onSelect}
            data-rung={0}
            data-focus-lift=""
            className={cn(ROW, "text-ink-2 hover:bg-ink-1/[0.05] hover:text-ink-1")}
          >
            <LogOut aria-hidden="true" className="h-[1.15rem] w-[1.15rem] shrink-0 text-ink-3" />
            <span className="truncate">{signOut.label}</span>
          </button>
        ) : (
          <MobileRow item={signIn} active={isActive(signIn.href)} onClick={dismissOnNavigation} />
        )}
      </div>

      <Divider className="my-4" />

      {/*
        One row of 44px touch targets. The theme switch was 38px beside the
        locale segments LocaleToggle sizes to 44px for exactly this sheet, which
        made it the smallest target in the row. It keeps the raised chip here:
        beside a recessed segmented control it is the one button in the row.
      */}
      <div className="flex items-center gap-2">
        <LocaleToggle size="lg" className="flex-1" />
        <ThemeToggle size="lg" labels={themeLabels} />
      </div>
    </Layer>
  );
}

function MobileRow({
  item,
  active,
  onClick,
}: {
  item: MobileNavItem;
  active: boolean;
  onClick: React.MouseEventHandler<HTMLAnchorElement>;
}) {
  const Icon = item.icon as any;
  return (
    <Link
      href={item.href}
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      data-active={active ? "true" : "false"}
      // Raised current position — the same mark as <NavItem>, at touch density.
      data-rung={active ? 3 : 0}
      data-focus-lift=""
      className={cn(
        ROW,
        active ? "font-medium text-ink-1" : "text-ink-2 hover:bg-ink-1/[0.05] hover:text-ink-1",
      )}
    >
      <span
        aria-hidden="true"
        className="u-drawn absolute inset-y-0 start-0 my-auto"
        data-orientation="vertical"
        data-on={active ? "true" : "false"}
        style={{ height: "55%" }}
      />
      {Icon && <Icon className="h-[1.15rem] w-[1.15rem] shrink-0 text-ink-3" aria-hidden="true" />}
      <span className="truncate">{item.label}</span>
    </Link>
  );
}
