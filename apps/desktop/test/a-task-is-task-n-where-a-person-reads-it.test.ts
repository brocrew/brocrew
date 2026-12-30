import { personOpener } from './helpers/person-opens-session'
import { declineTurnEndReminders } from './helpers/giver-notice-host'
import { waitFor } from './lib/f093-host'
import type { TranscriptEvent } from '../src/shared/conversation-events'
import { beforeEach, describe, expect, it } from 'vitest'
import { FakeProviderSessions, type FakeSessionHandle } from '@brobot2/runtime/testing'
import type { Provider } from '@brobot2/shared'
import type { SessionStore } from '../src/main/db/session-store'
import { RuntimeHost } from '../src/main/runtime/runtime-host'
import { agentToolsFor, type ToolName } from '../src/main/runtime/agent-tools'
import { pieceNumbersOf } from '../src/shared/piece-called'
import { TASK_IS_OPEN } from '../src/shared/work-report-contracts'
import { ProviderDouble, anOpenGate, type ResumeGate } from './lib/provider-double'
import { code, spellingsIn } from './lib/task-spellings'
import { RecordingSink } from './lib/host-fixture'
import { hostsOverAScratchDatabase, syntheticHomesUnder } from './lib/hosts-over-a-scratch-database'

/**
 * # 🔴 705 · R38 — anywhere a person may read it, a task is *Task #N*
 *
 * ⚑ **Ruling R38** (`697` H-b): *"anywhere a person may read it, a task is Task #N, never a bare
 * #N."*
 *
 * ⛔ **What `main` still spelled, found by the search in §3** (`lib/task-spellings.ts`' four shapes,
 * pointed for the first time at `main/`, `shared/`, `preload/` and `packages/*\/src`):
 *
 * | where | a person reads it | ⛔ it said | ⚑ it says |
 * |---|---|---|---|
 * | `list_tasks`' lines (`agent-tools.ts` `taskText`) | the tool row | `  #1 task_… · …` | `  Task #1 task_… · …` |
 * | `reply_to_parent`'s receipt | the tool row; the outgoing card when no reply row landed | `#1 answered · sent` | `Task #1 answered · sent` |
 * | `withdraw_task`'s receipt | the tool row | `task 2 is yours again — …` | `Task #2 is yours again — …` |
 *
 * ⚑ And four notices `reply-rails.ts` pushes to a parent, which already SAID *Task #N* but wrote it
 * by hand — asked of `taskCalled` now, so the census below has one spelling to find.
 *
 * ⚑ **D-016 · no project is said beside the number any more**: `707`'s *Task #N in <project>*
 * (`taskCalledFrom`, `taskCalledIn`) went with projects, so every site above asks `taskCalled`
 * alone.
 *
 * ⚑ **D-016 · the tree — there is no *Task #N* any more**: work is a tree of pieces, and a piece
 * reads by its LABEL (`W1.2`), which `pieceCalled` makes once and the `work` row keeps. R38's rule
 * stands on the new name — anywhere a person may read it, a piece is its label, and never a bare
 * `#N` — so every section below asks the label where it asked *Task #N*.
 */

/** ⚑ A tool's answer: the text a model reads first, and the structured half it acts on. */
interface Answer {
  readonly text: string
  readonly structured: Readonly<Record<string, unknown>>
}

/** ⛔ A task number with no *Task* in front of it. */
const NO_BARE_NUMBER = /(?<!Task )#\d/

// ─────────────────────────────────────────────────────────────────────────────────────────────
// §1 · the receipts, from the real tools
// ─────────────────────────────────────────────────────────────────────────────────────────────

describe('705 · R38 — the receipts a model and a person both read', () => {
  const scratch = hostsOverAScratchDatabase('brobot2-705-r38-', { now: () => tick() })
  let userData: string
  let root: string
  let store: SessionStore
  let host: RuntimeHost
  let handles: FakeSessionHandle[]
  let issued: FakeProviderSessions
  let clock: number
  let window: RecordingSink
  let gate: ResumeGate
  const tick = (): number => clock++

  beforeEach(() => {
    ;({ dir: userData, store } = scratch)
    root = scratch.folder('brobot2-705-r38-root-')
    clock = 7_050_000
    handles = []
    issued = new FakeProviderSessions()
    gate = anOpenGate()
    // These receipts describe ended work; the automatic holder reminder must not start a new turn.
    host = declineTurnEndReminders(
      scratch.host({
        createRuntime: (provider: Provider) => new ProviderDouble(provider, handles, issued, gate),
        ...syntheticHomesUnder(() => userData),
        now: tick,
      }),
    )
    window = new RecordingSink('webContents:1')
  })

  const events = (sessionId: string): TranscriptEvent[] =>
    store.events(sessionId).map((entry) => entry.event)

  const personOpens = personOpener(() => ({ host, root, window }), 'auto')

  /** ⚑ The WHOLE answer — the text is what a model reads first and what the receipt is cut from. */
  const answerOf = async (
    caller: string,
    name: ToolName,
    args: Record<string, unknown> = {},
  ): Promise<Answer> => {
    const tool = agentToolsFor(host, caller).tools.find((one) => one.name === name)
    if (tool === undefined) throw new Error(`no such tool: ${name}`)
    const answered = await tool.call(args)
    return { text: answered.text, structured: answered.structured ?? {} }
  }

  /** ⚑ The turn a piece's brief opened (D-016: the brief IS a turn), and it has ended. */
  const theTurnItOpenedEnded = (worker: string, piece: string): boolean => {
    const all = events(worker)
    const at = all.findIndex((event) => event.type === 'user_turn' && event.piece === piece)
    return at >= 0 && all.slice(at).some((event) => event.type === 'turn')
  }

  /**
   * ⚑ **D-016 · a give** — the first starts `worker`'s one conversation with this PM, and a second
   * reaches the same one. Answers the piece it opened, by id and by label.
   */
  const giveWork = async (
    pm: string,
    title: string,
    brief: string,
    to = 'new',
  ): Promise<{ worker: string; piece: string; label: string }> => {
    const given = await answerOf(pm, 'give_work', {
      to,
      ...(to === 'new' ? { conversation_title: title } : {}),
      definition_of_done: 'The requested result and its checks are recorded.',
      profile: 'worker',
      title,
      brief,
    })
    expect(given.structured.outcome, JSON.stringify(given.structured)).toBe('ok')
    const worker = given.structured.agent as string
    const piece = given.structured.piece as string
    await waitFor(() => theTurnItOpenedEnded(worker, piece), 'the turn the brief opened to end')
    const row = store.piecesOwnedBy(worker).find((one) => one.piece === piece)
    if (row === undefined || !TASK_IS_OPEN[row.state]) throw new Error('the give opened no piece')
    return { worker, piece, label: row.label }
  }

  /** ⚑ A PM a person opened, with `worker` an agent a person opened once, so it exists. */
  const aPm = async (): Promise<string> => {
    await host.close(await personOpens('worker'), window)
    return personOpens('pm')
  }

  /** ⚑ The three receipts, each from its own real call, in the order a day would produce them. */
  const theThreeReceipts = async (): Promise<{
    workerList: Answer
    pmList: Answer
    replied: Answer
    withdrawn: Answer
    first: { piece: string; label: string }
    second: { piece: string; label: string }
  }> => {
    const pm = await aPm()
    const first = await giveWork(pm, 'Migrate the schema', 'migrate the schema')
    const worker = first.worker
    const workerList = await answerOf(worker, 'list_tasks')
    const pmList = await answerOf(pm, 'list_tasks')
    const replied = await answerOf(worker, 'reply_to_parent', {
      piece: first.label,
      outcome: 'done',
      summary: 'the schema is migrated',
    })
    expect(replied.structured.outcome, JSON.stringify(replied.structured)).toBe('ok')
    const second = await giveWork(pm, 'Backfill the column', 'backfill the column', first.label)
    expect(second.worker).toBe(worker)
    const withdrawn = await answerOf(pm, 'withdraw_task', { piece: second.label })
    expect(withdrawn.structured.outcome, JSON.stringify(withdrawn.structured)).toBe('ok')
    return { workerList, pmList, replied, withdrawn, first, second }
  }

  const lineFor = (text: string, label: string): string => {
    const found = text.split('\n').find((line) => line.startsWith(`  ${label} · `))
    if (found === undefined) throw new Error(`no line for ${label} in:\n${text}`)
    return found
  }

  it('🔴 list_tasks names each piece by its label — for the worker that holds it and the PM that gave it', async () => {
    const { workerList, pmList, first } = await theThreeReceipts()
    // ⚑ A given piece's label as `pieceCalled` makes it — asked of the product's own reader, and
    // at least two numbers deep, because a given piece sits under a root.
    expect(pieceNumbersOf(first.label)?.length).toBeGreaterThanOrEqual(2)
    // ⚑ the label, then the title, then the state — the compact list carries no brief tail
    const stalled = 'stalled (its turn ended with this work still open)'
    const idle = 'the conversation holding it is now idle'
    expect(lineFor(workerList.text, first.label)).toBe(
      `  ${first.label} · Migrate the schema · ${stalled} · ${idle}`,
    )
    expect(lineFor(pmList.text, first.label)).toBe(
      `  ${first.label} · Migrate the schema · ${stalled} · held by conversation ${first.label} · Migrate the schema · ${idle}`,
    )
    // the brief's first line is the full reply's, not the compact list's
    for (const said of [workerList.text, pmList.text]) {
      expect(lineFor(said, first.label)).not.toContain('migrate the schema')
    }
    for (const said of [workerList.text, pmList.text]) expect(said).not.toMatch(NO_BARE_NUMBER)
    // ⚑ control: the payload carries the label and the id — the spelling is the row's, not the text's
    const held = workerList.structured.you_hold as Record<string, unknown>[]
    expect(held.find((row) => row.piece === first.piece)?.label).toBe(first.label)
  })

  it('🔴 reply_to_parent’s receipt and withdraw_task’s open on the label', async () => {
    const { replied, withdrawn, first, second } = await theThreeReceipts()
    expect(replied.text).toMatch(new RegExp(`^${first.label} answered · `))
    expect(withdrawn.text).toMatch(new RegExp(`^${second.label} is taken back — `))
    for (const said of [replied.text, withdrawn.text]) expect(said).not.toMatch(NO_BARE_NUMBER)
    // ⚑ control: each payload carries the label and the id, for a model to act on
    expect(replied.structured).toMatchObject({ piece: first.piece, label: first.label })
    expect(withdrawn.structured).toMatchObject({ piece: second.piece, label: second.label })
  })

  it('⚑ the reader finds TWO planted spellings in two files, and a heading in neither (rule 12)', () => {
    const planted = new Map([
      ['a.ts', 'return `#${String(task.number)} answered · ${delivered}`'],
      ['b.ts', 'return `task ${outcome.number} is yours again`'],
    ])
    const found = [...planted].flatMap(([file, source]) =>
      spellingsIn(code(source)).map((line) => `${file} · ${line}`),
    )
    expect(found).toHaveLength(2)
    expect(new Set(found.map((one) => one.split(' · ')[0]))).toEqual(new Set(['a.ts', 'b.ts']))
    expect(spellingsIn("lines.push('# ' + title)")).toEqual([])
    expect(spellingsIn("heading: '## How you work',")).toEqual([])
  })
})
