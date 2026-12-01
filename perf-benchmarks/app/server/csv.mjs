// RFC 4180 CSV: quoted fields, doubled quotes, CRLF or LF line endings.
// `parseCsv` keeps the 1-based source line of each record so import errors can
// point at the line a person sees in their spreadsheet.
export function parseCsv (text) {
  const rows = []
  let cells = []
  let cell = ''
  let quoted = false
  let line = 1
  let rowLine = 1

  const endCell = () => {
    cells.push(cell)
    cell = ''
  }
  const endRow = () => {
    endCell()
    rows.push({ line: rowLine, cells })
    cells = []
  }

  const src = text.replace(/^﻿/, '')

  for (let i = 0; i < src.length; i++) {
    const ch = src[i]

    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') {
        quoted = false
      } else {
        if (ch === '\n') line++
        cell += ch
      }

      continue
    }

    if (ch === '"' && cell === '') {
      quoted = true
    } else if (ch === ',') {
      endCell()
    } else if (ch === '\r' && src[i + 1] === '\n') {
      continue
    } else if (ch === '\n' || ch === '\r') {
      endRow()
      line++
      rowLine = line
    } else {
      cell += ch
    }
  }

  if (cell !== '' || cells.length) endRow()

  return rows
}

const escapeCell = (v) => {
  const s = v == null ? '' : String(v)

  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

export function toCsv (header, rows) {
  return `${[header, ...rows].map((r) => r.map(escapeCell).join(',')).join('\r\n')}\r\n`
}
