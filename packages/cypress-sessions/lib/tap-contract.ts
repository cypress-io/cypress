import { MissingCompanionOptionTapError } from './tap-errors'
import type { TapErrorPayload } from './tap-errors'

export const TAP_SCHEMA_VERSION = 1

export const TAP_BINDING_GLOBAL = '__CYPRESS_TAP_BINDING__'

export const TAP_SCHEMA_METHOD = 'getSchema'

export const TAP_EXEC_METHOD = 'exec'

export interface TapCommandParamSchema {
  name: string
  type: 'string' | 'number' | 'boolean'
  required: boolean
  description: string
}

interface TapCommandOptionBase {
  name: string
  // A single letter, rendered by the CLI as `-t, --test-id <test-id>`. Commander
  // accepts a letter claimed twice within one command and silently lets the last
  // declaration win, so an alias must be unique across the command's own options
  // and the `--session` every command shares.
  alias?: string
  required: boolean
  description: string
  requires?: TapOptionDependency
}

// Another option of the same command that this one means nothing without, unless
// a third option makes it moot. Both the CLI and the session reject a call that
// breaks it (see `unmetDependency`), and the CLI's help names it, so neither the
// handler nor the description restates it. The remedy is the pair's own: what
// dropping either flag leaves you with differs from one pair to the next.
interface TapOptionDependency {
  option: string
  unless?: string
  remedy: string
}

// `defaultValue` is the value a command sees when the flag is absent, so a
// handler never restates a default its own help already promises. The CLI hands
// it to commander, which both applies it and renders `(default: …)` — so a
// description must not spell the default out a second time. Pairing it with
// `type` keeps the two from disagreeing: a boolean flag is already
// absent-means-false, so it takes none, and a required option can't need one.
// For the same reason a boolean flag can't be required: leaving it out is how a
// caller says false.
type TapCommandOptionDefault =
  | { type: 'string', defaultValue?: string }
  | { type: 'number', defaultValue?: number }
  | { type: 'boolean', required: false, defaultValue?: never }

export type TapCommandOptionSchema = TapCommandOptionBase & TapCommandOptionDefault

/**
 * The first option `supplied` passes without the companion it requires, raised as
 * the failure both sides answer it with. `supplied` holds only the options the
 * caller actually gave, keyed by schema name; a switch given as false was not
 * really given.
 */
export const unmetDependency = (options: readonly TapCommandOptionSchema[], supplied: Readonly<Record<string, unknown>>): MissingCompanionOptionTapError | undefined => {
  const given = (name: string): boolean => supplied[name] !== undefined && supplied[name] !== false

  for (const { name, requires } of options) {
    if (requires && given(name) && !given(requires.option) && !(requires.unless && given(requires.unless))) {
      return new MissingCompanionOptionTapError(`--${name}`, `--${requires.option}`, requires.remedy)
    }
  }

  return undefined
}

export interface TapCommandSchema {
  name: string
  description: string
  // Longer prose for the command's standalone `--help`; the one-line
  // `description` still renders in the command listing.
  details?: string
  params: readonly TapCommandParamSchema[]
  options: readonly TapCommandOptionSchema[]
  // Absent ⇒ visible. A hidden command stays exec-able but the CLI omits it from
  // its command listing (e.g. a binding the CLI wraps in a friendlier command).
  hidden?: boolean
}

export interface TapSchema {
  schemaVersion: number
  cypressVersion: string
  commands: TapCommandSchema[]
}

export type TapExecResult =
  | { result: unknown }
  | { error: TapErrorPayload }

// How a command's declared params/options surface to its handler, derived once
// here so the app's defineCommand and the CLI's defineNativeCommand type handlers
// the same way: entries matching `Present` are keys the handler can rely on, the
// rest may be absent, and each wire `type` maps through `Scalars`.
type SchemaObject<
  Entry extends { name: string, type: TapCommandParamSchema['type'] },
  Present,
  Scalars extends Record<TapCommandParamSchema['type'], unknown>,
> =
  { [E in Entry as E extends Present ? E['name'] : never]: Scalars[E['type']] } &
  { [E in Entry as E extends Present ? never : E['name']]?: Scalars[E['type']] }

// An option carrying a default is present however it was invoked, so both sides
// see it alongside the ones their caller is made to supply.
type Defaulted = { defaultValue: string | number }

// App-side handlers see coerced values (the binding's exec coerces each wire
// string to its declared scalar before dispatch): required params are present,
// and boolean options default to false when the flag is absent.
type CoercedScalars = { string: string, number: number, boolean: boolean }

export type TapCoercedParams<P extends readonly TapCommandParamSchema[]> =
  SchemaObject<P[number], { required: true }, CoercedScalars>

export type TapCoercedOptions<O extends readonly TapCommandOptionSchema[]> =
  SchemaObject<O[number], { required: true } | { type: 'boolean' } | Defaulted, CoercedScalars>

// CLI-side handlers see commander's values forwarded as raw strings (a set
// boolean flag arrives as the string 'true'). Only required value options are
// commander-enforced, so everything else may be absent.
type RawScalars = { string: string, number: string, boolean: string }

export type TapRawParams<P extends readonly TapCommandParamSchema[]> =
  SchemaObject<P[number], { required: true }, RawScalars>

export type TapRawOptions<O extends readonly TapCommandOptionSchema[]> =
  SchemaObject<O[number], { required: true, type: 'string' | 'number' } | Defaulted, RawScalars>

// Options that recur across commands, defined once so their name, type, and help
// text can't drift between the commands that expose them. `test-id` and
// `command-id` are required in some commands and optional in others, so each use
// spreads it and sets `required`; the rest are identical everywhere and used
// directly.
const testIdField = { name: 'test-id', alias: 't', type: 'string', description: 'test id, as listed by the reporter command' } as const
const commandIdField = { name: 'command-id', alias: 'c', type: 'string', description: 'command id, as listed by the reporter command — a row number (test body first when duplicated), an e-prefixed event id, or hook-qualified like "h1:3"' } as const
const attemptField = { name: 'attempt', alias: 'a', type: 'number', required: false, description: '1-based attempt (attempt 1 = first run); defaults to the latest' } as const
const selectorField = { name: 'selector', alias: 'e', type: 'string', required: false, description: 'a CSS selector' } as const

const commandMeta = {
  name: 'command',
  description: 'retrieve the reporter row, the pinnable DOM snapshots, and the console properties of a single command in a test',
  details: `Retrieves a single command from a test's command log: its reporter row, the DOM
snapshots pinnable on it, and any associated console properties.`,
  params: [],
  options: [
    { ...testIdField, required: true },
    { ...commandIdField, required: true },
    // `--json` is the CLI's own flag, but this command declares it because it
    // also changes what the command returns: nothing is withheld from a payload
    // that is not being rendered for reading room.
    { name: 'json', type: 'boolean', required: false, description: 'print the raw JSON result instead of the human-readable rendering. This will output every console property in full regardless of length.' },
    attemptField,
    { name: 'depth', alias: 'd', type: 'string', required: false, description: 'how many levels of nested console properties to expand before summarizing the rest as "{n keys}" / "[n items]": a number or "all" (default 3, and a section over 8 rows folds at any depth unless this is passed)' },
  ],
} as const satisfies TapCommandSchema

const reporterMeta = {
  name: 'reporter',
  description: 'retrieve the test runner reporter for the spec or a specific test',
  details: `Shows test results the way the Cypress reporter panel does.

By default, this will output the spec-level overview featuring the spec's
pass/fail stats and every suite's tests including their IDs.

Provide a --test-id <id> to see one test's full story: its routes, the hooks
that ran, the complete command log, and the failure output when something went
wrong. Add --attempt to view an earlier retry.`,
  params: [],
  options: [
    { ...testIdField, required: false },
    { ...attemptField, requires: { option: 'test-id', remedy: 'Pass `--test-id` to specify the test, or omit `--attempt` to review the latest attempt for every test in the spec.' } },
  ],
} as const satisfies TapCommandSchema

// What a pin needs, said once for the call that names half a target and the one
// that names none.
export const PIN_TARGET_REMEDY = 'Pass `--test-id` and `--command-id`, as listed by `cypress tap reporter`, or `--clear` to release the current pin.'

const pinMeta = {
  name: 'pin',
  description: 'pin a command’s DOM snapshot into the live application-under-test frame',
  details: `Pins a command's DOM snapshot into the live application-under-test frame so the
dom/aria/inspect commands can read it. Name the command with --test-id and
--command-id, or pass --clear to release the current pin.`,
  params: [],
  options: [
    { ...testIdField, required: false, requires: { option: 'command-id', unless: 'clear', remedy: PIN_TARGET_REMEDY } },
    { ...commandIdField, required: false, requires: { option: 'test-id', unless: 'clear', remedy: PIN_TARGET_REMEDY } },
    attemptField,
    { name: 'at', type: 'string', required: false, description: 'which snapshot to pin: a name like "before"/"after" or a 1-based index; defaults to the last (the command’s final state). Re-run on the pinned command to switch snapshots without releasing the pin' },
    { name: 'clear', type: 'boolean', required: false, description: 'release the current pin and restore the app to its pre-pin state' },
  ],
} as const satisfies TapCommandSchema

const runStateMeta = {
  name: 'run-state',
  description: 'report where the Cypress session is in its run lifecycle',
  params: [],
  options: [],
  hidden: true,
} as const satisfies TapCommandSchema

const resolveSelectorMeta = {
  name: 'resolve-selector',
  description: 'list a unique CSS selector for each element a selector matches, null for any match none could be derived for',
  params: [
    { name: 'selector', type: 'string', required: true, description: 'a CSS selector' },
  ],
  options: [],
  hidden: true,
} as const satisfies TapCommandSchema

// The canonical command metadata, the single source both sides build a schema
// from: the running session advertises it over the binding (see the app's
// TapManager), and the CLI stamps it with its own version to render help with no
// session attached. Order here is the order commands list in help.
export const TAP_COMMANDS = [
  commandMeta,
  reporterMeta,
  pinMeta,
  runStateMeta,
  resolveSelectorMeta,
] as const satisfies readonly TapCommandSchema[]

export type TapCommandName = typeof TAP_COMMANDS[number]['name']

export const buildTapSchema = (cypressVersion: string): TapSchema => {
  const commands = TAP_COMMANDS.map((command): TapCommandSchema => {
    return {
      name: command.name,
      description: command.description,
      ...('details' in command ? { details: command.details } : {}),
      params: (command.params as readonly TapCommandParamSchema[]).map((param) => ({ ...param })),
      options: (command.options as readonly TapCommandOptionSchema[]).map((option) => ({ ...option })),
      ...('hidden' in command && command.hidden ? { hidden: true } : {}),
    }
  })

  return {
    schemaVersion: TAP_SCHEMA_VERSION,
    cypressVersion,
    commands,
  }
}

export interface TapNativeCommandSchema {
  name: string
  description: string
  details: string
  params?: readonly TapCommandParamSchema[]
  options?: readonly TapCommandOptionSchema[]
}

const runMeta = {
  name: 'run',
  description: 'run (or rerun) a spec by its project-relative path',
  details: `Runs (or reruns) a spec by its project-relative path, as listed by the specs
command. If no browser is open it launches one, switching to the spec's testing
type when needed, then requests the spec and returns immediately. This requests
the spec to begin, but completion of this command does not guarantee the spec
has started or finished.

Poll the 'status' command for progress. Read status first and keep its
startedAt: a verdict still carrying that same startedAt describes the spec
before this one, so wait for a verdict whose startedAt differs.

With --wait it instead blocks until the requested spec finishes, then reports
its verdict, startedAt, test counts and, when it could not run, the error, the
same fields status reports. If the spec reruns before it finishes, such as
when it is saved, the rerun's verdict is reported. It fails instead if the
spec has not started within a minute, if Cypress switches to another spec, or
if Cypress stops responding for a minute. Without --wait-timeout it waits for
as long as the spec takes. It exits 0 when the spec passed, and 1 when it
failed or the wait could not finish, which prints the reason instead of a
result.

If the session's plugins process has stopped, the output also carries
\`pluginsError\`. An end-to-end spec then fails to build with that reason as
its error. In component testing the dev server stops with the plugins process,
so the spec may not load at all.`,
  params: [
    { name: 'spec', type: 'string', required: true, description: 'project-relative spec path, as listed by the specs command' },
  ],
  options: [
    { name: 'wait', alias: 'w', type: 'boolean', required: false, description: 'block until the spec finishes and report its result' },
    { name: 'wait-timeout', type: 'number', required: false, description: 'the longest to wait for the spec to finish, in milliseconds', requires: { option: 'wait', remedy: 'Pass `--wait` to wait for the spec to finish, or omit `--wait-timeout` to return as soon as the spec is requested.' } },
  ],
} as const satisfies TapNativeCommandSchema

const sessionsMeta = {
  name: 'sessions',
  description: 'list the Cypress sessions this CLI can reach',
  details: `Lists the Cypress sessions this CLI can reach. Cypress must be running locally,
support the \`tap\` command, and have an active Testing Type to be listed. A
session can be targeted by its PID in other commands using \`--session\`.

tap only supports Chromium based browsers (Chrome, Chromium, Edge, Electron).
A session running any other browser is listed as unsupported, and every other
tap command refuses it.

A session whose project stopped loading, for example because its configuration
file became invalid, is listed as "could not load", with the reason as
\`loadError\` in the JSON. Every tap command but \`status\` refuses it.

A session whose plugins process stopped after the project loaded is listed as
"plugins stopped", with the reason as \`pluginsError\` in the JSON. Other tap
commands still work on it, but \`cy.task\` fails with that reason, an end-to-end
spec fails to build with it, and a component spec may not load at all, since
the dev server stops with the plugins process. Save the configuration file to
load it again, or stop Cypress and start it again.`,
} as const satisfies TapNativeCommandSchema

const statusMeta = {
  name: 'status',
  description: 'report where a Cypress session is in its lifecycle',
  details: `Reports where a Cypress session is in its lifecycle, as JSON — for polling and
"where am I?" checks. Always exits 0 for a determinable stage (including "not
connected" and "error"); a poller branches on the \`status\` field.

Stages:
- not connected: Cypress cannot be reached.
- error: Cypress is running but could not load the project, for example because
  its configuration file is invalid. \`error\` carries the reason; fix the
  project, then stop Cypress and start it again. A configuration file that
  becomes invalid after the project loaded also reports error, and needs the
  same: fix it, then stop Cypress and start it again.
- browser not selected: Cypress does not have a supported browser open.
- spec not selected: Cypress has a browser open but no spec is selected.
- loading: Cypress is loading the spec.
- running: Cypress is running the spec.
- passed: Cypress has completed the spec and all executed tests passed.
- failed: Cypress failed to run the spec, or has completed the spec and at least
  one test failed.

Statuses other than passed and failed are intermediate states, indicating that
Cypress requires additional instruction or is still processing. Loading stays
loading for as long as the spec takes to build, so a poller needs its own
timeout; a spec whose build fails reports failed and carries the reason as
error — it ran no tests, so it reports no counts either. A spec that throws
while loading, such as a component spec that fails to compile, also carries
error, beside the counts of its run.

From loading onwards the output carries \`startedAt\`, the spec every other field
describes (null while loading, and for a spec that failed to build, when the
build failed). In the event of a rerun the previous spec's
verdict remains visible until the new one begins, identical on every other
field, so use \`startedAt\` to validate whether output describes the previous
spec or the new one.

If the session's plugins process exits after the project loaded, every stage
from browser not selected onwards also carries \`pluginsError\` with the reason.
The session can still be driven, but \`cy.task\` fails with that reason, and an
end-to-end spec fails to build and reports failed with it as the error. In
component testing the dev server stops with the plugins process, so a spec may
stay loading instead. Save the configuration file to load it again, or stop
Cypress and start it again;
\`pluginsError\` is gone once the configuration has loaded.`,
} as const satisfies TapNativeCommandSchema

const specsMeta = {
  name: 'specs',
  description: 'list the specs the Cypress session can run, most recently modified first',
  details: `Lists the specs the connected Cypress session can run, in descending order by
last modified. To find other testing types you must connect to a Cypress
session with that testing type active.`,
} as const satisfies TapNativeCommandSchema

// Every selector these three take must resolve to exactly one element, so a
// reader is never silently shown one of several matches. Their help says so in
// the same words, and names the remedy the ambiguity error offers.
const SINGLE_ELEMENT_SELECTOR = 'a CSS selector matching exactly one element'

const AMBIGUOUS_SELECTOR_HELP = `The selector must match exactly one element. If it matches multiple elements
nothing is read: the command answers with a numbered list of the matches (up to
10), each with a unique selector. Re-run with --at <index> to read one of them,
or with whichever selector you meant.`

// Where `dom` and `aria` read from with no selector: the document element only
// adds a <head> of script and style text; `--selector html` still reads it.
const TAP_DEFAULT_SELECTOR = 'body'

// Shared by the three selector-taking reads, so the way you pick one match out
// of several is identical across them.
const atField = {
  name: 'at',
  type: 'number',
  required: false,
  description: 'When a selector matches multiple elements, the 0-based index of the match to read',
} as const satisfies TapCommandOptionSchema

const domMeta = {
  name: 'dom',
  description: 'read the application-under-test DOM as HTML: the page body, or a single element with its children by providing a CSS Selector',
  details: `Reads the application-under-test DOM as HTML: a single element matching a CSS
Selector, and all of its children. Without --selector it reads the page body;
pass --selector html for the entire document. Output is capped browser-side so a
heavy page never ships megabytes at once.

${AMBIGUOUS_SELECTOR_HELP}`,
  params: [],
  options: [
    { ...selectorField, defaultValue: TAP_DEFAULT_SELECTOR, description: SINGLE_ELEMENT_SELECTOR },
    { name: 'max-chars', alias: 'm', type: 'number', required: false, defaultValue: 30_000, description: 'cap on returned HTML characters' },
    atField,
  ],
} as const satisfies TapNativeCommandSchema

const ariaMeta = {
  name: 'aria',
  description: 'read the accessibility (ARIA) tree of the application-under-test page body, or the subtree at a selector',
  details: `Reads the accessibility (ARIA) tree of the application under test, rooted at the
page body or at the element a CSS Selector matches. Structural and text-only
roles are dropped, leaving the compact role/name/state tree DevTools shows.

${AMBIGUOUS_SELECTOR_HELP}`,
  params: [],
  options: [
    { ...selectorField, defaultValue: TAP_DEFAULT_SELECTOR, description: SINGLE_ELEMENT_SELECTOR },
    // The accessibility tree of a real app is deep; the cap keeps the projection
    // affordable for an LLM. A selector roots it at a subtree for finer reads.
    { name: 'max-nodes', alias: 'm', type: 'number', required: false, defaultValue: 200, description: 'cap on the number of accessibility nodes returned' },
    atField,
  ],
} as const satisfies TapNativeCommandSchema

const inspectMeta = {
  name: 'inspect',
  description: 'retrieve the tag, attributes, computed styles, box model, and accessibility node of a specific element',
  details: `Inspects a single element matching a CSS Selector: outputs the tag, attributes,
curated computed styles, box model, and that element's own accessibility node
— where \`aria\` reads the whole tree, this reads the one node.

${AMBIGUOUS_SELECTOR_HELP}`,
  params: [],
  options: [
    { ...selectorField, required: true, description: `${SINGLE_ELEMENT_SELECTOR}, identifying the element to inspect` },
    atField,
  ],
} as const satisfies TapNativeCommandSchema

// CLI-native tap commands: implemented entirely in the CLI (session discovery
// over the filesystem, DOM/ARIA reads over CDP), so — unlike TAP_COMMANDS — they
// are never advertised by getSchema or exec'd on the session. Listed here in the
// order they appear in help, ahead of the schema-driven commands.
export const TAP_NATIVE_COMMANDS = [
  sessionsMeta,
  statusMeta,
  specsMeta,
  runMeta,
  domMeta,
  ariaMeta,
  inspectMeta,
] as const satisfies readonly TapNativeCommandSchema[]

export type TapNativeCommandName = typeof TAP_NATIVE_COMMANDS[number]['name']

const allTapCommands: readonly (TapCommandSchema | TapNativeCommandSchema)[] = [...TAP_NATIVE_COMMANDS, ...TAP_COMMANDS]

/** Every command name this CLI ships, whether it dispatches to the session or handles it itself. */
export const KNOWN_COMMANDS: ReadonlySet<string> = new Set(allTapCommands.map(({ name }) => name))

// The failure catalogue and the error both sides raise. Re-exported here for the
// same reason the result contracts are: this module is dependency-free, so the
// browser-side app can import it where it cannot import the package barrel.
export * from './tap-errors'

// Per-command result contracts live in `./contracts/`; re-exported here so the
// app's deep import of this module and the package barrel both reach them.
export * from './contracts/reporter'

export * from './contracts/command'

export * from './contracts/pinned'

export * from './contracts/pin'

export * from './contracts/resolve-selector'
