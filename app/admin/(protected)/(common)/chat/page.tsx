// app/admin/(common)/chat/page.tsx
'use client'

import { Fragment, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { BellRing, CheckCheck, CheckSquare, ChevronDown, Copy, FilePlus2, MessageSquare, Paperclip, RefreshCw, Reply, Search, Send, Tag, Trash2, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { triggerWhatsAppRelay } from '@/lib/chat/relay-client'
import {
  type ChatMessageRow,
  buildReplyBody,
  fetchRecentThreadMessages,
  fetchOlderThreadMessages,
  fetchOrderMessages,
  fetchRequestMessages,
  inferAttachmentKind,
  markThreadRead,
  parseReplyBody,
  removeMessageAttachment,
  sendChatMessage,
  subscribeToMessageDeletes,
  subscribeToThreadMessages,
  uploadChatAttachment,
} from '@/lib/supabase/chat'
import { deriveHandle } from '@/contexts/ChatContext'
import AttachmentMedia from '@/components/chat/AttachmentMedia'
import RetagMessageDialog, { type RetagResult } from '@/components/admin/chat/RetagMessageDialog'
import CreateRequestDialog from '@/components/admin/requests/CreateRequestDialog'
import AttachmentAlbum from '@/components/chat/AttachmentAlbum'
import { groupIntoAlbums } from '@/lib/chat-albums'
import WhatsAppHandoffDialog, { type HandoffSent } from '@/components/admin/chat/WhatsAppHandoffDialog'
import NotifiedBreakpoint from '@/components/admin/chat/NotifiedBreakpoint'
import { findNotifiedMark } from '@/lib/chat/notified-breakpoint'
import { defaultTargets, type Context, type LinkTarget } from '@/lib/chat/whatsapp-handoff'
import { formatPhone } from '@/lib/whatsapp/verification'
import AttachNumberDialog from '@/components/admin/AttachNumberDialog'
import { ConfirmDialog, ContextMenu, type MenuItem } from '@/components/shared/ContextMenu'
import { FaWhatsapp } from 'react-icons/fa'

type ThreadRow = {
  id: string
  user_id: string
  request_id: string | null
  order_id: string | null
  /** Rollup of the most recent TAGGED message in this thread — see
   * Wishdrop-chat-threads-context-rollup.sql. Unlike request_id/order_id
   * above (set only at thread-creation time, and effectively always
   * null since threads are reused per-customer rather than created per
   * request/order), these stay current as the conversation goes on. */
  last_request_id: string | null
  last_order_id: string | null
  last_activity: string
  unread: boolean
  profiles: { full_name: string; email: string; chat_handle: string | null; avatar_url: string | null } | null
}

type ThreadListItem = ThreadRow & {
  lastMessage: ChatMessageRow | null
}

type ProfileLookupRow = {
  id: string
  full_name: string
  email: string
  chat_handle: string | null
  avatar_url: string | null
}

const AVATAR_COLORS = ['bg-teal-deep', 'bg-indigo', 'bg-gold-deep', 'bg-teal', 'bg-indigo-deep', 'bg-ink/60']
const PREVIEW_MESSAGE_LIMIT = 500 // recent messages fetched across all threads to derive previews
const THREAD_QUERY_PARAM = 'thread'

function initialsFor(name: string) {
  const cleaned = name.replace(/^@/, '')
  const parts = cleaned.trim().split(/\s+/)
  const first = parts[0]?.[0] ?? ''
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? '' : ''
  return (first + last).toUpperCase()
}

function displayHandle(row: { full_name: string; email: string; chat_handle: string | null } | null | undefined) {
  if (!row) return ''
  const raw = row.chat_handle?.trim() || deriveHandle(row.full_name || row.email || 'Customer')
  return raw.startsWith('@') ? raw : `@${raw}`
}

function formatTime(iso: string) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}

function formatDateLabel(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  const sameDay = (a: Date, b: Date) =>
    a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
  if (sameDay(d, today)) return 'Today'
  if (sameDay(d, yesterday)) return 'Yesterday'
  return d.toLocaleDateString([], { day: '2-digit', month: '2-digit', year: 'numeric' })
}

function groupByDate(messages: ChatMessageRow[]) {
  const groups: { label: string; messages: ChatMessageRow[] }[] = []
  for (const m of messages) {
    const label = formatDateLabel(m.created_at)
    const last = groups[groups.length - 1]
    if (last && last.label === label) last.messages.push(m)
    else groups.push({ label, messages: [m] })
  }
  return groups
}

// threadLabel (Request thread / Order thread, derived from
// chat_threads.request_id/order_id) is gone — those columns are only
// ever set at thread-CREATION time, and since a customer's thread is
// reused for their whole lifetime rather than created per request/
// order, they're effectively always null now. The order pill rendered
// in the thread list below reads last_order_id (the live rollup)
// instead — see Wishdrop-chat-threads-context-rollup.sql.

function Avatar({
  name,
  avatarUrl,
  colorClass,
  sizeClass = 'h-10 w-10',
  textClass = 'text-sm',
}: {
  name: string
  avatarUrl?: string | null
  colorClass: string
  sizeClass?: string
  textClass?: string
}) {
  const [broken, setBroken] = useState(false)
  const showImage = Boolean(avatarUrl) && !broken

  if (showImage) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={avatarUrl ?? undefined}
        alt={name}
        onError={() => setBroken(true)}
        className={`flex-none rounded-full object-cover ${sizeClass}`}
      />
    )
  }

  return (
    <span
      className={`grid flex-none place-items-center rounded-full font-semibold text-white ${colorClass} ${sizeClass} ${textClass}`}
    >
      {initialsFor(name)}
    </span>
  )
}

function AdminChatPageInner() {
  const supabaseRef = useRef(createClient())
  const router = useRouter()
  const searchParams = useSearchParams()

  const [staffName, setStaffName] = useState('Support')
  const [staffRole, setStaffRole] = useState<string | null>(null)

  const [threads, setThreads] = useState<ThreadListItem[]>([])
  const [threadsLoading, setThreadsLoading] = useState(true)
  // Maps an order's real uuid (chat_threads.last_order_id) to its
  // human-readable display_id ("WD-1044") — chat_threads only ever
  // stores the uuid FK, never the display string, so this is what the
  // thread-list pill and the order search filter both read from.
  const [orderDisplayById, setOrderDisplayById] = useState<Map<string, string>>(new Map())
  // Same idea, for requests — needed for the per-message request badge
  // (chat_messages.request_id) the same way orderDisplayById backs the
  // per-message order badge. requests.display_id is its own human id
  // (e.g. "REQ-10005"), same pattern as orders.display_id.
  const [requestDisplayById, setRequestDisplayById] = useState<Map<string, string>>(new Map())
  const [selectedId, setSelectedId] = useState<string | null>(() => searchParams.get(THREAD_QUERY_PARAM))
  const [messages, setMessages] = useState<ChatMessageRow[]>([])
  const [messagesLoading, setMessagesLoading] = useState(false)

  const [search, setSearch] = useState('')
  const [tab, setTab] = useState<'all' | 'unread' | 'order'>('all')
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [listCollapsed, setListCollapsed] = useState(false)

  const [draft, setDraft] = useState('')
  const [replyingTo, setReplyingTo] = useState<{ id: string; sender: string; text: string } | null>(null)
  const [pendingFiles, setPendingFiles] = useState<File[]>([])
  const [fileError, setFileError] = useState<string | null>(null)
  const [sending, setSending] = useState(false)
  const [hasMoreMessages, setHasMoreMessages] = useState(false)
  const [loadingMoreMessages, setLoadingMoreMessages] = useState(false)

  const scrollRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const isLoadingOlderRef = useRef(false)
  const prevScrollHeightRef = useRef(0)

  useEffect(() => {
    ;(async () => {
      const supabase = supabaseRef.current
      const {
        data: { user },
      } = await supabase.auth.getUser()
      if (!user) return
      const { data: staff } = await supabase.from('staff_accounts').select('name, role').eq('user_id', user.id).maybeSingle()
      setStaffName(staff?.name ?? user.email ?? 'Support')
      setStaffRole((staff?.role as string | undefined) ?? null)
    })()
  }, [])

  const loadThreads = useCallback(async () => {
    const supabase = supabaseRef.current
    setThreadsLoading(true)
    const [{ data: threadRows, error: threadsError }, { data: recentMessages, error: messagesError }] =
      await Promise.all([
        supabase
          .from('chat_threads')
          .select('id, user_id, request_id, order_id, last_request_id, last_order_id, last_activity, unread')
          .order('last_activity', { ascending: false }),
        supabase
          .from('chat_messages')
          .select('*')
          .order('created_at', { ascending: false })
          .limit(PREVIEW_MESSAGE_LIMIT),
      ])

    if (threadsError) {
      console.error('[admin chat] failed to load threads', threadsError)
      setThreadsLoading(false)
      return
    }

    const userIds = Array.from(
      new Set(((threadRows ?? []) as Array<Pick<ThreadRow, 'user_id'>>).map((t) => t.user_id)),
    )

    let profileRows: ProfileLookupRow[] = []
    let profilesError: unknown = null

    if (userIds.length > 0) {
      const res = await supabase
        .from('profiles')
        .select('id, full_name, email, chat_handle, avatar_url')
        .in('id', userIds)
      profileRows = res.data ?? []
      profilesError = res.error
    }

    if (profilesError) console.error('[admin chat] failed to load customer profiles', profilesError)
    const profileById = new Map(
      profileRows.map((p) => [
        p.id,
        { full_name: p.full_name, email: p.email, chat_handle: p.chat_handle, avatar_url: p.avatar_url },
      ]),
    )

    const latestByThread = new Map<string, ChatMessageRow>()
    for (const m of (recentMessages ?? []) as ChatMessageRow[]) {
      if (!latestByThread.has(m.thread_id)) latestByThread.set(m.thread_id, m)
    }
    if (messagesError) console.error('[admin chat] failed to load message previews', messagesError)

    // Resolve last_order_id (a uuid) -> its human display_id ("WD-1044")
    // for the thread-list pill and the search filter. One small IN
    // query, not a join on every thread row.
    const orderIds = Array.from(
      new Set(
        ((threadRows ?? []) as Array<Pick<ThreadRow, 'last_order_id'>>)
          .map((t) => t.last_order_id)
          .filter((id): id is string => Boolean(id)),
      ),
    )
    if (orderIds.length > 0) {
      const { data: orderRows, error: ordersError } = await supabase
        .from('orders')
        .select('id, display_id')
        .in('id', orderIds)
      if (ordersError) {
        console.error('[admin chat] failed to resolve order display ids', ordersError)
      } else {
        setOrderDisplayById(new Map((orderRows ?? []).map((o) => [o.id as string, o.display_id as string])))
      }
    } else {
      setOrderDisplayById(new Map())
    }

    setThreads(
      (threadRows ?? []).map((t) => ({
        ...t,
        profiles: profileById.get(t.user_id) ?? null,
        lastMessage: latestByThread.get(t.id) ?? null,
      })),
    )
    setThreadsLoading(false)
  }, [])

  useEffect(() => {
    loadThreads()
  }, [loadThreads])

  useEffect(() => {
    if (threadsLoading || !selectedId) return
    const stillExists = threads.some((t) => t.id === selectedId)
    if (!stillExists) setSelectedId(null)
  }, [threadsLoading, threads, selectedId])

  const loadThreadMessages = useCallback(async (threadId: string) => {
    setMessagesLoading(true)
    try {
      const { messages: rows, hasMore } = await fetchRecentThreadMessages(supabaseRef.current, threadId)
      setMessages(rows)
      setHasMoreMessages(hasMore)
    } catch (err) {
      console.error('[admin chat] failed to load messages', err)
    } finally {
      setMessagesLoading(false)
    }
  }, [])

  const loadOlderMessages = useCallback(async () => {
    if (!selectedId || !hasMoreMessages || loadingMoreMessages) return
    const oldest = messages[0]
    if (!oldest) return
    setLoadingMoreMessages(true)
    const el = scrollRef.current
    if (el) {
      isLoadingOlderRef.current = true
      prevScrollHeightRef.current = el.scrollHeight
    }
    try {
      const { messages: rows, hasMore } = await fetchOlderThreadMessages(supabaseRef.current, selectedId, oldest.created_at)
      setMessages((prev) => [...rows, ...prev])
      setHasMoreMessages(hasMore)
    } catch (err) {
      console.error('[admin chat] failed to load older messages', err)
    } finally {
      setLoadingMoreMessages(false)
    }
  }, [selectedId, hasMoreMessages, loadingMoreMessages, messages])

  // Resolves order_id/request_id -> their human display ids (WD-1044 /
  // REQ-10005) for whatever's actually in the currently loaded message
  // list — not just the thread-level last_order_id/last_request_id
  // rollup, since an OLDER message in a long-running thread can be
  // tagged to a different order/request than whatever the thread was
  // "last" about. Only fetches ids not already resolved.
  useEffect(() => {
    const missingOrderIds = Array.from(
      new Set(messages.map((m) => m.order_id).filter((id): id is string => id != null && !orderDisplayById.has(id))),
    )
    const missingRequestIds = Array.from(
      new Set(
        messages.map((m) => m.request_id).filter((id): id is string => id != null && !requestDisplayById.has(id)),
      ),
    )
    if (missingOrderIds.length === 0 && missingRequestIds.length === 0) return

    const supabase = supabaseRef.current
    if (missingOrderIds.length > 0) {
      supabase
        .from('orders')
        .select('id, display_id')
        .in('id', missingOrderIds)
        .then(({ data }) => {
          if (!data || data.length === 0) return
          setOrderDisplayById((prev) => {
            const next = new Map(prev)
            for (const o of data) next.set(o.id, o.display_id)
            return next
          })
        })
    }
    if (missingRequestIds.length > 0) {
      supabase
        .from('requests')
        .select('id, display_id')
        .in('id', missingRequestIds)
        .then(({ data }) => {
          if (!data || data.length === 0) return
          setRequestDisplayById((prev) => {
            const next = new Map(prev)
            for (const r of data) next.set(r.id, r.display_id)
            return next
          })
        })
    }
  }, [messages, orderDisplayById, requestDisplayById])

  // Filters the open thread down to messages tagged to ONE order OR ONE
  // request — reuses fetchOrderMessages/fetchRequestMessages (already
  // existed for the order/request detail pages' own mini chat panels,
  // just never wired into the main inbox). null = no filter (the
  // normal paginated fetchRecentThreadMessages view). A single
  // {type, id} slot rather than two independent order/request filters
  // — the two are mutually exclusive by construction (picking one
  // clears the other) rather than needing separate state to enforce
  // that. Resets whenever a different thread is opened.
  const [messageFilter, setMessageFilter] = useState<{ type: 'order' | 'request'; id: string } | null>(null)

  // Message being re-tagged (opens RetagMessageDialog). Staff fix a
  // customer's wrong or missing order/request tag here, so the message
  // shows up in that order's/request's own chat panel.
  const [retagTarget, setRetagTarget] = useState<ChatMessageRow | null>(null)
  // The rest of the album when a photo album is re-tagged (tagged together).
  const [retagAlsoIds, setRetagAlsoIds] = useState<string[]>([])
  // Customer sent a product link straight to us (chat or WhatsApp) and no
  // request exists for it: staff create one on their behalf from the
  // message itself. Opens CreateRequestDialog with the customer, link and
  // message pre-filled.
  const [attachNumberOpen, setAttachNumberOpen] = useState(false)
  const [createFrom, setCreateFrom] = useState<{ messageId: string; link: string } | null>(null)
  const openRetag = (members: ChatMessageRow[]) => {
    setRetagTarget(members[0])
    setRetagAlsoIds(members.slice(1).map((x) => x.id))
  }

  // ── WhatsApp hand-off (wa.me deep links, no Meta API) ──
  // The customer's VERIFIED WhatsApp number + last reminder, per open
  // conversation. null while loading / when nothing is open.
  const [waInfo, setWaInfo] = useState<{
    customer: { name: string; firstName: string | null; verifiedPhone: string | null; givenPhone?: string | null; userId?: string }
    lastReminder: { at: string; by: string | null } | null
  } | null>(null)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedMsgIds, setSelectedMsgIds] = useState<Set<string>>(new Set())
  const [handoff, setHandoff] = useState<{ kind: 'messages'; ids: string[] } | { kind: 'reminder' } | null>(null)

  // ── Message and conversation actions (WhatsApp-style menu) ──
  // Hard deletes (a customer's message, a whole conversation) are Manager and
  // Super Admin only — the same rule the server enforces.
  const canHardDelete = staffRole === 'super_admin' || staffRole === 'manager'
  const [menu, setMenu] = useState<{ x: number; y: number; title?: string; items: MenuItem[] } | null>(null)
  const closeMenu = useCallback(() => setMenu(null), [])
  const [confirmAction, setConfirmAction] = useState<
    { kind: 'messages'; ids: string[]; fromCustomer: boolean } | { kind: 'thread'; id: string; name: string } | null
  >(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const [confirmError, setConfirmError] = useState<string | null>(null)

  const openMessageMenu = (at: { x: number; y: number }, members: ChatMessageRow[], text: string) => {
    const m = members[0]
    const last = members[members.length - 1]
    const isOps = m.sender === 'ops'
    const isAlbum = members.length > 1
    const memberIds = members.map((x) => x.id)
    const link = (text || '').match(/https?:\/\/[^\s<>"')]+/i)?.[0]
    const items: MenuItem[] = [
      {
        key: 'reply',
        label: 'Reply',
        icon: <Reply size={16} />,
        onSelect: () => setReplyingTo({ id: last.id, sender: m.sender, text: text || (isAlbum ? '📷 Photos' : '') }),
      },
    ]
    if (text) {
      items.push({
        key: 'copy',
        label: 'Copy text',
        icon: <Copy size={16} />,
        onSelect: () => void navigator.clipboard?.writeText(text),
      })
    }
    items.push({ key: 'tag', label: 'Tag to order or request', icon: <Tag size={16} />, onSelect: () => openRetag(members) })
    if (!isOps && link && !m.request_id && !m.order_id) {
      items.push({
        key: 'create',
        label: 'Create request from link',
        icon: <FilePlus2 size={16} />,
        onSelect: () => setCreateFrom({ messageId: m.id, link }),
      })
    }
    if (isOps && waInfo?.customer.verifiedPhone) {
      items.push({
        key: 'wa',
        label: 'Send to WhatsApp',
        icon: <FaWhatsapp size={16} />,
        onSelect: () => setHandoff({ kind: 'messages', ids: memberIds }),
      })
      items.push({
        key: 'select',
        label: 'Select messages',
        icon: <CheckSquare size={16} />,
        onSelect: () => {
          setSelectMode(true)
          setSelectedMsgIds(new Set(memberIds))
        },
      })
    }
    items.push({
      key: 'delete',
      label: isAlbum ? `Delete ${members.length} photos` : 'Delete message',
      icon: <Trash2 size={16} />,
      danger: true,
      separatorAbove: true,
      disabledReason: !isOps && !canHardDelete ? 'Only a Manager or Super Admin can delete a customer’s message' : undefined,
      onSelect: () => {
        setConfirmError(null)
        setConfirmAction({ kind: 'messages', ids: memberIds, fromCustomer: !isOps })
      },
    })
    const who = isOps ? m.sender_name || 'Staff' : displayHandle(selectedThread?.profiles)
    setMenu({ x: at.x, y: at.y, title: `${who} · ${formatTime(last.created_at)}`, items })
  }

  const threadNameOf = (t: ThreadListItem) =>
    t.profiles?.full_name || t.profiles?.email || (t.profiles?.chat_handle ? `@${t.profiles.chat_handle.replace(/^@/, '')}` : 'this customer')

  const askDeleteThread = (t: ThreadListItem) => {
    setConfirmError(null)
    setConfirmAction({ kind: 'thread', id: t.id, name: threadNameOf(t) })
  }

  const runConfirmedDelete = async () => {
    if (!confirmAction) return
    setConfirmBusy(true)
    setConfirmError(null)
    try {
      if (confirmAction.kind === 'messages') {
        const results = await Promise.all(
          confirmAction.ids.map(async (id) => {
            const r = await fetch(`/api/admin/chat/messages/${id}`, { method: 'DELETE' })
            return r.ok ? null : ((await r.json().catch(() => ({}))).error as string | undefined) ?? 'Could not delete the message.'
          }),
        )
        const failed = results.find(Boolean)
        const gone = new Set(confirmAction.ids.filter((_, i) => !results[i]))
        if (gone.size) setMessages((prev) => prev.filter((x) => !gone.has(x.id)))
        if (failed) {
          setConfirmError(failed)
          return
        }
        void loadThreads()
      } else {
        const r = await fetch(`/api/admin/chat/threads/${confirmAction.id}`, { method: 'DELETE' })
        if (!r.ok) {
          setConfirmError(((await r.json().catch(() => ({}))).error as string | undefined) ?? 'Could not delete this conversation.')
          return
        }
        setThreads((prev) => prev.filter((t) => t.id !== confirmAction.id))
        if (selectedId === confirmAction.id) {
          setSelectedId(null)
          setMessages([])
          setReplyingTo(null)
          const params = new URLSearchParams(searchParams.toString())
          params.delete(THREAD_QUERY_PARAM)
          router.replace(params.toString() ? `?${params.toString()}` : '?', { scroll: false })
        }
      }
      setConfirmAction(null)
    } catch {
      setConfirmError('Something went wrong. Check your connection and try again.')
    } finally {
      setConfirmBusy(false)
    }
  }
  useEffect(() => {
    setWaInfo(null)
    setSelectMode(false)
    setSelectedMsgIds(new Set())
    setHandoff(null)
    if (!selectedId) return
    let cancelled = false
    fetch(`/api/admin/chat/threads/${selectedId}/whatsapp`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => !cancelled && d && setWaInfo(d))
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [selectedId])

  // Colleagues may have notified this customer since the chat was opened:
  // re-check right before the hand-off dialog shows, and every minute while open.
  const refreshWaInfo = useCallback(() => {
    if (!selectedId) return
    fetch(`/api/admin/chat/threads/${selectedId}/whatsapp`, { cache: 'no-store' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && setWaInfo(d))
      .catch(() => {})
  }, [selectedId])
  useEffect(() => {
    if (handoff) refreshWaInfo()
  }, [handoff, refreshWaInfo])
  useEffect(() => {
    if (!selectedId) return
    const t = window.setInterval(refreshWaInfo, 60_000)
    return () => window.clearInterval(t)
  }, [selectedId, refreshWaInfo])

  // Picks / unpicks messages for the WhatsApp hand-off. A photo album is
  // picked as one (all of its messages together).
  const toggleSelectedMany = useCallback((ids: string[]) => {
    setSelectedMsgIds((prev) => {
      const next = new Set(prev)
      const allOn = ids.every((id) => next.has(id))
      for (const id of ids) {
        if (allOn) next.delete(id)
        else next.add(id)
      }
      return next
    })
  }, [])

  const onHandoffSent = useCallback((sent: HandoffSent) => {
    const ids = new Set(sent.messageIds)
    if (ids.size) {
      setMessages((prev) =>
        prev.map((m) =>
          ids.has(m.id)
            ? { ...m, sent_via_whatsapp: true, whatsapp_sent_at: sent.at, whatsapp_sent_by_name: sent.by }
            : m,
        ),
      )
    }
    setWaInfo((prev) => (prev ? { ...prev, lastReminder: { at: sent.at, by: sent.by } } : prev))
    setSelectMode(false)
    setSelectedMsgIds(new Set())
  }, [])
  useEffect(() => {
    setMessageFilter(null)
  }, [selectedId])

  // Deliberately NOT derived from `messages` directly — once a filter is
  // applied, `messages` only holds that one order's/request's messages,
  // which would collapse the filter chips down to just the option
  // currently selected. These only ever grow (per open thread), fed by
  // every unfiltered load (recent/older), so every order/request the
  // thread has touched stays selectable regardless of which filter is
  // active.
  const [orderIdsInOpenThread, setOrderIdsInOpenThread] = useState<string[]>([])
  const [requestIdsInOpenThread, setRequestIdsInOpenThread] = useState<string[]>([])
  useEffect(() => {
    setOrderIdsInOpenThread([])
    setRequestIdsInOpenThread([])
  }, [selectedId])
  useEffect(() => {
    if (messageFilter) return // this load was itself filtered — not the full picture
    const foundOrders = messages.map((m) => m.order_id).filter((id): id is string => id != null)
    const foundRequests = messages.map((m) => m.request_id).filter((id): id is string => id != null)
    if (foundOrders.length > 0) setOrderIdsInOpenThread((prev) => Array.from(new Set([...prev, ...foundOrders])))
    if (foundRequests.length > 0) setRequestIdsInOpenThread((prev) => Array.from(new Set([...prev, ...foundRequests])))
  }, [messages, messageFilter])

  const onRetagged = useCallback(
    (result: RetagResult) => {
      const updated = result.message
      if (result.displayId) {
        if (updated.order_id) {
          setOrderDisplayById((prev) => new Map(prev).set(updated.order_id!, result.displayId!))
          setOrderIdsInOpenThread((prev) => (prev.includes(updated.order_id!) ? prev : [...prev, updated.order_id!]))
        }
        if (updated.request_id) {
          setRequestDisplayById((prev) => new Map(prev).set(updated.request_id!, result.displayId!))
          setRequestIdsInOpenThread((prev) => (prev.includes(updated.request_id!) ? prev : [...prev, updated.request_id!]))
        }
      }
      setMessages((prev) =>
        prev
          .map((m) => (m.id === updated.id ? { ...m, ...updated } : m))
          // While a filter is on, a message re-tagged away from it leaves the view.
          .filter((m) =>
            !messageFilter
              ? true
              : messageFilter.type === 'order'
                ? m.order_id === messageFilter.id
                : m.request_id === messageFilter.id,
          ),
      )
      setThreads((prev) =>
        prev.map((t) =>
          t.id === result.thread.id
            ? { ...t, last_order_id: result.thread.last_order_id, last_request_id: result.thread.last_request_id }
            : t,
        ),
      )
    },
    [messageFilter],
  )

  const applyMessageFilter = useCallback(
    async (filter: { type: 'order' | 'request'; id: string } | null) => {
      if (!selectedId) return
      setMessageFilter(filter)
      setMessagesLoading(true)
      try {
        if (filter?.type === 'order') {
          const rows = await fetchOrderMessages(supabaseRef.current, selectedId, filter.id)
          setMessages(rows)
          setHasMoreMessages(false) // fetchOrderMessages returns every matching message, not a page
        } else if (filter?.type === 'request') {
          const rows = await fetchRequestMessages(supabaseRef.current, selectedId, filter.id)
          setMessages(rows)
          setHasMoreMessages(false) // same — fetchRequestMessages isn't paginated either
        } else {
          await loadThreadMessages(selectedId)
        }
      } catch (err) {
        console.error('[admin chat] failed to filter messages', err)
      } finally {
        setMessagesLoading(false)
      }
    },
    [selectedId, loadThreadMessages],
  )

  useEffect(() => {
    if (!selectedId) return
    loadThreadMessages(selectedId)
    markThreadRead(supabaseRef.current, selectedId).catch(() => {})
    setThreads((prev) => prev.map((t) => (t.id === selectedId ? { ...t, unread: false } : t)))
  }, [selectedId, loadThreadMessages])



  useEffect(() => {
    if (!selectedId) return
    const unsubscribe = subscribeToThreadMessages(supabaseRef.current, selectedId, (row) => {
      setMessages((prev) => (prev.some((m) => m.id === row.id) ? prev : [...prev, row]))
    })
    return unsubscribe
  }, [selectedId])

  // A message deleted by the customer or another staff member disappears here live.
  useEffect(() => {
    return subscribeToMessageDeletes(supabaseRef.current, (id) => {
      setMessages((prev) => (prev.some((m) => m.id === id) ? prev.filter((m) => m.id !== id) : prev))
    })
  }, [])

  useEffect(() => {
    const supabase = supabaseRef.current
    const topic = `chat_messages:admin-inbox:${Math.random().toString(36).slice(2)}`
    const channel = supabase
      .channel(topic)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages' },
        (payload) => {
          const row = payload.new as ChatMessageRow
          // Keep the rollup live too — mirrors what sendChatMessage just
          // wrote to chat_threads.last_order_id/last_request_id server-
          // side, so the pill/filter don't go stale until someone hits
          // refresh. Only overwrite when THIS message actually carries a
          // tag, same "don't erase on an untagged follow-up" rule
          // sendChatMessage itself follows.
          if (row.order_id) {
            supabase
              .from('orders')
              .select('id, display_id')
              .eq('id', row.order_id)
              .maybeSingle()
              .then(({ data }) => {
                if (!data) return
                setOrderDisplayById((prev) => (prev.has(data.id) ? prev : new Map(prev).set(data.id, data.display_id)))
              })
          }
          setThreads((prev) =>
            prev
              .map((t) =>
                t.id === row.thread_id
                  ? {
                      ...t,
                      lastMessage: row,
                      last_activity: row.created_at,
                      last_order_id: row.order_id ?? t.last_order_id,
                      last_request_id: row.request_id ?? t.last_request_id,
                      unread: row.sender === 'customer' && t.id !== selectedId ? true : t.unread,
                    }
                  : t,
              )
              .sort((a, b) => +new Date(b.last_activity) - +new Date(a.last_activity)),
          )
        },
      )
      .subscribe()

    return () => {
      supabase.removeChannel(channel)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (isLoadingOlderRef.current) {
      el.scrollTop = el.scrollHeight - prevScrollHeightRef.current
      isLoadingOlderRef.current = false
      return
    }
    el.scrollTo({ top: el.scrollHeight })
  }, [messages, selectedId])

  const selectedThread = threads.find((t) => t.id === selectedId) ?? null

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase()
    return threads
      .filter((t) => {
        if (!q) return true
        const name = t.profiles?.full_name ?? t.profiles?.email ?? ''
        const orderDisplayId = t.last_order_id ? orderDisplayById.get(t.last_order_id) ?? '' : ''
        return name.toLowerCase().includes(q) || orderDisplayId.toLowerCase().includes(q)
      })
      .filter((t) => (tab === 'unread' ? t.unread : tab === 'order' ? Boolean(t.last_order_id) : true))
  }, [threads, search, tab, orderDisplayById])

  const totalUnread = useMemo(() => threads.filter((t) => t.unread).length, [threads])

  const handleSelect = (id: string) => {
    setSelectedId(id)
    setReplyingTo(null)
    setPendingFiles([])
    setFileError(null)

    const params = new URLSearchParams(searchParams.toString())
    params.set(THREAD_QUERY_PARAM, id)
    router.replace(`?${params.toString()}`, { scroll: false })
  }

  const handleRefresh = async () => {
    setIsRefreshing(true)
    await loadThreads()
    if (selectedId) await loadThreadMessages(selectedId)
    setIsRefreshing(false)
  }

  const handleFilesPicked = (files: FileList | null) => {
    if (!files || files.length === 0) return
    setFileError(null)
    const picked = Array.from(files)
    const tooBig = picked.find((f) => f.size > 8 * 1024 * 1024)
    if (tooBig) {
      setFileError(`${tooBig.name} is larger than 8MB`)
      return
    }
    setPendingFiles((prev) => [...prev, ...picked])
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const handleSend = async () => {
    const trimmed = draft.trim()
    if (!trimmed && pendingFiles.length === 0) return
    if (!selectedId) return

    setSending(true)
    setFileError(null)
    try {
      const supabase = supabaseRef.current
      const firstText = replyingTo ? buildReplyBody(replyingTo.text, trimmed) : trimmed

      if (pendingFiles.length === 0) {
        const row = await sendChatMessage(supabase, {
          threadId: selectedId,
          sender: 'ops',
          senderName: staffName,
          text: firstText,
        })
        // FIX: same race as the customer-side ChatContext.tsx had —
        // this unconditional append could land AFTER the realtime
        // subscription (below, line ~293) already added this exact row,
        // producing two array entries with the same id and the
        // "two children with the same key" React warning. Guard it the
        // same way the realtime handler already does.
        setMessages((prev) => (prev.some((m) => m.id === row.id) ? prev : [...prev, row]))
      } else {
        // Same rules as the customer side (contexts/ChatContext.tsx):
        // upload everything first, then one message per photo back to back
        // (shown as one album), with the text on the last one as the
        // album's caption.
        const urls = await Promise.all(pendingFiles.map((f) => uploadChatAttachment(supabase, selectedId, f)))
        for (let i = 0; i < urls.length; i++) {
          const row = await sendChatMessage(supabase, {
            threadId: selectedId,
            sender: 'ops',
            senderName: staffName,
            text: i === urls.length - 1 ? firstText : '',
            attachmentUrl: urls[i],
          })
          // Same race, same fix — see the single-message branch above.
          setMessages((prev) => (prev.some((m) => m.id === row.id) ? prev : [...prev, row]))
        }
      }
      // Best-effort — if this thread's last customer message came in
      // via WhatsApp, the reply that was just written above also goes
      // out that way. See relay-outbound/route.ts for the actual
      // decision logic; this call never blocks or fails the send
      // itself. Only the text portion relays — an attachment sent
      // alongside it isn't forwarded as WhatsApp media in this pass.
      triggerWhatsAppRelay(selectedId, firstText)
      setDraft('')
      setReplyingTo(null)
      setPendingFiles([])
      setThreads((prev) =>
        prev
          .map((t) => (t.id === selectedId ? { ...t, last_activity: new Date().toISOString() } : t))
          .sort((a, b) => +new Date(b.last_activity) - +new Date(a.last_activity)),
      )
    } catch (err) {
      console.error('[admin chat] send failed', err)
      const message =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'message' in err
            ? String((err as { message: unknown }).message)
            : 'Failed to send. Please try again.'
      setFileError(message)
    } finally {
      setSending(false)
    }
  }

  const handleDeleteAttachment = async (messageId: string) => {
    try {
      await removeMessageAttachment(supabaseRef.current, messageId)
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, attachment_url: null } : m)))
    } catch (err) {
      console.error('[admin chat] failed to remove attachment', err)
    }
  }

  const dateGroups = useMemo(() => groupByDate(messages), [messages])
  // Where the customer was last notified on WhatsApp (by anyone), so staff don't double-notify.
  const notifiedMark = useMemo(() => findNotifiedMark(messages, waInfo?.lastReminder), [messages, waInfo?.lastReminder])

  return (
    <div className="flex h-full w-full overflow-hidden text-ink">
      {/* ── Left: conversation (now gets the full height) ── */}
      {/* min-w-0: a long unbroken message (e.g. a product link) must never
          widen the pane past the window and push staff replies off-screen. */}
      <div className="relative flex min-h-0 min-w-0 flex-1 flex-col bg-parchment">
        {selectedThread ? (
          <>
            {(orderIdsInOpenThread.length > 0 || requestIdsInOpenThread.length > 0) && (
              <div className="flex flex-none flex-wrap items-center gap-1.5 border-b border-ink/10 bg-card px-4 py-2">
                <span className="font-body text-[11px] font-medium text-ink/40">Filter:</span>
                <button
                  type="button"
                  onClick={() => applyMessageFilter(null)}
                  className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    messageFilter === null ? 'bg-teal-deep/15 text-teal-deep' : 'text-ink/50 hover:bg-ink/5'
                  }`}
                >
                  All messages
                </button>
                {orderIdsInOpenThread.map((orderId) => (
                  <button
                    key={`order-${orderId}`}
                    type="button"
                    onClick={() => applyMessageFilter({ type: 'order', id: orderId })}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      messageFilter?.type === 'order' && messageFilter.id === orderId
                        ? 'bg-teal-deep/15 text-teal-deep'
                        : 'text-ink/50 hover:bg-ink/5'
                    }`}
                  >
                    {orderDisplayById.get(orderId) ?? orderId}
                  </button>
                ))}
                {requestIdsInOpenThread.map((requestId) => (
                  <button
                    key={`request-${requestId}`}
                    type="button"
                    onClick={() => applyMessageFilter({ type: 'request', id: requestId })}
                    className={`rounded-full px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                      messageFilter?.type === 'request' && messageFilter.id === requestId
                        ? 'bg-gold/20 text-gold-deep'
                        : 'text-ink/50 hover:bg-ink/5'
                    }`}
                  >
                    {requestDisplayById.get(requestId) ?? requestId}
                  </button>
                ))}
              </div>
            )}
            <div
              ref={scrollRef}
              onScroll={(e) => {
                if (!hasMoreMessages || loadingMoreMessages) return
                if (e.currentTarget.scrollTop < 40) loadOlderMessages()
              }}
              className="scrollbar-none min-h-0 flex-1 space-y-1 overflow-y-auto px-4 py-4"
              style={{
                backgroundImage: 'radial-gradient(rgba(32,36,43,0.045) 1px, transparent 1px)',
                backgroundSize: '18px 18px',
              }}
            >
              {messagesLoading ? (
                <div className="flex h-full items-center justify-center">
                  <p className="text-sm text-ink/40">Loading messages…</p>
                </div>
              ) : messages.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center gap-2 text-center">
                  <MessageSquare size={28} className="text-ink/15" strokeWidth={1.4} />
                  <p className="text-sm text-ink/50">No messages yet.</p>
                </div>
              ) : (
                <>
                  {hasMoreMessages && (
                    <div className="flex justify-center pb-2">
                      {loadingMoreMessages ? (
                        <span className="text-xs text-ink/35">Loading older messages…</span>
                      ) : (
                        <button
                          type="button"
                          onClick={loadOlderMessages}
                          className="text-xs font-semibold text-teal-deep hover:underline"
                        >
                          Load older messages
                        </button>
                      )}
                    </div>
                  )}
                  {dateGroups.map((group) => (
                    <div key={group.label}>
                      <div className="my-3 flex justify-center">
                        <span className="rounded-lg bg-card px-3 py-1 text-xs text-ink/50 shadow">{group.label}</span>
                      </div>
                      {groupIntoAlbums(group.messages, (x) => ({
                        sender: x.sender,
                        hasMedia: Boolean(x.attachment_url),
                        at: new Date(x.created_at).getTime(),
                        tag: x.order_id ?? x.request_id ?? '',
                        isReply: Boolean(parseReplyBody(x.text ?? '').quoted),
                      })).map((members) => {
                      // One bubble per run: a single message, or a WhatsApp-style
                      // album of photos sent together (lib/chat-albums.ts).
                      // Album actions (WhatsApp, select, re-tag) cover every photo.
                      const m = members[0]
                      const last = members[members.length - 1]
                      const isAlbum = members.length > 1
                      const memberIds = members.map((x) => x.id)
                      const isOps = m.sender === 'ops'
                      const { quoted } = parseReplyBody(m.text ?? '')
                      const text = members
                        .map((x) => parseReplyBody(x.text ?? '').text)
                        .filter(Boolean)
                        .join('\n')
                      const albumSelected = memberIds.every((id) => selectedMsgIds.has(id))
                      const attachmentKind = m.attachment_url ? inferAttachmentKind(m.attachment_url) : null
                      const orderTag = m.order_id ? orderDisplayById.get(m.order_id) : null
                      const requestTag = m.request_id ? requestDisplayById.get(m.request_id) : null
                      return (
                        <Fragment key={m.id}>
                        <div className={`group my-0.5 flex items-center gap-1.5 ${isOps ? 'justify-end' : 'justify-start'}`}>
                          {isOps && selectMode && (
                            <input
                              type="checkbox"
                              checked={albumSelected}
                              onChange={() => toggleSelectedMany(memberIds)}
                              aria-label="Select this message to send to WhatsApp"
                              className="mr-auto size-4 flex-none accent-teal-deep"
                            />
                          )}
                          {isOps && !selectMode && (
                            <>
                              {waInfo?.customer.verifiedPhone && (
                                <button
                                  type="button"
                                  onClick={() => setHandoff({ kind: 'messages', ids: memberIds })}
                                  aria-label="Send this message to WhatsApp"
                                  title="Send to WhatsApp"
                                  className="flex-none rounded-full p-1.5 text-ink/50 opacity-0 transition-opacity hover:bg-ink/5 hover:text-[#0F7A3D] focus-visible:opacity-100 group-hover:opacity-100"
                                >
                                  <FaWhatsapp size={14} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => openRetag(members)}
                                aria-label="Tag this message to an order or request"
                                title="Tag to an order or request"
                                className="flex-none rounded-full p-1.5 text-ink/50 opacity-0 transition-opacity hover:bg-ink/5 focus-visible:opacity-100 group-hover:opacity-100"
                              >
                                <Tag size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => setReplyingTo({ id: last.id, sender: m.sender, text: text || (isAlbum ? '📷 Photos' : '') })}
                                aria-label="Reply"
                                className="flex-none rounded-full p-1.5 text-ink/50 opacity-0 transition-opacity hover:bg-ink/5 group-hover:opacity-100"
                              >
                                <Reply size={14} />
                              </button>
                            </>
                          )}

                          <div className={`flex min-w-0 max-w-[65%] flex-col ${isOps ? 'items-end' : 'items-start'}`}>
                          <span className="mb-0.5 flex items-center gap-1 px-1 text-[11px] font-medium text-ink/45">
                            {isOps ? (m.sender_name || 'Staff') : displayHandle(selectedThread.profiles)}
                            {orderTag && (
                              <span
                                title={
                                  m.tag_edited
                                    ? `Re-tagged to this order${m.tag_edited_by_name ? ` by ${m.tag_edited_by_name}` : ''}`
                                    : 'This message was tagged to this order'
                                }
                                className="rounded-full bg-teal/12 px-1.5 py-[1px] text-[9.5px] font-semibold text-teal-deep"
                              >
                                {orderTag}
                                {m.tag_edited && <span aria-label="re-tagged by staff"> ✎</span>}
                              </span>
                            )}
                            {requestTag && (
                              <span
                                title={
                                  m.tag_edited
                                    ? `Re-tagged to this request${m.tag_edited_by_name ? ` by ${m.tag_edited_by_name}` : ''}`
                                    : 'This message was tagged to this request'
                                }
                                className="rounded-full bg-gold/15 px-1.5 py-[1px] text-[9.5px] font-semibold text-gold-deep"
                              >
                                {requestTag}
                                {m.tag_edited && <span aria-label="re-tagged by staff"> ✎</span>}
                              </span>
                            )}
                          </span>
                          <div
                            tabIndex={0}
                            aria-haspopup="menu"
                            title="Click for message actions"
                            onClick={(e) => {
                              if (selectMode) {
                                if (isOps) toggleSelectedMany(memberIds)
                                return
                              }
                              // Links, buttons and photos keep their own click; so does selecting text to copy.
                              if ((e.target as HTMLElement).closest('a, button, video, audio, input, img')) return
                              if (window.getSelection()?.toString()) return
                              openMessageMenu({ x: e.clientX, y: e.clientY }, members, text)
                            }}
                            onContextMenu={(e) => {
                              if (selectMode) return
                              e.preventDefault()
                              openMessageMenu({ x: e.clientX, y: e.clientY }, members, text)
                            }}
                            onKeyDown={(e) => {
                              if (selectMode || (e.key !== 'Enter' && e.key !== 'ContextMenu')) return
                              e.preventDefault()
                              const r = e.currentTarget.getBoundingClientRect()
                              openMessageMenu({ x: r.left + r.width / 2, y: r.bottom }, members, text)
                            }}
                            className={`w-full cursor-pointer rounded-lg px-2.5 py-[6px] text-[14.2px] shadow outline-none focus-visible:ring-2 focus-visible:ring-teal/50 ${
                              isOps ? 'bg-teal-deep text-white' : 'bg-card text-ink'
                            } ${
                              isOps && selectMode && albumSelected ? 'ring-2 ring-gold ring-offset-1' : ''
                            }`}
                          >
                            {quoted && (
                              <div className="mb-1 rounded border-l-[3px] border-teal-deep bg-ink/5 px-2 py-1 text-[12.5px] text-ink/60 [overflow-wrap:anywhere]">
                                {quoted}
                              </div>
                            )}

                            {isAlbum ? (
                              <AttachmentAlbum
                                className="mb-1"
                                items={members.flatMap((x) =>
                                  x.attachment_url ? [{ url: x.attachment_url, kind: inferAttachmentKind(x.attachment_url) }] : [],
                                )}
                                onDelete={(i) => handleDeleteAttachment(members.filter((x) => x.attachment_url)[i].id)}
                              />
                            ) : attachmentKind && m.attachment_url && (
                              <div className="group/attachment relative mb-1">
                                <AttachmentMedia
                                  url={m.attachment_url}
                                  kind={attachmentKind}
                                  className="max-h-64 w-full rounded-md object-cover"
                                />
                                <button
                                  type="button"
                                  onClick={() => handleDeleteAttachment(m.id)}
                                  aria-label="Delete attachment"
                                  title="Delete attachment"
                                  className="absolute right-1 top-1 grid h-6 w-6 place-items-center rounded-full bg-black/60 text-white opacity-0 transition-opacity hover:bg-black/80 group-hover/attachment:opacity-100"
                                >
                                  <X size={13} />
                                </button>
                              </div>
                            )}

                            <div className="flex items-end gap-1.5">
                              {/* overflow-wrap:anywhere (not just break-words) so links
                                  and other long strings wrap inside the bubble. */}
                              {text && <p className="min-w-0 whitespace-pre-wrap [overflow-wrap:anywhere]">{text}</p>}
                              <span className={`ml-auto flex flex-none items-center gap-0.5 pb-[1px] text-[11px] ${isOps ? 'text-white/75' : 'text-ink/50'}`}>
                                {formatTime(last.created_at)}
                                {isOps && members.some((x) => x.sent_via_whatsapp) && (
                                  <span
                                    title={`Opened in WhatsApp${m.whatsapp_sent_by_name ? ` by ${m.whatsapp_sent_by_name}` : ''}${
                                      m.whatsapp_sent_at ? ` · ${new Date(m.whatsapp_sent_at).toLocaleString()}` : ''
                                    }`}
                                    aria-label="Sent to WhatsApp"
                                  >
                                    <FaWhatsapp size={11} className="text-white/80" />
                                  </span>
                                )}
                                {isOps && <CheckCheck size={14} className="text-gold" />}
                              </span>
                            </div>
                          </div>
                          </div>

                          {!isOps && (
                            <>
                              {!m.request_id && !m.order_id && /https?:\/\/\S+/i.test(text || '') && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    setCreateFrom({
                                      messageId: m.id,
                                      link: (text || '').match(/https?:\/\/[^\s<>"')]+/i)?.[0] ?? '',
                                    })
                                  }
                                  aria-label="Create a request for this customer from this link"
                                  title="Preview this link and create a request"
                                  className="flex-none rounded-full p-1.5 text-teal-deep opacity-70 transition-opacity hover:bg-teal/10 focus-visible:opacity-100 group-hover:opacity-100"
                                >
                                  <FilePlus2 size={14} />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setReplyingTo({ id: last.id, sender: m.sender, text: text || (isAlbum ? '📷 Photos' : '') })}
                                aria-label="Reply"
                                className="flex-none rounded-full p-1.5 text-ink/50 opacity-0 transition-opacity hover:bg-ink/5 group-hover:opacity-100"
                              >
                                <Reply size={14} />
                              </button>
                              <button
                                type="button"
                                onClick={() => openRetag(members)}
                                aria-label="Tag this message to an order or request"
                                title="Tag to an order or request"
                                className={`flex-none rounded-full p-1.5 transition-opacity hover:bg-ink/5 focus-visible:opacity-100 group-hover:opacity-100 ${
                                  // Untagged customer messages keep a faint tag icon so
                                  // staff can spot what still needs sorting.
                                  !m.order_id && !m.request_id ? 'text-ink/30 opacity-60' : 'text-ink/50 opacity-0'
                                }`}
                              >
                                <Tag size={14} />
                              </button>
                            </>
                          )}
                        </div>
                        {notifiedMark?.anchorId === last.id && <NotifiedBreakpoint mark={notifiedMark} />}
                        </Fragment>
                      )
                    })}
                  </div>
                ))}
                </>
              )}
            </div>

            {selectMode && (
              <div className="flex flex-none items-center gap-3 border-t border-ink/10 bg-card px-4 py-2.5">
                <span className="text-sm font-semibold text-ink">
                  {selectedMsgIds.size} selected
                  <span className="ml-1.5 text-xs font-normal text-ink/50">— tap your messages to pick them</span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setSelectMode(false)
                    setSelectedMsgIds(new Set())
                  }}
                  className="ml-auto text-xs font-semibold text-ink/55 hover:text-ink"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={selectedMsgIds.size === 0}
                  onClick={() => setHandoff({ kind: 'messages', ids: [...selectedMsgIds] })}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F7A3D] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#0B5E2F] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <FaWhatsapp size={13} /> Send to WhatsApp
                </button>
              </div>
            )}

            {pendingFiles.length > 0 && (
              <div className="flex flex-none gap-2 overflow-x-auto bg-parchment px-3 pt-3">
                {pendingFiles.map((f, i) => (
                  <div key={`${f.name}-${i}`} className="relative flex-none">
                    <div className="grid h-16 w-16 place-items-center rounded-lg border border-ink/10 bg-parchment text-[10px] text-ink/50">
                      {f.type.startsWith('video/') ? 'Video' : 'Image'}
                    </div>
                    <button
                      type="button"
                      onClick={() => setPendingFiles((prev) => prev.filter((_, idx) => idx !== i))}
                      aria-label="Remove attachment"
                      className="absolute -right-1.5 -top-1.5 grid h-5 w-5 place-items-center rounded-full bg-ink text-white"
                    >
                      <X size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
            {fileError && <p className="flex-none bg-parchment px-3 pt-2 text-xs text-red-600">{fileError}</p>}

            {replyingTo && (
              <div className="flex flex-none items-center gap-2 bg-parchment px-3 pt-3">
                <div className="flex-1 rounded-lg border-l-[3px] border-teal-deep bg-ink/5 px-3 py-1.5">
                  <p className="text-[12.5px] font-medium text-teal-deep">
                    Replying to {replyingTo.sender === 'ops' ? 'yourself' : 'customer'}
                  </p>
                  <p className="truncate text-xs text-ink/55">{replyingTo.text}</p>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  aria-label="Cancel reply"
                  className="flex-none rounded-full p-1.5 text-ink/50 hover:bg-ink/5"
                >
                  <X size={16} />
                </button>
              </div>
            )}

            <div className="flex flex-none items-center gap-3 bg-parchment px-4 py-2.5">
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                className="hidden"
                onChange={(e) => handleFilesPicked(e.target.files)}
              />
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                aria-label="Attach image or video"
                className="grid h-9 w-9 flex-none place-items-center rounded-full text-ink/50 transition-colors hover:bg-ink/5 hover:text-ink"
              >
                <Paperclip size={20} className="rotate-[-45deg]" />
              </button>
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && handleSend()}
                placeholder="Type a message"
                className="flex-1 rounded-full border border-ink/10 bg-parchment px-4 py-2 text-sm text-ink placeholder:text-ink/40 focus:border-teal/50 focus:outline-none focus:ring-2 focus:ring-teal/15"
              />
              <button
                type="button"
                onClick={handleSend}
                disabled={sending || (!draft.trim() && pendingFiles.length === 0)}
                aria-label="Send message"
                className="grid h-9 w-9 flex-none place-items-center rounded-full bg-teal-deep text-white transition-colors hover:bg-teal disabled:bg-ink/10 disabled:text-ink/30"
              >
                <Send size={18} />
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center text-ink/50">
            {threadsLoading ? 'Loading…' : 'Select a conversation'}
          </div>
        )}
      </div>

      {/* ── Right: sidebar — customer/verified/select/remind block on
          top, then the scrollable thread list below it ── */}
      {!listCollapsed ? (
        <div className="flex w-80 flex-none flex-col border-l border-ink/10 bg-card">
          {/* Selected conversation's WhatsApp status + actions, pinned
              to the very top of this sidebar. */}
          {selectedThread && (
            <div className="flex-none border-b border-ink/10 bg-parchment/60 px-3.5 py-3">
              <p className="truncate text-sm font-semibold text-ink">
                {selectedThread.profiles?.full_name || displayHandle(selectedThread.profiles)}
                <span className="ml-1.5 text-xs font-medium text-ink/45">{displayHandle(selectedThread.profiles)}</span>
              </p>
              <p className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[11px] text-ink/50">
                {waInfo === null ? (
                  'Checking WhatsApp…'
                ) : waInfo.customer.verifiedPhone ? (
                  <span className="inline-flex items-center gap-1 text-teal-deep">
                    <FaWhatsapp size={11} /> {formatPhone(waInfo.customer.verifiedPhone)} verified
                  </span>
                ) : (
                  <span>
                    {waInfo.customer.givenPhone
                      ? `${formatPhone(waInfo.customer.givenPhone)} given, not verified`
                      : 'WhatsApp not verified — can’t send to WhatsApp'}
                  </span>
                )}
                {waInfo?.customer.givenPhone && !waInfo.customer.verifiedPhone && (
                  <button
                    type="button"
                    onClick={async () => {
                      const phone = waInfo.customer.givenPhone
                      if (!phone || !selectedThread) return
                      const res = await fetch('/api/admin/customers/phone', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ userId: selectedThread.user_id, phone, verified: true }),
                      })
                      if (res.ok) {
                        const r = await fetch(`/api/admin/chat/threads/${selectedThread.id}/whatsapp`, { cache: 'no-store' })
                        if (r.ok) setWaInfo(await r.json())
                      } else {
                        const d = await res.json().catch(() => ({}))
                        window.alert(d.error ?? 'Could not verify the number.')
                      }
                    }}
                    className="font-semibold text-teal-deep underline-offset-2 hover:underline"
                  >
                    Verify it
                  </button>
                )}
                <button type="button" onClick={() => setAttachNumberOpen(true)} className="font-semibold text-teal-deep underline-offset-2 hover:underline">
                  {waInfo?.customer.verifiedPhone ? 'Change number' : 'Add number'}
                </button>
                {canHardDelete && (
                  <button
                    type="button"
                    onClick={() => askDeleteThread(selectedThread)}
                    className="ml-auto inline-flex items-center gap-1 font-semibold text-red-600 underline-offset-2 hover:underline"
                  >
                    <Trash2 size={11} /> 
                  </button>
                )}
              </p>
              {waInfo?.lastReminder && (
                <p className="mt-0.5 text-[11px] text-ink/50">
                  Last WhatsApp{' '}
                  {new Date(waInfo.lastReminder.at).toLocaleString([], {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                  {waInfo.lastReminder.by ? ` by ${waInfo.lastReminder.by}` : ''}
                </p>
              )}
              {waInfo?.customer.verifiedPhone && (
                <div className="mt-2.5 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setSelectMode((v) => !v)
                      setSelectedMsgIds(new Set())
                    }}
                    title="Pick your messages to send to WhatsApp"
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors ${
                      selectMode ? 'border-teal-deep bg-teal-deep/10 text-teal-deep' : 'border-ink/15 text-ink/70 hover:border-ink/30'
                    }`}
                  >
                    <CheckSquare size={13} /> {selectMode ? 'Selecting' : 'Select'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setHandoff({ kind: 'reminder' })}
                    title="Remind them on WhatsApp"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F7A3D] px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#0B5E2F]"
                  >
                    <BellRing size={13} /> Remind on WhatsApp
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Chats header: title, search, tabs, refresh/collapse. */}
          <div className="flex-none border-b border-ink/10 px-3.5 py-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <p className="text-base font-medium text-ink">Chats</p>
                {totalUnread > 0 && (
                  <span className="grid h-5 min-w-[20px] place-items-center rounded-full bg-teal-deep px-1.5 text-[11px] font-bold text-card">
                    {totalUnread > 9 ? '9+' : totalUnread}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleRefresh}
                  disabled={isRefreshing}
                  aria-label="Refresh conversations"
                  title="Refresh conversations"
                  className="rounded-full p-1.5 text-ink/45 transition-colors hover:bg-ink/5 hover:text-ink disabled:opacity-50"
                >
                  <RefreshCw size={15} className={isRefreshing ? 'animate-spin' : ''} />
                </button>
                <button
                  type="button"
                  onClick={() => setListCollapsed(true)}
                  aria-label="Hide conversation list"
                  title="Hide conversation list"
                  className="rounded-full p-1.5 text-ink/45 transition-colors hover:bg-ink/5 hover:text-ink"
                >
                  <ChevronDown size={15} className="-rotate-90" />
                </button>
              </div>
            </div>

            <div className="mt-2 flex items-center gap-2 rounded-lg bg-parchment/70 px-3 py-1.5">
              <Search size={14} className="text-ink/45" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search chats or order ID"
                className="w-full bg-transparent text-sm text-ink placeholder:text-ink/50 focus:outline-none"
              />
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setTab('all')}
                className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  tab === 'all' ? 'bg-teal-deep/15 text-teal-deep' : 'text-ink/45 hover:bg-ink/5'
                }`}
              >
                All
              </button>
              <button
                type="button"
                onClick={() => setTab('unread')}
                className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  tab === 'unread' ? 'bg-teal-deep/15 text-teal-deep' : 'text-ink/45 hover:bg-ink/5'
                }`}
              >
                Unread {totalUnread > 0 ? totalUnread : ''}
              </button>
              <button
                type="button"
                onClick={() => setTab('order')}
                title="Threads whose most recent tagged message was about an order"
                className={`rounded-full px-2.5 py-1 text-[12px] font-medium transition-colors ${
                  tab === 'order' ? 'bg-teal-deep/15 text-teal-deep' : 'text-ink/45 hover:bg-ink/5'
                }`}
              >
                Has order
              </button>
            </div>
          </div>

          {/* Scrollable thread list. */}
          <div className="scrollbar-none min-h-0 flex-1 space-y-1.5 overflow-y-auto px-2.5 py-2.5">
            {threadsLoading ? (
              <p className="px-1.5 py-2 text-sm text-ink/40">Loading conversations…</p>
            ) : rows.length === 0 ? (
              <p className="px-1.5 py-2 text-sm text-ink/40">No conversations yet.</p>
            ) : (
              rows.map((t, i) => {
                const isSelected = t.id === selectedId
                // Mirrors displayHandle's own fallback order (chat_handle
                // before giving up) rather than jumping straight to the
                // generic 'Customer' the moment full_name/email are both
                // empty — that gap is exactly why two customers with no
                // name on file but a real chat_handle were both showing
                // as identical, indistinguishable "Customer" cards.
                const name =
                  t.profiles?.full_name ||
                  t.profiles?.email ||
                  (t.profiles?.chat_handle ? `@${t.profiles.chat_handle.replace(/^@/, '')}` : 'Customer')
                const preview = t.lastMessage
                  ? parseReplyBody(t.lastMessage.text ?? '').text || (t.lastMessage.attachment_url ? '📷 Attachment' : '')
                  : ''
                const orderDisplayId = t.last_order_id ? orderDisplayById.get(t.last_order_id) : null
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => handleSelect(t.id)}
                    onContextMenu={(e) => {
                      e.preventDefault()
                      const items: MenuItem[] = [
                        { key: 'open', label: 'Open chat', icon: <MessageSquare size={16} />, onSelect: () => handleSelect(t.id) },
                      ]
                      if (canHardDelete) {
                        items.push({ key: 'del', label: 'Delete chat', icon: <Trash2 size={16} />, danger: true, separatorAbove: true, onSelect: () => askDeleteThread(t) })
                      }
                      setMenu({ x: e.clientX, y: e.clientY, title: threadNameOf(t), items })
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2.5 text-left transition-colors ${
                      isSelected ? 'border-teal-deep bg-teal/10' : 'border-ink/10 bg-parchment/50 hover:bg-parchment/70'
                    }`}
                  >
                    <Avatar
                      name={name}
                      avatarUrl={t.profiles?.avatar_url}
                      colorClass={AVATAR_COLORS[i % AVATAR_COLORS.length]}
                      sizeClass="h-9 w-9"
                      textClass="text-xs"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-1.5">
                        <p className="truncate text-[13px] font-medium text-ink">{name}</p>
                        {t.lastMessage && (
                          <span className={`flex-none text-[10px] ${t.unread ? 'text-teal-deep' : 'text-ink/40'}`}>
                            {formatTime(t.lastMessage.created_at)}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5">
                        {/* Skipped when `name` already IS the handle (see
                            its own fallback above) — otherwise this would
                            render the identical @handle twice in a row. */}
                        {displayHandle(t.profiles) !== name && (
                          <span className="flex-none rounded-full bg-ink/5 px-1.5 py-[1px] text-[10px] font-medium text-ink/45">
                            {displayHandle(t.profiles)}
                          </span>
                        )}
                        {orderDisplayId && (
                          <span
                            title="Most recent tagged message in this thread was about this order"
                            className="flex-none rounded-full bg-teal/12 px-1.5 py-[1px] text-[10px] font-semibold text-teal-deep"
                          >
                            {orderDisplayId}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-1.5">
                        <p className="truncate text-[11.5px] text-ink/50">
                          {t.lastMessage?.sender === 'ops' ? 'You: ' : ''}
                          {preview}
                        </p>
                        {t.unread && <span className="h-2 w-2 flex-none rounded-full bg-teal-deep" />}
                      </div>
                    </div>
                  </button>
                )
              })
            )}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setListCollapsed(false)}
          aria-label="Show conversation list"
          title="Show conversation list"
          className="flex w-8 flex-none flex-col items-center justify-center gap-1 border-l border-ink/10 bg-card text-ink/40 hover:text-ink/70"
        >
          <ChevronDown size={15} className="rotate-90" />
          {totalUnread > 0 && (
            <span className="grid h-4 min-w-[16px] place-items-center rounded-full bg-teal-deep px-1 text-[9px] font-bold text-card">
              {totalUnread > 9 ? '9+' : totalUnread}
            </span>
          )}
        </button>
      )}

      {menu && <ContextMenu x={menu.x} y={menu.y} title={menu.title} items={menu.items} onClose={closeMenu} />}
      {confirmAction && (
        <ConfirmDialog
          title={confirmAction.kind === 'thread' ? `Delete the whole chat with ${confirmAction.name}?` : confirmAction.ids.length > 1 ? `Delete ${confirmAction.ids.length} photos?` : 'Delete this message?'}
          body={
            confirmAction.kind === 'thread' ? (
              <>This permanently removes the conversation and every message in it. The customer will see an empty chat. A copy of each message is kept in the audit log for 60 days.</>
            ) : (
              <>
                It is removed for everyone{confirmAction.fromCustomer ? ', including from the customer’s own chat history' : ', and the customer will no longer see it'}. A copy is kept in the audit log for 60 days.
              </>
            )
          }
          confirmLabel={confirmAction.kind === 'thread' ? 'Delete chat' : 'Delete'}
          requireText={confirmAction.kind === 'thread' ? 'delete' : undefined}
          busy={confirmBusy}
          error={confirmError}
          onConfirm={runConfirmedDelete}
          onCancel={() => setConfirmAction(null)}
        />
      )}

      {handoff && selectedThread && waInfo?.customer.verifiedPhone && (() => {
        // Staff messages after the customer's last message = what's waiting for them.
        const lastCustomerIdx = messages.map((m) => m.sender).lastIndexOf('customer')
        const waiting = messages.slice(lastCustomerIdx + 1).filter((m) => m.sender !== 'customer')
        const chosen =
          handoff.kind === 'messages'
            ? messages
                .filter((m) => handoff.ids.includes(m.id))
                .sort((a, b) => a.created_at.localeCompare(b.created_at))
            : waiting
        const tagsOf = (list: ChatMessageRow[]) =>
          list.map((m) => ({
            orderDisplayId: m.order_id ? orderDisplayById.get(m.order_id) ?? null : null,
            requestDisplayId: m.request_id ? requestDisplayById.get(m.request_id) ?? null : null,
          }))
        let { context, link }: { context: Context; link: LinkTarget } = defaultTargets(tagsOf(chosen))
        // Reminder with nothing tagged: fall back to the conversation's latest order.
        if (handoff.kind === 'reminder' && !context && selectedThread.last_order_id) {
          const d = orderDisplayById.get(selectedThread.last_order_id)
          if (d) {
            context = { kind: 'order', displayId: d }
            link = { kind: 'order', displayId: d }
          }
        }
        const orderOptions = Array.from(
          new Set(orderIdsInOpenThread.map((id) => orderDisplayById.get(id)).filter((d): d is string => Boolean(d))),
        )
        const common = {
          threadId: selectedThread.id,
          customer: { ...waInfo.customer, verifiedPhone: waInfo.customer.verifiedPhone },
          orderOptions,
          defaultContext: context,
          defaultLink: link,
          lastReminder: waInfo.lastReminder,
          onClose: () => setHandoff(null),
          onSent: onHandoffSent,
          newSinceReminder: findNotifiedMark(messages, waInfo.lastReminder)?.newStaffMessages,
        }
        return handoff.kind === 'messages' ? (
          <WhatsAppHandoffDialog
            {...common}
            kind="messages"
            messages={chosen.map((m) => ({ id: m.id, text: m.text, attachmentUrl: m.attachment_url }))}
          />
        ) : (
          <WhatsAppHandoffDialog {...common} kind="reminder" waitingCount={waiting.length} />
        )
      })()}

      {attachNumberOpen && selectedThread && (
        <AttachNumberDialog
          customer={{
            id: selectedThread.user_id,
            name: selectedThread.profiles?.full_name ?? '',
            email: selectedThread.profiles?.email ?? '',
            phone: null,
            handle: selectedThread.profiles?.chat_handle ? displayHandle(selectedThread.profiles) : null,
          }}
          onClose={() => setAttachNumberOpen(false)}
          onDone={() => {
            fetch(`/api/admin/chat/threads/${selectedThread.id}/whatsapp`, { cache: 'no-store' })
              .then((r) => (r.ok ? r.json() : null))
              .then((d) => d && setWaInfo(d))
              .catch(() => {})
          }}
        />
      )}

      {createFrom && selectedThread && (
        <CreateRequestDialog
          customer={{
            id: selectedThread.user_id,
            name: selectedThread.profiles?.full_name ?? '',
            email: selectedThread.profiles?.email ?? '',
            phone: null,
            handle: selectedThread.profiles?.chat_handle ? displayHandle(selectedThread.profiles) : null,
          }}
          link={createFrom.link}
          messageId={createFrom.messageId}
          autoPreview
          onClose={() => setCreateFrom(null)}
        />
      )}

      {retagTarget && (
        <RetagMessageDialog
          message={retagTarget}
          alsoMessageIds={retagAlsoIds}
          senderLabel={
            retagTarget.sender === 'ops'
              ? retagTarget.sender_name || 'Staff'
              : selectedThread
                ? displayHandle(selectedThread.profiles)
                : 'Customer'
          }
          onClose={() => setRetagTarget(null)}
          onSaved={onRetagged}
        />
      )}
    </div>
  )
}

export default function AdminChatPage() {
  return (
    <Suspense
      fallback={
        <div className="flex h-full w-full items-center justify-center text-ink/50">Loading…</div>
      }
    >
      <AdminChatPageInner />
    </Suspense>
  )
}