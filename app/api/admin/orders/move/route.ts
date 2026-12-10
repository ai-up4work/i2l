// app/api/admin/orders/move/route.ts
//
// POST { orderIds: string[], target: 'next' | OrderPosition, force?: boolean }
//
// Set or promote the stage of one or many orders, at any stage. Manager and
// Super Admin (the same people who may override a stage today). Each order is
// moved independently and the answer lists what happened to every one, so one
// stuck order never blocks the rest.
//
//   target 'next'  -> promote each order one step along its own pipeline
//                     (local shop orders skip the export steps)
//   target <step>  -> put every order at that step
//
// Customers are NOT messaged by this route — it is for corrections and
// catch-up. See lib/orders/position.ts for exactly what each move changes.

import { NextRequest, NextResponse } from 'next/server'
import { requireStaffRole } from '@/lib/supabase/admin-auth'
import { staffName } from '@/lib/supabase/staff-name'
import { logAuditEvent } from '@/lib/audit-event'
import { moveOrder, POSITIONS, POSITION_LABEL, type OrderPosition } from '@/lib/orders/position'

export const runtime = 'nodejs'
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest) {
  const auth = await requireStaffRole(['manager', 'super_admin'])
  if (!auth.ok) return auth.response

  const body = (await req.json().catch(() => null)) as { orderIds?: unknown; target?: unknown; force?: unknown } | null
  const ids = Array.isArray(body?.orderIds) ? (body!.orderIds as unknown[]).filter((v): v is string => typeof v === 'string' && UUID.test(v)) : []
  const unique = [...new Set(ids)]
  if (unique.length === 0) return NextResponse.json({ error: 'Choose at least one order.' }, { status: 400 })
  if (unique.length > 100) return NextResponse.json({ error: 'Move up to 100 orders at a time.' }, { status: 400 })

  const target = body?.target
  if (target !== 'next' && !(typeof target === 'string' && (POSITIONS as string[]).includes(target))) {
    return NextResponse.json({ error: 'Choose a stage to move to.' }, { status: 400 })
  }

  const name = (await staffName(auth.admin, auth.staffId)) ?? 'Staff'
  const results = []
  for (const id of unique) {
    results.push(await moveOrder(auth.admin, id, target as OrderPosition | 'next', { id: auth.staffId, name }, { force: body?.force === true }))
  }

  const moved = results.filter((r) => r.ok && !r.unchanged)
  void logAuditEvent({
    entity: 'order',
    label: `${moved.length} order${moved.length === 1 ? '' : 's'}`,
    summary: `${name} ${target === 'next' ? 'promoted' : `set to ${POSITION_LABEL[target as OrderPosition]}`}: ${moved.length} of ${unique.length} order${unique.length === 1 ? '' : 's'}`,
    severity: 'warning',
    detail: { target, force: body?.force === true, orders: results.map((r) => ({ id: r.displayId ?? r.orderId, ok: r.ok, to: r.ok ? r.to : undefined, error: r.ok ? undefined : r.error })) },
    route: '/admin/orders',
  })

  return NextResponse.json({
    ok: results.every((r) => r.ok),
    moved: moved.length,
    results: results.map((r) =>
      r.ok
        ? { orderId: r.orderId, displayId: r.displayId, ok: true, from: r.from, to: r.to, unchanged: r.unchanged === true }
        : { orderId: r.orderId, displayId: r.displayId, ok: false, error: r.error },
    ),
  })
}
