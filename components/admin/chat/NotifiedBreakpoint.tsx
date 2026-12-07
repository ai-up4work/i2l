'use client'

// components/admin/chat/NotifiedBreakpoint.tsx
//
// The divider drawn in an admin chat after the last message the customer has
// already been told about on WhatsApp. See lib/chat/notified-breakpoint.ts.

import { FaWhatsapp } from 'react-icons/fa'
import type { NotifiedMark } from '@/lib/chat/notified-breakpoint'

export default function NotifiedBreakpoint({ mark }: { mark: NotifiedMark }) {
  const when = new Date(mark.at).toLocaleString([], { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })
  const fresh = mark.newStaffMessages
  return (
    <div className="my-3 flex items-center gap-2" role="separator" aria-label="Customer already notified up to here">
      <span className="h-px flex-1 bg-teal/40" />
      <span
        className={`inline-flex flex-wrap items-center justify-center gap-x-1.5 rounded-full px-3 py-1 text-center text-[11px] font-semibold ring-1 ring-inset ${
          fresh > 0 ? 'bg-gold/15 text-ink/80 ring-gold/40' : 'bg-teal/10 text-teal-deep ring-teal/30'
        }`}
      >
        <FaWhatsapp size={12} aria-hidden />
        Customer notified up to here · {mark.by ?? 'staff'} · {when}
        <span className="font-medium opacity-80">
          {fresh > 0 ? `— ${fresh} new message${fresh === 1 ? '' : 's'} below not notified yet` : '— nothing new, don’t notify again'}
        </span>
      </span>
      <span className="h-px flex-1 bg-teal/40" />
    </div>
  )
}
