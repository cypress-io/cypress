import { useState } from 'react'
import clsx from 'clsx'
import { format } from 'date-fns'
import { REFERENCE_NOW, formatRelative } from '../../../utils/format'
import * as styles from './TicketThread.module.css'

export type TicketStatus = 'open' | 'pending' | 'resolved'

export interface TicketMessage {
  id: string
  author: string
  role: 'customer' | 'agent'
  body: string
  at: string
  internal: boolean
}

const MAX_LENGTH = 280

const STATUSES: Array<{ value: TicketStatus, label: string }> = [
  { value: 'open', label: 'Open' },
  { value: 'pending', label: 'Pending' },
  { value: 'resolved', label: 'Resolved' },
]

export const startingMessages: TicketMessage[] = [
  {
    id: 'm1',
    author: 'Grace Adeyemi',
    role: 'customer',
    body: 'The front pole on my Ridgeline 2P tent snapped while I was pitching it on the first night. Can I get a replacement?',
    at: '2026-10-31T16:05:00',
    internal: false,
  },
  {
    id: 'm2',
    author: 'Morgan Reyes',
    role: 'agent',
    body: 'Sorry to hear that, Grace. Could you send a photo of the break and your order number?',
    at: '2026-10-31T17:20:00',
    internal: false,
  },
  {
    id: 'm3',
    author: 'Grace Adeyemi',
    role: 'customer',
    body: 'Here you go: order FH-1041. Photo attached.',
    at: '2026-11-01T08:45:00',
    internal: false,
  },
]

interface TicketThreadProps {
  agent?: string
}

export function TicketThread ({ agent = 'Morgan Reyes' }: TicketThreadProps) {
  const [messages, setMessages] = useState<TicketMessage[]>(startingMessages)
  const [status, setStatus] = useState<TicketStatus>('open')
  const [reply, setReply] = useState('')
  const [internal, setInternal] = useState(false)
  const [nextId, setNextId] = useState(4)

  const resolved = status === 'resolved'
  const tooLong = reply.length > MAX_LENGTH
  const canSend = !resolved && reply.trim().length > 0 && !tooLong

  const send = () => {
    if (!canSend) return

    setMessages((current) => [...current, {
      id: `m${nextId}`,
      author: agent,
      role: 'agent',
      body: reply.trim(),
      at: format(REFERENCE_NOW, "yyyy-MM-dd'T'HH:mm:ss"),
      internal,
    }])
    setNextId((id) => id + 1)
    setReply('')
    setInternal(false)
  }

  return (
    <section className={styles.ticket} aria-labelledby="ticket-title">
      <header className={styles.header}>
        <div>
          <h2 id="ticket-title" className={styles.title}>#4821 Tent pole snapped on first trip</h2>
          <p className={styles.meta}>Requested by Grace Adeyemi · <span className={styles.priority} data-test="ticket-priority">High</span></p>
        </div>
        <select aria-label="Ticket status" value={status} onChange={(event) => setStatus(event.target.value as TicketStatus)} data-test="ticket-status">
          {STATUSES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </header>

      <ol className={styles.thread}>
        {messages.map((message) => (
          <li
            key={message.id}
            className={clsx(styles.message, styles[message.role], message.internal && styles.internal)}
            data-test="ticket-message"
            data-id={message.id}
          >
            <header className={styles.messageHeader}>
              <strong data-test="ticket-message-author">{message.author}</strong>
              {message.internal && <span className={styles.note} data-test="ticket-message-internal">Internal note</span>}
              <time dateTime={message.at} data-test="ticket-message-time">{formatRelative(message.at)}</time>
            </header>
            <p className={styles.body} data-test="ticket-message-body">{message.body}</p>
          </li>
        ))}
      </ol>

      {resolved
        ? <p className={styles.locked} data-test="ticket-locked">This ticket is resolved. Reopen it to reply.</p>
        : null}

      <div className={styles.composer}>
        <textarea
          className={clsx(styles.reply, tooLong && styles.tooLong)}
          rows={3}
          placeholder="Write a reply…"
          aria-label="Reply"
          value={reply}
          disabled={resolved}
          onChange={(event) => setReply(event.target.value)}
          data-test="ticket-reply"
        />
        <div className={styles.composerFooter}>
          <label className={styles.internalToggle}>
            <input type="checkbox" checked={internal} disabled={resolved} onChange={(event) => setInternal(event.target.checked)} data-test="ticket-internal" />
            Internal note
          </label>
          <span className={clsx(styles.counter, tooLong && styles.tooLong)} data-test="ticket-counter">{reply.length} / {MAX_LENGTH}</span>
          <button type="button" className={styles.send} disabled={!canSend} onClick={send} data-test="ticket-send">Send</button>
        </div>
      </div>
    </section>
  )
}
