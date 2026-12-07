'use client'

// components/admin/FallbackThumb.tsx
//
// A square thumbnail that shows the first picture in `srcs` that actually
// loads (a dead link, deleted file or expired hotlink is skipped), and a
// plain tile with the first letter of `label` when none do. Never shows the
// browser's broken-image icon or alt text.

import { useEffect, useRef, useState } from 'react'

export default function FallbackThumb({
  srcs,
  label,
  className = 'h-16 w-16 rounded-lg',
}: {
  srcs: (string | undefined | null)[]
  label?: string
  className?: string
}) {
  const list = srcs.filter((u, i, all): u is string => Boolean(u?.trim()) && all.indexOf(u) === i)
  const key = list.join('|')
  const [failed, setFailed] = useState<Record<string, true>>({})
  useEffect(() => setFailed({}), [key])
  const ref = useRef<HTMLImageElement>(null)
  const src = list.find((u) => !failed[u])

  // An <img> that already errored before React attached onError never fires it.
  useEffect(() => {
    const el = ref.current
    if (src && el && el.complete && el.naturalWidth === 0) setFailed((f) => ({ ...f, [src]: true }))
  }, [src])

  if (src) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        key={src}
        ref={ref}
        src={src}
        alt=""
        onError={() => setFailed((f) => ({ ...f, [src]: true }))}
        className={`flex-none bg-ink/[0.05] object-cover ${className}`}
      />
    )
  }
  return (
    <div className={`grid flex-none place-items-center bg-ink/[0.06] font-display text-xl text-ink/45 ${className}`}>
      {(label ?? '').trim().charAt(0).toUpperCase() || '?'}
    </div>
  )
}
