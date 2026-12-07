'use client'

// A store's logo, or a plain letter tile when there is no logo (hidden in the
// admin, or the file is missing/broken). Never a broken-image icon.

import { useState } from 'react'

export default function LinkStoreLogo({ name, logo }: { name: string; logo: string }) {
  const [broken, setBroken] = useState(false)
  if (logo && !broken) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={logo}
        alt=""
        loading="lazy"
        onError={() => setBroken(true)}
        className="h-11 w-11 flex-none rounded-xl bg-white object-contain p-1.5 ring-1 ring-ink/[0.08]"
      />
    )
  }
  return (
    <span
      aria-hidden
      className="grid h-11 w-11 flex-none place-items-center rounded-xl bg-indigo/[0.07] font-display text-lg font-semibold text-indigo"
    >
      {name.trim().charAt(0).toUpperCase() || '•'}
    </span>
  )
}
