import { useMemo, useState, type FormEvent } from 'react'
import clsx from 'clsx'
import * as styles from './ProjectBoard.module.css'

export type ColumnId = 'todo' | 'doing' | 'done'

export interface BoardCard {
  id: string
  title: string
  column: ColumnId
  assignee: string
}

const COLUMNS: Array<{ id: ColumnId, title: string }> = [
  { id: 'todo', title: 'To do' },
  { id: 'doing', title: 'In progress' },
  { id: 'done', title: 'Done' },
]

const ORDER: ColumnId[] = COLUMNS.map((column) => column.id)

export const startingCards: BoardCard[] = [
  { id: 't1', title: 'Draft spring catalog copy', column: 'todo', assignee: 'Hannah Schultz' },
  { id: 't2', title: 'Photograph trail running line', column: 'todo', assignee: 'Mateo Rossi' },
  { id: 't3', title: 'Audit checkout accessibility', column: 'todo', assignee: 'Priya Raman' },
  { id: 't4', title: 'Migrate product images to CDN', column: 'doing', assignee: 'Kenji Watanabe' },
  { id: 't5', title: 'Negotiate tent supplier terms', column: 'doing', assignee: 'Liam Okafor' },
  { id: 't6', title: 'Launch referral program', column: 'done', assignee: 'Ava Thompson' },
]

const initials = (name: string) => name.split(' ').map((part) => part[0]).join('')

interface ProjectBoardProps {
  wipLimit?: number
}

export function ProjectBoard ({ wipLimit = 3 }: ProjectBoardProps) {
  const [cards, setCards] = useState<BoardCard[]>(startingCards)
  const [title, setTitle] = useState('')
  const [nextId, setNextId] = useState(7)

  const byColumn = useMemo(() => {
    const groups: Record<ColumnId, BoardCard[]> = { todo: [], doing: [], done: [] }

    for (const card of cards) groups[card.column].push(card)

    return groups
  }, [cards])

  const atLimit = byColumn.doing.length >= wipLimit

  const move = (id: string, step: 1 | -1) => {
    setCards((current) => current.map((card) => {
      if (card.id !== id) return card

      const target = ORDER[ORDER.indexOf(card.column) + step]

      return target ? { ...card, column: target } : card
    }))
  }

  const canMove = (card: BoardCard, step: 1 | -1) => {
    const target = ORDER[ORDER.indexOf(card.column) + step]

    if (!target) return false

    return !(target === 'doing' && atLimit)
  }

  const addCard = (event: FormEvent) => {
    event.preventDefault()

    if (!title.trim()) return

    setCards((current) => [...current, { id: `t${nextId}`, title: title.trim(), column: 'todo', assignee: 'Morgan Reyes' }])
    setNextId((id) => id + 1)
    setTitle('')
  }

  return (
    <section className={styles.board} aria-labelledby="board-title">
      <header className={styles.header}>
        <h2 id="board-title" className={styles.title}>Spring launch</h2>
        <form className={styles.add} onSubmit={addCard}>
          <input
            className={styles.input}
            placeholder="New task title"
            aria-label="New task title"
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            data-test="board-new-title"
          />
          <button type="submit" className={styles.button} disabled={!title.trim()} data-test="board-add">Add</button>
        </form>
      </header>

      {atLimit && <p className={styles.warning} role="status" data-test="board-wip">In progress is at its limit ({wipLimit})</p>}

      <div className={styles.columns}>
        {COLUMNS.map((column) => (
          <div key={column.id} className={styles.column} data-test="board-column" data-id={column.id}>
            <h3 className={styles.columnTitle}>
              {column.title}
              <span className={clsx(styles.count, column.id === 'doing' && atLimit && styles.full)} data-test="board-count">{byColumn[column.id].length}</span>
            </h3>
            <ul className={styles.cards}>
              {byColumn[column.id].map((card) => (
                <li key={card.id} className={styles.card} data-test="board-card" data-id={card.id}>
                  <span className={styles.cardTitle}>{card.title}</span>
                  <span className={styles.avatar} title={card.assignee}>{initials(card.assignee)}</span>
                  <span className={styles.cardActions}>
                    {column.id !== 'todo' && (
                      <button type="button" onClick={() => move(card.id, -1)} disabled={!canMove(card, -1)} aria-label={`Move ${card.title} back`} data-test="board-card-back">←</button>
                    )}
                    {column.id !== 'done' && (
                      <button type="button" onClick={() => move(card.id, 1)} disabled={!canMove(card, 1)} aria-label={`Move ${card.title} forward`} data-test="board-card-forward">→</button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  )
}
