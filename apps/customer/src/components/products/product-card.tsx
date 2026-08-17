"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { ShoppingCart, Star, Heart, Package, Check } from "lucide-react";
import { formatCurrency } from "@avenick/utils";
import { useCartStore } from "@/stores/cart";
import { useWishlist } from "@/stores/wishlist";
import { useLocale, useTranslations } from "next-intl";

interface ProductCardProps {
  id: string;
  slug: string;
  nameEn: string;
  nameAr: string;
  imageUrl?: string;
  price: number;
  originalPrice?: number;
  currency?: string;
  sku: string;
  sellerId: string;
  sellerName?: string;
  inStock?: boolean;
  moq?: number;
  rating?: number;
  reviewCount?: number;
  locale?: "ar" | "en";
  isB2B?: boolean;
  badge?: "HOT" | "NEW" | "SALE" | null;
  category?: string;
}

export function ProductCard({
  id, slug, nameEn, nameAr, imageUrl, price, originalPrice, currency = "AED",
  sku, sellerId, sellerName, inStock = true, moq = 1,
  rating, reviewCount, locale, isB2B = false,
  badge = null, category,
}: ProductCardProps) {
  const tp = useTranslations("products");
  const nextLocale = useLocale();
  const activeLocale = locale || (nextLocale as "en" | "ar");
  const addItem = useCartStore((s) => s.addItem);
  const toggle = useWishlist((s) => s.toggle);
  const storedWishlisted = useWishlist((s) => s.items.some((item) => item.id === id));
  // Persisted wishlist state would mismatch on hydration — gate on mount.
  const [mounted, setMounted] = React.useState(false);
  const [cartStatus, setCartStatus] = React.useState("");
  React.useEffect(() => setMounted(true), []);
  const wishlisted = mounted && storedWishlisted;
  const name = activeLocale === "ar" ? nameAr : nameEn;
  const discount = originalPrice && originalPrice > price
    ? Math.round((1 - price / originalPrice) * 100)
    : null;

  function handleAddToCart(e: React.MouseEvent) {
    e.stopPropagation();
    addItem({ productId: id, slug, nameEn, nameAr, imageUrl, sku, qty: moq, unitPrice: price, sellerId, currency });
    setCartStatus(tp("addedToCart", { name }));
  }

  function handleWishlist(e: React.MouseEvent) {
    e.stopPropagation();
    toggle({ id, slug, nameEn, nameAr, imageUrl, price, currency, sku, sellerId, sellerName, inStock });
  }

  const badgeClass =
    discount || badge === "SALE" ? "bg-danger text-white"
    : badge === "HOT" ? "bg-primary text-primary-foreground shadow-glow-sm"
    : badge === "NEW" ? "bg-accent text-accent-foreground"
    : "";

  const hasVerifiedRating = typeof rating === "number" && rating > 0 && typeof reviewCount === "number" && reviewCount > 0;

  return (
    <article className="product-card-depth commerce-surface group relative overflow-hidden rounded-2xl">
      {/* Image */}
      <div className="relative aspect-square overflow-hidden bg-gradient-to-br from-secondary to-muted">
        <Link href={`/products/${slug}`} tabIndex={-1} aria-hidden="true" className="absolute inset-0 z-10 rounded-t-2xl" />
        {imageUrl ? (
          <Image src={imageUrl} alt="" fill className="object-cover transition-transform duration-300 motion-reduce:transform-none group-hover:scale-[1.035]" sizes="(max-width: 768px) 50vw, (max-width: 1024px) 33vw, 25vw" />
        ) : (
          <div className="absolute inset-0 grid place-items-center text-muted-foreground/40">
            <Package className="h-10 w-10" strokeWidth={1.2} />
          </div>
        )}

        {/* Badges */}
        <div className="pointer-events-none absolute top-2.5 start-2.5 z-20 flex flex-col gap-1.5">
          {badgeClass && (
            <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${badgeClass}`}>
              {discount ? `-${discount}%` : badge}
            </span>
          )}
          {isB2B && (
            <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-foreground text-background">B2B</span>
          )}
        </div>

        {/* Wishlist */}
        <button
          type="button"
          onClick={handleWishlist}
          className={`absolute top-2 end-2 z-30 grid h-11 w-11 place-items-center rounded-full border shadow-sm backdrop-blur-md transition-[color,background-color,transform] active:scale-95 ${wishlisted ? "border-danger/20 bg-danger text-white" : "border-white/60 bg-background/80 text-muted-foreground hover:text-danger dark:border-white/10"}`}
          aria-label={tp(wishlisted ? "removeProductFromWishlist" : "addProductToWishlist", { name })}
          aria-pressed={wishlisted}
        >
          <Heart aria-hidden="true" className={`h-4 w-4 ${wishlisted ? "fill-current" : ""}`} />
        </button>

        {!inStock && (
          <div className="pointer-events-none absolute inset-0 z-20 grid place-items-center bg-background/65 backdrop-blur-[1px]">
            <span className="rounded-full bg-foreground text-background text-xs font-semibold px-3 py-1">{tp("outOfStock")}</span>
          </div>
        )}

        {/* Quick add on hover */}
        <button
          type="button"
          onClick={handleAddToCart}
          disabled={!inStock}
          aria-label={tp("addProductToCart", { name })}
          className="product-card-action absolute inset-x-2.5 bottom-2.5 z-30 flex h-11 items-center justify-center gap-1.5 rounded-xl bg-primary px-3 text-sm font-semibold text-primary-foreground shadow-glow-sm hover:bg-primary/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ShoppingCart aria-hidden="true" className="h-4 w-4" /> {tp("addToCart")}
        </button>
      </div>

      {/* Content */}
      <div className="p-3.5">
        <p className="text-[11px] font-medium text-primary mb-1 truncate">{category ?? sellerName ?? "Avenick"}</p>
        <Link href={`/products/${slug}`} className="rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <h3 dir={activeLocale === "ar" ? "rtl" : "ltr"} className="text-sm font-semibold leading-snug line-clamp-2 min-h-[2.5rem] text-foreground">{name}</h3>
        </Link>

        <div className="mt-1.5 min-h-4">
          {hasVerifiedRating && (
            <div className="flex items-center gap-1.5 text-muted-foreground" aria-label={tp("ratingSummary", { rating: rating.toFixed(1), count: reviewCount })}>
              <Star aria-hidden="true" className="h-3.5 w-3.5 text-amber-400 fill-current" />
              <span className="text-xs font-medium text-foreground">{rating.toFixed(1)}</span>
              <span className="text-xs">({reviewCount})</span>
            </div>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-end justify-between gap-2">
          <div>
            {originalPrice && originalPrice > price && (
              <span className="block text-xs text-muted-foreground line-through tabular-nums">{formatCurrency(originalPrice, currency as "AED", activeLocale)}</span>
            )}
            <span className="text-lg font-bold tabular-nums tracking-tight text-foreground">{formatCurrency(price, currency as "AED", activeLocale)}</span>
            {moq > 1 && <span className="block text-[11px] text-muted-foreground">{tp("minOrder")}: {moq} {tp("units")}</span>}
          </div>
          <span className={`inline-flex items-center gap-1 text-[11px] ${inStock ? "text-success" : "text-muted-foreground"}`}>
            <Check aria-hidden="true" className="h-3.5 w-3.5" /> {inStock ? tp("inStock") : tp("outOfStock")}
          </span>
        </div>
      </div>
      <span role="status" aria-live="polite" className="sr-only">{cartStatus}</span>
    </article>
  );
}
