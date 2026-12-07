// lib/chat/notified-breakpoint.ts
//
// "Customer already notified on WhatsApp" breakpoint for admin chats, so two
// staff members never ping the same customer about the same messages.
//
// Two things record a WhatsApp hand-off: the conversation's last reminder
// (chat_threads.last_whatsapp_reminder_*) and each forwarded message's
// whatsapp_sent_at / whatsapp_sent_by_name. The breakpoint sits after the
// last message that existed at the most recent of those moments.

export interface BreakpointMessage {
  id: string
  created_at: string
  sender?: string | null
  whatsapp_sent_at?: string | null
  whatsapp_sent_by_name?: string | null
}

export interface NotifiedMark {
  /** When the customer was last notified. */
  at: string
  /** Who did it (staff name), when known. */
  by: string | null
  /** The breakpoint is drawn right after this message. */
  anchorId: string
  /** Staff messages after the breakpoint = what still needs a ping. */
  newStaffMessages: number
}

export function findNotifiedMark(
  messages: BreakpointMessage[],
  lastReminder?: { at: string; by: string | null } | null,
): NotifiedMark | null {
  let best: { at: string; by: string | null } | null = lastReminder ? { at: lastReminder.at, by: lastReminder.by } : null
  for (const m of messages) {
    if (!m.whatsapp_sent_at) continue
    if (!best || Date.parse(m.whatsapp_sent_at) > Date.parse(best.at)) {
      best = { at: m.whatsapp_sent_at, by: m.whatsapp_sent_by_name ?? null }
    }
  }
  if (!best) return null

  const cutoff = Date.parse(best.at)
  if (!Number.isFinite(cutoff)) return null
  let anchor: BreakpointMessage | null = null
  for (const m of messages) {
    const t = Date.parse(m.created_at)
    if (t <= cutoff && (!anchor || t >= Date.parse(anchor.created_at))) anchor = m
  }
  if (!anchor) return null

  const newStaffMessages = messages.filter((m) => Date.parse(m.created_at) > cutoff && m.sender !== 'customer').length
  return { ...best, anchorId: anchor.id, newStaffMessages }
}
