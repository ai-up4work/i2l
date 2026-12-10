// lib/orders/position.ts
//
// SERVER-ONLY. Where an order sits in the warehouse pipeline, and the writes
// that move it — all done with the service role, never the browser's own
// row-level-security-limited session.
//
// The database only has the coarse stage enum (ordered / quality_check /
// shipped / delivered / cancelled). The finer queue is a "substage" marker
// kept as the newest internal note on the order (see lib/supabase/orders-admin.ts):
//
//   ordered                         -> Ordered
//   quality_check + qc_pending/none -> Quality check
//   quality_check + qc_passed       -> Pack & label
//   quality_check + packed          -> Export bin
//   quality_check + in_transit      -> In transit
//   shipped                         -> Shipped (arrived in Sri Lanka)
//   delivered                       -> Delivered
//
// Per-item QC (order_items.qc_passed_at) must agree with the queue: the Pack
// & label screen is built from those per-item marks, so moving an order
// forward past QC marks every item passed, and moving it back to QC (or to
// Ordered) clears them — otherwise an order would sit in two queues at once
// or snap back on the next refresh.

import 'server-only'
import { createServiceRoleClient } from '@/lib/supabase/server'
import { POSITIONS, POSITION_LABEL, currentPosition, nextPosition, type OrderPosition, type Substage } from '@/lib/orders/position-shared'

type Admin = ReturnType<typeof createServiceRoleClient>

export { POSITIONS, POSITION_LABEL, currentPosition, nextPosition } from '@/lib/orders/position-shared'
export type { OrderPosition } from '@/lib/orders/position-shared'
const SUBSTAGE_PREFIX = '[substage] '

const TARGET: Record<OrderPosition, { stage: 'ordered' | 'quality_check' | 'shipped' | 'delivered'; substage: Substage | null }> = {
  ordered: { stage: 'ordered', substage: null },
  qc: { stage: 'quality_check', substage: 'qc_pending' },
  'pack-label': { stage: 'quality_check', substage: 'qc_passed' },
  'export-bin': { stage: 'quality_check', substage: 'packed' },
  'in-transit': { stage: 'quality_check', substage: 'in_transit' },
  shipped: { stage: 'shipped', substage: null },
  delivered: { stage: 'delivered', substage: null },
}

async function latestSubstage(admin: Admin, orderId: string): Promise<Substage | null> {
  const { data } = await admin
    .from('order_internal_notes')
    .select('text')
    .eq('order_id', orderId)
    .like('text', `${SUBSTAGE_PREFIX}%`)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  const text = (data as { text?: string } | null)?.text
  if (!text) return null
  const token = text.slice(SUBSTAGE_PREFIX.length).split(' — ')[0].trim()
  return (['qc_pending', 'qc_passed', 'packed', 'in_transit'] as string[]).includes(token) ? (token as Substage) : null
}

async function loadOrder(admin: Admin, orderId: string) {
  const run = (cols: string) => admin.from('orders').select(cols).eq('id', orderId).maybeSingle()
  let { data, error } = await run('id, display_id, stage, payment_status, store_origin')
  if (error && error.code === '42703') ({ data, error } = await run('id, display_id, stage, payment_status'))
  if (error && error.code === '42703') ({ data, error } = await run('id, display_id, stage'))
  if (error) return { error: error.message }
  return { order: (data ?? null) as unknown as { id: string; display_id: string; stage: string; payment_status?: string | null; store_origin?: string | null } | null }
}

export type MoveOutcome =
  | { ok: true; orderId: string; displayId: string; from: OrderPosition | null; to: OrderPosition; unchanged?: boolean }
  | { ok: false; orderId: string; displayId?: string; error: string }

export async function moveOrder(
  admin: Admin,
  orderId: string,
  target: OrderPosition | 'next',
  staff: { id: string; name: string },
  opts: { force?: boolean } = {},
): Promise<MoveOutcome> {
  const loaded = await loadOrder(admin, orderId)
  if ('error' in loaded && loaded.error) return { ok: false, orderId, error: loaded.error }
  const order = loaded.order
  if (!order) return { ok: false, orderId, error: 'Order not found.' }
  const displayId = order.display_id

  const substage = order.stage === 'quality_check' ? await latestSubstage(admin, orderId) : null
  const from = currentPosition(order.stage, substage)
  if (!from) return { ok: false, orderId, displayId, error: 'This order is cancelled, so its stage can’t be changed.' }

  const isLocal = order.store_origin === 'LK'
  const to = target === 'next' ? nextPosition(from, isLocal) : target
  if (!to) return { ok: false, orderId, displayId, error: 'Already at the last step.' }
  if (to === from) return { ok: true, orderId, displayId, from, to, unchanged: true }

  const forward = POSITIONS.indexOf(to) > POSITIONS.indexOf(from)
  if (forward && !opts.force && order.payment_status === 'unpaid') {
    return { ok: false, orderId, displayId, error: 'Waiting for payment. Mark it paid first, or move it anyway.' }
  }

  const goal = TARGET[to]
  const now = Date.now()
  const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString()

  // 1. Real stage (only when it changes).
  if (goal.stage !== order.stage) {
    const update: Record<string, unknown> = { stage: goal.stage, stage_entered_at: iso(0) }
    if (goal.stage === 'delivered') update.delivered_confirmed_by = 'warehouse'
    let { data: updated, error } = await admin.from('orders').update(update as never).eq('id', orderId).select('id')
    if (error && error.code === '42703' && 'delivered_confirmed_by' in update) {
      delete update.delivered_confirmed_by
      ;({ data: updated, error } = await admin.from('orders').update(update as never).eq('id', orderId).select('id'))
    }
    if (error) return { ok: false, orderId, displayId, error: error.message }
    if (!updated || updated.length === 0) return { ok: false, orderId, displayId, error: 'The database did not change this order.' }
    await admin
      .from('order_stage_history')
      .insert({ order_id: orderId, stage: goal.stage, by_staff_id: staff.id, note: `Set to ${POSITION_LABEL[to]} by staff`, created_at: iso(0) } as never)
  }

  // 2. Per-item QC marks must agree with the queue.
  const needsItemsPassed = POSITIONS.indexOf(to) >= POSITIONS.indexOf('pack-label')
  const clearsItems = to === 'ordered' || to === 'qc'
  if (needsItemsPassed) {
    await admin
      .from('order_items')
      .update({ qc_passed_at: iso(0), qc_note: 'Passed (stage set by staff)' } as never)
      .eq('order_id', orderId)
      .is('qc_passed_at', null)
  } else if (clearsItems) {
    await admin.from('order_items').update({ qc_passed_at: null, qc_note: null } as never).eq('order_id', orderId)
  }

  // 3. Queue marker. Written last so it is the newest note, with its own
  //    later timestamp so ordering can never tie with the readable note.
  if (goal.stage === 'quality_check' && goal.substage) {
    const { error } = await admin
      .from('order_internal_notes')
      .insert({ order_id: orderId, staff_id: staff.id, text: `${SUBSTAGE_PREFIX}${goal.substage} — Set by ${staff.name}`, created_at: iso(5) } as never)
    if (error) return { ok: false, orderId, displayId, error: `Stage changed, but the queue marker failed: ${error.message}` }
  }
  await admin
    .from('order_internal_notes')
    .insert({ order_id: orderId, staff_id: staff.id, text: `Stage set by ${staff.name}: ${POSITION_LABEL[from]} → ${POSITION_LABEL[to]}`, created_at: iso(2) } as never)

  return { ok: true, orderId, displayId, from, to }
}

/**
 * Warehouse QC "Pass" for one item: writes the per-item mark (verified — a
 * write that matches no row is an error, not a silent success) and, once
 * EVERY item on the order has passed, advances the order: to Pack & label
 * for export orders, straight to Shipped for local shop orders.
 */
export async function passItemQc(
  admin: Admin,
  itemId: string,
  note: string,
  staff: { id: string; name: string },
): Promise<
  | { ok: true; orderId: string; allPassed: boolean; movedTo: OrderPosition | null }
  | { ok: false; error: string }
> {
  const { data: item, error: itemError } = await admin
    .from('order_items')
    .update({ qc_passed_at: new Date().toISOString(), qc_note: note.trim() || 'Passed QC' } as never)
    .eq('id', itemId)
    .select('id, order_id')
    .maybeSingle()
  if (itemError) return { ok: false, error: itemError.message }
  if (!item) return { ok: false, error: 'That item was not found.' }
  const orderId = (item as { order_id: string }).order_id

  const { data: items } = await admin.from('order_items').select('id, qc_passed_at').eq('order_id', orderId)
  const allPassed = (items ?? []).length > 0 && (items ?? []).every((i) => !!(i as { qc_passed_at: string | null }).qc_passed_at)
  if (!allPassed) return { ok: true, orderId, allPassed: false, movedTo: null }

  const loaded = await loadOrder(admin, orderId)
  const order = 'order' in loaded ? loaded.order : null
  if (!order || order.stage !== 'quality_check') return { ok: true, orderId, allPassed: true, movedTo: null }

  const isLocal = order.store_origin === 'LK'
  const substage = await latestSubstage(admin, orderId)
  // Only advance from the QC step; never drag a packed order backwards.
  if (!isLocal && substage && substage !== 'qc_pending') return { ok: true, orderId, allPassed: true, movedTo: null }

  const moved = await moveOrder(admin, orderId, isLocal ? 'shipped' : 'pack-label', staff, { force: true })
  if (!moved.ok) return { ok: false, error: moved.error }
  return { ok: true, orderId, allPassed: true, movedTo: moved.to }
}
