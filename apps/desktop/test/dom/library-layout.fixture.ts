import { PROVIDER_DESCRIPTORS } from '@brobot2/shared'
import { nextTick } from 'vue'
import SessionLibrary from '../../src/renderer/src/components/SessionLibrary.vue'
import type {
  ImportedFromHome,
  LibraryEntry,
  LibraryPage,
  LibraryQuery,
  RebuiltLedger,
} from '../../src/shared/runtime-ipc'
import { mount, unmountAll, type Mounted } from './harness'

/**
 * The conversation library's fixtures: entries and pages, the stubbed reader, and the helpers that
 * open, search and measure it.
 */

/* ------------------------------------------------------------------ fixtures */

export const NOW = Date.now()
const HOUR = 3_600_000
export const DAY = 24 * HOUR
/**
 * ⛔ **An instant that is the same CALENDAR DAY as `NOW`, whatever time the suite runs** (305).
 *
 * `recencyOf` bands by calendar day on purpose — *"a conversation from 9pm yesterday is not today
 * at 10am"* — so `NOW - 60_000` is yesterday for the sixty seconds after midnight, and the recency
 * test below failed exactly once, at **00:00:44**, then passed at 00:01:28. A test that is wrong for
 * one minute in every day is wrong; it just does not say so most of the time.
 *
 * Midnight rather than a fixed date, so it stays in the past and on the same day as the real clock,
 * which is what the rest of this file's fixtures are measured against.
 */
export const TODAY = new Date(NOW).setHours(0, 0, 0, 0)

export const entry = (over: Partial<LibraryEntry> = {}): LibraryEntry => ({
  id: 'p::thread-1',
  provider: 'claude',
  providerSessionId: 'thread-1',
  recordId: 'sess_1',
  cwd: '/work/project-alpha',
  title: 'Refactor the authentication module',
  preview: 'Can you help me refactor the authentication module?',
  createdAt: NOW - 2 * HOUR,
  updatedAt: NOW - HOUR,
  bytes: 1_048_576,
  origin: 'user-home',
  onDisk: true,
  readable: true,
  derived: null,
  /**
   * ⚠️ **Not null, because in production it almost never is on a row of this shape** (105 review).
   * A conversation adopted out of a user home is `readable` AND unresumable — the store fills
   * `unresumableReason` with the sentence 151 rewrote, below. With the fixture defaulting to null, `offersNothing`'s `!entry.readable` clause was
   * covered by nothing: every row was already suppressed by the third clause alone, so deleting the
   * first would have shipped a spurious "Can't be carried on" onto the most common row there is.
   */
  lastEnding: 'completed',
  unresumableReason:
    "one of your own Claude conversations, found in Claude's own folder — BroBot can read it " +
    "here, but a reopen would start Claude in BroCrew's own folder, where this conversation is not",
  child: null,
  ...over,
})

/** One of every row kind the design names, so no negative below can pass over an absent list. */
export const ZOO: LibraryEntry[] = [
  // Ours and reopenable, so the store has no reason to give: the null case, kept alongside the
  // populated default above so both halves of the field are on the page at once.
  entry({
    id: 'ours::current',
    origin: 'ours',
    derived: 'current',
    title: 'Ours, complete',
    unresumableReason: null,
    child: null,
  }),
  entry({
    id: 'ours::null',
    origin: 'ours',
    derived: null,
    title: 'Ours, nothing projected',
    unresumableReason: null,
    child: null,
  }),
  entry({ id: 'home::stale', derived: 'stale', title: 'Imported and behind its archive' }),
  entry({ id: 'home::rebuilding', derived: 'rebuilding', title: 'Rebuild in flight' }),
  entry({ id: 'home::failed', derived: 'failed', title: 'The last rebuild did not land' }),
  entry({
    id: 'home::unimported',
    recordId: null,
    readable: false,
    derived: null,
    title: 'Never imported, still over there',
    unresumableReason: 'it has not been imported yet — import it to read it here',
    child: null,
  }),
  entry({
    id: 'only::here',
    onDisk: false,
    bytes: null,
    derived: 'current',
    title: 'The provider deleted its copy',
  }),
  entry({
    id: 'ours::nothing',
    origin: 'ours',
    recordId: 'sess_nothing',
    providerSessionId: null,
    readable: false,
    bytes: null,
    derived: null,
    title: 'Recorded, and there is nothing to open',
    unresumableReason: 'no turn was ever taken in this one, so there is nothing to reopen',
    child: null,
  }),
]

export const page = (over: Partial<LibraryPage> = {}): LibraryPage => ({
  entries: ZOO,
  matched: ZOO.length,
  counts: {
    total: ZOO.length,
    ours: 3,
    userHome: 5,
    restored: 0,
    imported: 4,
    notImported: 1,
    onlyHere: 1,
    // ⚠️ **Two providers, and the Provider facet is built from exactly this** (121). The renderer
    // may not name one (039), so its menu options are the backend's tally — a fixture with one
    // provider in it would leave the facet with a single option and prove nothing about a choice.
    providers: [
      { provider: 'claude', total: 6 },
      { provider: 'codex', total: 2 },
    ],
  },
  skipped: [{ provider: 'claude', path: '/homes/p/sessions/bad.jsonl', reason: 'unexpected EOF' }],
  skippedTotal: 2,
  ...over,
})

/** Keep the fixture's query, result and catalogue types aligned with the bridge. */
type LibraryApi = {
  runtime: {
    providerCatalogue: () => Promise<typeof PROVIDER_DESCRIPTORS>
    listLibrary: (input: LibraryQuery) => Promise<LibraryPage>
    importUserHomeSession: () => Promise<ImportedFromHome>
    rebuildLedger: () => Promise<RebuiltLedger>
  }
}

export const stubbed = (): { api?: LibraryApi } => window as unknown as { api?: LibraryApi }

/** Every read this component makes, so a test can see that a keystroke reached the main process. */
export let reads: LibraryQuery[] = []

export function stub(answer: (query: string) => LibraryPage): void {
  reads = []
  stubbed().api = {
    runtime: {
      providerCatalogue: async () => PROVIDER_DESCRIPTORS,
      listLibrary: (input) => {
        reads.push(input)
        return Promise.resolve(answer(input.query ?? ''))
      },
      importUserHomeSession: () =>
        Promise.resolve({ outcome: 'imported', sessionId: 'sess_new', readable: true, note: 'ok' }),
      rebuildLedger: () =>
        Promise.resolve({ outcome: 'imported', status: { present: true } } as RebuiltLedger),
    },
  }
}

interface Opened extends Mounted {
  /** Every entry the surface asked to read, in order. */
  readonly opened: LibraryEntry[]
}

/**
 * ⚠️ **`theme` sets the carrier after mount; it was a `chatLight` prop until 344.** The library
 * renders `data-chat-theme="light"` unconditionally now, so a test that wants the dark ramp — and
 * exactly one below does, to prove the page really moves — has to say so on the element that owns
 * the scope.
 */
export async function open(
  answer: LibraryPage | ((query: string) => LibraryPage),
  box: { width?: number; theme?: 'light' | 'dark' } = {},
): Promise<Opened> {
  stub(typeof answer === 'function' ? answer : () => answer)
  const opened: LibraryEntry[] = []
  const m = mount(
    SessionLibrary,
    { onRead: (e: LibraryEntry) => opened.push(e) },
    { width: box.width ?? 1100, height: 900 },
  )
  if (box.theme) m.q('session-library').setAttribute('data-chat-theme', box.theme)
  // Two ticks: one for the resolved `listLibrary` promise, one for the render it schedules.
  await nextTick()
  await nextTick()
  return Object.assign(m, { opened })
}

export const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms))

/** Type into the search box and let the 180ms debounce and its re-read land. */
export async function search(m: Mounted, text: string): Promise<void> {
  const box = m.q('library-search') as HTMLInputElement
  box.value = text
  box.dispatchEvent(new Event('input'))
  await sleep(260)
  await nextTick()
  await nextTick()
}

export function cleanUp(): void {
  unmountAll()
  delete stubbed().api
}

export const named = (el: Element): string => {
  const cy = el.getAttribute('data-cy')
  if (cy) return `[data-cy=${cy}]`
  const cls = typeof el.className === 'string' ? el.className.split(' ')[0] : ''
  return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`
}

/**
 * Everything under the surface that sticks out sideways past the box it is in.
 *
 * `scrollWidth > clientWidth` is the browser's own answer to "is there more here than fits", which
 * is the same question a horizontal scrollbar asks. Read on every element rather than only the
 * root: a root that fits while a row three levels down does not is the shape the defect takes.
 *
 * ⚠️ **Two exclusions, and both are the difference between "too wide" and "handled".** An element
 * whose `overflow-x` is `hidden`/`clip` contains its own overflow visibly — that is what an
 * ellipsis IS, and the title and the `cwd` are supposed to end in one. `auto` and `scroll` are
 * deliberately NOT excluded: those produce the scrollbar, which is the defect itself. Form fields
 * scroll their VALUE inside a fixed box by design and move nothing on the page.
 */
export function overflowing(m: Mounted): string[] {
  const contained = (el: Element): boolean => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return true
    const overflowX = getComputedStyle(el).overflowX
    return overflowX === 'hidden' || overflowX === 'clip'
  }
  const root = m.q('session-library')
  return [root, ...root.querySelectorAll('*')]
    .filter((el) => el.scrollWidth > el.clientWidth + 1 && !contained(el))
    .map((el) => `${named(el)} — ${el.scrollWidth}px of content in ${el.clientWidth}px`)
}
