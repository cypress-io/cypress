import { expect } from 'chai'
import { isVideoSnapshotError } from '../lib/videoSnapshotError'
import { formatMismatch } from '../lib/snapshot'

// Snapshot mismatch messages from the stdout of a two-spec Firefox run whose
// video capture failed. Each is cut off after the "Saved snapshot text" header,
// the last part isVideoSnapshotError reads.
const oneVideoLine = [
  '',
  '----------',
  'Difference',
  '----------',
  '   ✓ renders the dashboard',
  ' ',
  '   1 passing',
  ' ',
  '-  (Video)',
  '+  Warning: We failed capturing this video.',
  ' ',
  '-  -  Video output: /XXX/XXX/XXX/cypress/videos/dashboard.cy.js.mp4',
  '+  This error will not affect or change the exit code.',
  ' ',
  '+  TimeoutError: operation timed out',
  '+      [stack trace lines]',
  '+',
  '-------------------',
  'Saved snapshot text',
  '-------------------',
].join('\n')

const twoVideoLines = [
  '',
  '----------',
  'Difference',
  '----------',
  '   ✓ renders the dashboard',
  ' ',
  '   1 passing',
  ' ',
  '-  (Video)',
  '+  Warning: We failed capturing this video.',
  ' ',
  '-  -  Video output: /XXX/XXX/XXX/cypress/videos/dashboard.cy.js.mp4',
  '+  This error will not affect or change the exit code.',
  ' ',
  '+  TimeoutError: operation timed out',
  '+      [stack trace lines]',
  '+',
  ' ────────────────────────────────────────────────────────────────────────────────────────────────────',
  '   Running:  settings.cy.js                                                                (2 of 2)',
  ' ',
  ' ',
  '   ✓ renders the dashboard',
  ' ',
  '   1 passing',
  ' ',
  '-  (Video)',
  '-',
  '-  -  Video output: /XXX/XXX/XXX/cypress/videos/settings.cy.js.mp4',
  '-',
  '-------------------',
  'Saved snapshot text',
  '-------------------',
].join('\n')

// Cypress prints each video output line under a "(Video)" header, and the
// deleted header between two deleted video lines hides any matcher state left
// over from the previous line. Without the headers the two lines are adjacent.
const twoAdjacentVideoLines = [
  '',
  '----------',
  'Difference',
  '----------',
  '   ✓ renders the dashboard',
  ' ',
  '   1 passing',
  ' ',
  '-  -  Video output: /XXX/XXX/XXX/cypress/videos/dashboard.cy.js.mp4',
  '+  Warning: We failed capturing this video.',
  ' ',
  '+  This error will not affect or change the exit code.',
  '+',
  '+  TimeoutError: operation timed out',
  '+      [stack trace lines]',
  '+',
  ' ────────────────────────────────────────────────────────────────────────────────────────────────────',
  '   Running:  settings.cy.js                                                                (2 of 2)',
  ' ',
  ' ',
  '   ✓ renders the dashboard',
  ' ',
  '   1 passing',
  ' ',
  '-  -  Video output: /XXX/XXX/XXX/cypress/videos/settings.cy.js.mp4',
  '-',
  '-------------------',
  'Saved snapshot text',
  '-------------------',
].join('\n')

const noVideoLines = [
  '',
  '----------',
  'Difference',
  '----------',
  ' ',
  '   ✓ renders the dashboard',
  ' ',
  '   1 passing',
  '+  1 pending',
  ' ',
  '-------------------',
  'Saved snapshot text',
  '-------------------',
].join('\n')

describe('isVideoSnapshotError', () => {
  it('accepts a diff that swaps one video output line for the capture warning', () => {
    expect(isVideoSnapshotError(new Error(oneVideoLine))).to.be.true
  })

  it('accepts a diff that is missing two video output lines', () => {
    expect(isVideoSnapshotError(new Error(twoVideoLines))).to.be.true
  })

  it('accepts a diff that is missing two adjacent video output lines', () => {
    expect(isVideoSnapshotError(new Error(twoAdjacentVideoLines))).to.be.true
  })

  it('rejects a diff with no video output lines', () => {
    expect(isVideoSnapshotError(new Error(noVideoLines))).to.be.false
  })

  // Rebuilds the saved and current stdout from each diff, so these cases check
  // the messages formatMismatch writes as well as the captured ones.
  const textsFromDiff = (message: string) => {
    const diffLines = message.split('\n').slice(4, -3)
    const side = (mark: string) => diffLines.filter((line) => line[0] === ' ' || line[0] === mark).map((line) => line.slice(1)).join('\n')

    return { saved: side('-'), current: side('+') }
  }

  for (const [title, message, expected] of [
    ['one video output line', oneVideoLine, true],
    ['two video output lines', twoVideoLines, true],
    ['two adjacent video output lines', twoAdjacentVideoLines, true],
    ['no video output lines', noVideoLines, false],
  ] as const) {
    it(`reads the diff formatMismatch writes for ${title}`, () => {
      const { saved, current } = textsFromDiff(message)

      expect(isVideoSnapshotError(new Error(formatMismatch('e2e video capture', saved, current)))).to.eq(expected)
    })
  }
})
