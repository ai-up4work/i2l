// app/api/admin/requests/[requestId]/confirm/route.ts
//
// POST { siteId?, notifyCustomer? } — turn a quoted + paid request into an
// order. Manager, Sales and Super Admin. Done on the server: see
// lib/orders/confirm-request.ts for what it guarantees (the order belongs to
// the request's own customer, the customer is messaged with the order id
// automatically, and pressing it twice never creates a second order).

import { NextRequest, NextResponse } from 'next/server'
import { requireStaffRole } from '@/lib/supabase/admin-auth'
import { staffName } from '@/lib/supabase/staff-name'
import { confirmRequestOnServer } from '@/lib/orders/confirm-request'
import { logAuditEvent } from '@/lib/audit-event'

export const runtime = 'nodejs'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export async function POST(req: NextRequest, { params }: { params: Promise<{ requestId: string }> }) {
  const auth = await requireStaffRole(['manager', 'sales', 'super_admin'])
  if (!auth.ok) return auth.response
  const { requestId } = await params
  if (!UUID.test(requestId)) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 })

  const body = (await req.json().catch(() => ({}))) as { siteId?: unknown; notifyCustomer?: unknown }
  const name = (await staffName(auth.admin, auth.staffId)) ?? 'Wishdrop'

  const result = await confirmRequestOnServer(auth.admin, {
    requestId,
    staffId: auth.staffId,
    staffName: name,
    siteId: typeof body.siteId === 'string' ? body.siteId : null,
    notifyCustomer: body.notifyCustomer !== false,
  })
  if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })

  if (!result.alreadyExisted) {
    void logAuditEvent({
      entity: 'order',
      label: result.orderDisplayId,
      summary: `${name} confirmed a request as order ${result.orderDisplayId}${result.customerNotified ? ' and messaged the customer' : ''}`,
      route: `/admin/orders/${result.orderDisplayId}`,
    })
  }
  return NextResponse.json(result)
}
