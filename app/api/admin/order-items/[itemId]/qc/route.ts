// app/api/admin/order-items/[itemId]/qc/route.ts
//
// POST { note? } — warehouse QC "Pass" for one item.
//
// Done on the server because the browser version wrote the item as passed,
// then separately moved the order and reloaded the list without waiting —
// when the first write was quietly refused (row-level security matches zero
// rows without an error), the next reload put the order straight back into
// Quality check. Here the write is verified, and once every item has passed
// the order moves to Pack & label (or Shipped for local shop orders) in the
// same request. Any active staff member who works QC.

import { NextRequest, NextResponse } from 'next/server'
import { requireStaffRole } from '@/lib/supabase/admin-auth'
import { staffName } from '@/lib/supabase/staff-name'
import { passItemQc } from '@/lib/orders/position'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest, { params }: { params: Promise<{ itemId: string }> }) {
  const auth = await requireStaffRole(['warehouse', 'manager', 'super_admin'])
  if (!auth.ok) return auth.response
  const { itemId } = await params
  if (!UUID.test(itemId)) return NextResponse.json({ error: 'Invalid item.' }, { status: 400 })

  const body = (await req.json().catch(() => ({}))) as { note?: unknown }
  const note = typeof body.note === 'string' ? body.note.slice(0, 500) : ''
  const name = (await staffName(auth.admin, auth.staffId)) ?? 'Staff'

  const result = await passItemQc(auth.admin, itemId, note, { id: auth.staffId, name })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: 500 })
  return NextResponse.json(result)
}
