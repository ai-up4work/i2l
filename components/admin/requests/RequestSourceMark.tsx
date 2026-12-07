// components/admin/requests/RequestSourceMark.tsx
//
// Visual anchor for a request card. Picks the first picture that actually
// loads, in this order:
//   1. the customer's screenshot,
//   2. the product photo staff set on the item (productImageUrl),
//   3. a domain monogram tile (the site's first letter).
// A link that is dead (deleted file, expired hotlink) is skipped, so the
// card never shows a broken-image icon or raw alt text. The "already failed
// before React attached onError" case (server-rendered <img> that 404s
// early) is caught by checking the element once it mounts.
"use client"

import { useEffect, useRef, useState } from "react"

const PALETTE = [
  { bg: "bg-teal-deep/12", text: "text-teal-deep", ring: "ring-teal-deep/20" },
  { bg: "bg-gold/20", text: "text-gold-deep", ring: "ring-gold-deep/20" },
  { bg: "bg-indigo-100", text: "text-indigo-700", ring: "ring-indigo-200" },
  { bg: "bg-ink/8", text: "text-ink/60", ring: "ring-ink/15" },
  { bg: "bg-amber-100", text: "text-amber-700", ring: "ring-amber-200" },
  { bg: "bg-rose-100", text: "text-rose-700", ring: "ring-rose-200" },
]

function hashDomain(domain: string) {
  let h = 0
  const safe = domain ?? ""
  for (let i = 0; i < safe.length; i++) h = (h * 31 + safe.charCodeAt(i)) >>> 0
  return h
}

export function RequestSourceMark({
  domain,
  screenshotUrl,
  fallbackImageUrl,
  itemCount,
  breached,
  className = "",
}: {
  domain: string
  /** Customer-submitted screenshot for the first item, if any — tried first. */
  screenshotUrl?: string
  /** Staff-set product photo for the first item — used when there's no (working) screenshot. */
  fallbackImageUrl?: string
  itemCount?: number
  breached?: boolean
  className?: string
}) {
  const candidates = [screenshotUrl, fallbackImageUrl].filter((u, i, all): u is string => Boolean(u?.trim()) && all.indexOf(u) === i)
  const key = candidates.join("|")
  const [failed, setFailed] = useState<Record<string, true>>({})
  // New links (e.g. staff just set a photo) get a fresh chance.
  useEffect(() => setFailed({}), [key])
  const imgRef = useRef<HTMLImageElement>(null)
  const src = candidates.find((u) => !failed[u])

  // An <img> that errored before hydration never calls onError — check it.
  useEffect(() => {
    const el = imgRef.current
    if (src && el && el.complete && el.naturalWidth === 0) setFailed((f) => ({ ...f, [src]: true }))
  }, [src])

  if (src) {
    return (
      <div className={`relative h-full w-full overflow-hidden rounded-xl bg-ink/5 ${className}`}>
        {/* Plain <img>: these are arbitrary hosts, so next/image's per-host allowlist doesn't fit. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          key={src}
          ref={imgRef}
          src={src}
          alt=""
          onError={() => setFailed((f) => ({ ...f, [src]: true }))}
          className="h-full w-full object-cover"
        />
        {breached && (
          <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-rose-600 ring-2 ring-white" />
        )}
        {itemCount !== undefined && itemCount > 1 && (
          <span className="absolute -bottom-1 -right-1 rounded-full bg-ink px-1.5 py-0.5 text-[9px] font-bold text-white ring-2 ring-card">
            {itemCount}
          </span>
        )}
      </div>
    )
  }

  const safeDomain = domain ?? ""
  const tone = PALETTE[hashDomain(safeDomain) % PALETTE.length]
  const initial = safeDomain.replace(/^www\./, "").charAt(0).toUpperCase() || "?"

  return (
    <div
      className={`relative grid h-full w-full place-items-center rounded-xl ring-1 ring-inset ${tone.bg} ${tone.ring} ${className}`}
    >
      <span className={`font-display text-2xl leading-none ${tone.text}`}>{initial}</span>
      {breached && (
        <span className="absolute right-1.5 top-1.5 h-2.5 w-2.5 rounded-full bg-rose-600 ring-2 ring-card" />
      )}
      {itemCount !== undefined && itemCount > 1 && (
        <span className="absolute -bottom-1 -right-1 rounded-full bg-ink px-1.5 py-0.5 text-[9px] font-bold text-white ring-2 ring-card">
          {itemCount}
        </span>
      )}
    </div>
  )
}