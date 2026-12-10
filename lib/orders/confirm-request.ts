// lib/orders/confirm-request.ts
//
// SERVER-ONLY. Turns a quoted + paid request into a real order, entirely on
// the server with the service role, so it cannot be blocked or half-done by
// the browser's row-level security.
//
// Why this replaced the in-browser confirmRequestReal():
//   - The customer was taken from the admin screen's own cached list. Here
//     the order's owner is read from the request row itself, so the order is
//     always the customer's (orders.user_id = requests.user_id).
//   - The order is linked to the customer's chat thread and the customer's
//     account is told in two ways: a chat message carrying the order id, and
//     an in-app notification (their bell + My Orders).
//   - The message is sent automatically. Before, it was only a pop-up draft
//     staff had to remember to send.
//   - Safe to press twice: if the request already has an order, that order is
//     returned (and nothing is created or sent again).

import 'server-only'
import { createServiceRoleClient } from '@/lib/supabase/server'
import { getOrCreateGeneralThread, sendChatMessage } from '@/lib/supabase/chat'
import { formatItemLabel, orderConfirmedMessage } from '@/lib/chat/customerMessageTemplates'
import { ensureMessageTemplates } from '@/lib/chat/messageTemplates-server'

type Admin = ReturnType<typeof createServiceRoleClient>

export type ConfirmResult =
  | { ok: true; orderId: string; orderDisplayId: string; alreadyExisted: boolean; customerNotified: boolean; notifyError?: string }
  | { ok: false; error: string; status: number }

function stripInternalNoteTags(note: string): string {
  return note
    .replace(/^\[Confirm size\/color with customer\]\s*/, '')
    .replace(/\s*\(customer's estimate:.*?\)\s*$/, '')
    .trim()
}

async function pickSite(admin: Admin, wanted?: string | null): Promise<string | null> {
  if (wanted) {
    const { data } = await admin.from('sites').select('id').eq('id', wanted).maybeSingle()
    if (data?.id) return data.id as string
  }
  const { data: def } = await admin.from('sites').select('id').eq('is_default', true).limit(1).maybeSingle()
  if (def?.id) return def.id as string
  const { data: any } = await admin.from('sites').select('id').order('name').limit(1).maybeSingle()
  return (any?.id as string | undefined) ?? null
}

export async function confirmRequestOnServer(
  admin: Admin,
  input: { requestId: string; staffId: string; staffName: string; siteId?: string | null; notifyCustomer?: boolean },
): Promise<ConfirmResult> {
  const { data: req, error: reqError } = await admin
    .from('requests')
    .select(
      'id, user_id, display_id, link, note, quote, status, payment_confirmed_at, screenshot_url, chat_thread_id, item_name, confirmed_variant, product_image_url, seller_name, quantity',
    )
    .eq('id', input.requestId)
    .maybeSingle()
  if (reqError) return { ok: false, error: reqError.message, status: 500 }
  if (!req) return { ok: false, error: 'Request not found.', status: 404 }
  const r = req as unknown as {
    id: string
    user_id: string
    display_id: string
    link: string
    note: string | null
    quote: number | null
    status: string
    payment_confirmed_at: string | null
    screenshot_url: string | null
    chat_thread_id: string | null
    item_name: string | null
    confirmed_variant: string | null
    product_image_url: string | null
    seller_name: string | null
    quantity: number | null
  }

  // Already confirmed once (a double click, or a retry): hand back that order.
  const { data: existingOrder } = await admin
    .from('orders')
    .select('id, display_id')
    .eq('request_id', r.id)
    .neq('stage', 'cancelled')
    .order('created_at', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (existingOrder) {
    return {
      ok: true,
      orderId: existingOrder.id as string,
      orderDisplayId: existingOrder.display_id as string,
      alreadyExisted: true,
      customerNotified: false,
    }
  }

  if (r.status !== 'quoted') return { ok: false, error: 'This request isn’t ready to confirm (it needs a quote first).', status: 409 }
  if (!r.payment_confirmed_at) {
    return { ok: false, error: 'Payment must be confirmed before this request can be confirmed.', status: 409 }
  }
  const quote = Number(r.quote)
  if (!Number.isFinite(quote) || quote <= 0) return { ok: false, error: 'This request has no quote yet.', status: 409 }

  const siteId = await pickSite(admin, input.siteId)
  if (!siteId) return { ok: false, error: 'No warehouse site is configured yet.', status: 409 }

  // The customer's own conversation: the request's thread, else their general one.
  let threadId = r.chat_thread_id
  if (!threadId) {
    try {
      threadId = await getOrCreateGeneralThread(admin as never, r.user_id)
    } catch (e) {
      console.error('[confirm-request] no chat thread', e)
    }
  }

  // ── The order, owned by the request's own customer ────────────────────
  let orderId = ''
  let displayId = ''
  for (let attempt = 0; attempt < 5; attempt++) {
    const { data, error } = await admin
      .from('orders')
      .insert({
        user_id: r.user_id,
        channel: 3,
        stage: 'ordered',
        currency: 'LKR',
        total_value: quote,
        request_id: r.id,
        site_id: siteId,
        chat_thread_id: threadId,
      } as never)
      .select('id, display_id')
      .single()
    if (!error && data) {
      orderId = (data as { id: string }).id
      displayId = (data as { display_id: string }).display_id
      break
    }
    const collision = error?.code === '23505' && /display_id/i.test(error.message)
    if (!collision || attempt === 4) return { ok: false, error: error?.message ?? 'Could not create the order.', status: 500 }
  }

  const baseTitle = r.item_name?.trim() || stripInternalNoteTags(r.note ?? '') || r.link
  const fullTitle = r.confirmed_variant?.trim() ? `${r.confirmed_variant.trim()} - ${baseTitle}` : baseTitle
  const { error: itemError } = await admin.from('order_items').insert({
    order_id: orderId,
    title: fullTitle.length > 60 ? `${fullTitle.slice(0, 57)}...` : fullTitle,
    quantity: r.quantity ?? 1,
    unit_price: quote,
    request_link: r.link,
    screenshot_url: r.screenshot_url ?? null,
    product_image_url: r.product_image_url ?? null,
    seller_name: r.seller_name ?? null,
    seller_type: 'individual',
  } as never)
  if (itemError) {
    // Don't leave an empty order behind.
    await admin.from('orders').delete().eq('id', orderId)
    return { ok: false, error: itemError.message, status: 500 }
  }

  const { error: statusError } = await admin.from('requests').update({ status: 'confirmed' } as never).eq('id', r.id)
  if (statusError) return { ok: false, error: statusError.message, status: 500 }

  // Paid before it was created (checked above). Ignored if the payments SQL hasn't run.
  await admin
    .from('orders')
    .update({ payment_status: 'paid' } as never)
    .eq('id', orderId)
    .then(({ error }) => error && error.code !== '42703' && console.error('[confirm-request] payment_status', error.message))

  // ── Tell the customer: chat message (with the order id) + in-app notice ─
  let customerNotified = false
  let notifyError: string | undefined
  if (input.notifyCustomer !== false) {
    const label = formatItemLabel(baseTitle, r.confirmed_variant)
    if (threadId) {
      try {
        await ensureMessageTemplates()
        await sendChatMessage(admin as never, {
          threadId,
          sender: 'ops',
          senderName: input.staffName || 'Wishdrop',
          text: orderConfirmedMessage(displayId, label, quote, 1),
          attachmentUrl: null,
          requestId: r.id,
          orderId,
        })
        customerNotified = true
      } catch (e) {
        notifyError = e instanceof Error ? e.message : 'The chat message could not be sent.'
        console.error('[confirm-request] chat message failed', e)
      }
    } else {
      notifyError = 'The customer has no chat thread to send the message to.'
    }

    await admin
      .from('notifications')
      .insert({
        user_id: r.user_id,
        type: 'order_update',
        title: `Your order ${displayId} is confirmed`,
        body: `We’ve confirmed your request ${r.display_id} as order ${displayId}. We’ll update you as it moves along.`,
        link: '/account/orders',
      } as never)
      .then(({ error }) => error && console.error('[confirm-request] notification', error.message))
  }

  return { ok: true, orderId, orderDisplayId: displayId, alreadyExisted: false, customerNotified, notifyError }
}
