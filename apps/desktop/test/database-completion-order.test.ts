import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, type AppDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore, type SessionStore } from '../src/main/db/session-store'
import {
  createDatabaseCompletionOrder,
  type DatabaseCompletionOrder,
} from '../src/main/database/frontend/completion-order'

const migrations = join(dirname(fileURLToPath(import.meta.url)), '../src/main/db/migrations')
const conversation = 'conversation'

function barrier() {
  let release!: () => void
  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })
  return { waiting, release }
}

interface Written {
  readonly ordinal: number
  readonly text: string
}

describe('one database frontend completion and publication order', () => {
  let database: AppDatabase
  let store: SessionStore
  let order: DatabaseCompletionOrder
  let owner: 'old' | 'new'
  let status: string
  let sent: { old: number[]; new: number[] }

  beforeEach(() => {
    database = openDatabase(':memory:')
    applyMigrations(database, migrations)
    store = createSessionStore(database, () => 1)
    store.create({
      id: conversation,
      provider: 'codex',
      cwd: '/fictional',
      approvalMode: 'ask',
      profileId: 'fictional-agent',
    })
    order = createDatabaseCompletionOrder()
    owner = 'old'
    status = 'before'
    sent = { old: [], new: [] }
  })

  afterEach(async () => {
    await order.seal()
    if (database.open) database.close()
  })

  function append(text: string): Written {
    const ordinal = store.nextOrdinal(conversation)
    store.append(conversation, ordinal, { type: 'assistant_message', text }, ordinal + 1)
    return { ordinal, text }
  }

  function receipt(text: string, acknowledgement = Promise.resolve()): Promise<Written> {
    return order.accept(
      async () => {
        const written = append(text)
        await acknowledgement
        return written
      },
      (outcome) => {
        if (outcome.status === 'fulfilled') {
          status = outcome.value.text
          sent[owner].push(outcome.value.ordinal)
        }
      },
    )
  }

  function history(): number[] {
    return store.events(conversation).map((one) => one.ordinal)
  }

  it('keeps app and provider receipts after a delayed history reply on the new sink', async () => {
    const reply = barrier()
    const reading = barrier()
    let attached: { history: number[]; status: string } | undefined
    const attachment = order.accept(
      async () => {
        const rows = history()
        reading.release()
        await reply.waiting
        return rows
      },
      (outcome) => {
        if (outcome.status === 'fulfilled') {
          attached = { history: outcome.value, status }
          owner = 'new'
        }
      },
    )
    await reading.waiting
    const app = receipt('app-originated row')
    const provider = receipt('provider-originated row')
    try {
      expect(history()).toEqual([])
      expect(sent).toEqual({ old: [], new: [] })
    } finally {
      reply.release()
    }
    await Promise.all([attachment, app, provider])
    expect(attached).toEqual({ history: [], status: 'before' })
    expect(history()).toEqual([0, 1])
    expect(sent).toEqual({ old: [], new: [0, 1] })
  })

  it('joins an earlier committed receipt and its live status before reading an attachment', async () => {
    const acknowledgement = barrier()
    const wrote = barrier()
    const writing = order.accept(
      async () => {
        const written = append('working')
        wrote.release()
        await acknowledgement.waiting
        return written
      },
      (outcome) => {
        if (outcome.status === 'fulfilled') {
          status = outcome.value.text
          sent[owner].push(outcome.value.ordinal)
        }
      },
    )
    await wrote.waiting
    let read = false
    let attached: { history: number[]; status: string } | undefined
    const attachment = order.accept(
      async () => {
        read = true
        return history()
      },
      (outcome) => {
        if (outcome.status === 'fulfilled') {
          attached = { history: outcome.value, status }
          owner = 'new'
        }
      },
    )
    try {
      expect(database.inTransaction).toBe(false)
      expect(history()).toEqual([0])
      expect(status).toBe('before')
      expect(read).toBe(false)
    } finally {
      acknowledgement.release()
    }
    await Promise.all([writing, attachment])
    expect(attached).toEqual({ history: [0], status: 'working' })
    expect(sent).toEqual({ old: [0], new: [] })
  })

  it('leaves the original sink on a failed history read and still admits the next receipt', async () => {
    const failure = new Error('history could not be read')
    const refused = order.accept(
      async () => {
        throw failure
      },
      (outcome) => {
        if (outcome.status === 'fulfilled') owner = 'new'
      },
    )
    const rejection = expect(refused).rejects.toBe(failure)
    const writing = receipt('still on its original sink')
    await Promise.all([rejection, writing])
    expect(owner).toBe('old')
    expect(sent).toEqual({ old: [0], new: [] })
  })

  it('applies a committed prefix before reporting a later native failure and advancing', async () => {
    database.exec(`CREATE TRIGGER fail_second_row BEFORE INSERT ON events
      WHEN NEW.session_id = 'conversation' AND NEW.ordinal = 1
      BEGIN SELECT RAISE(ABORT, 'fictional second write failure'); END`)
    const writing = order.accept(
      async () => {
        const prefix = append('committed prefix')
        try {
          append('must not be published')
        } catch (cause) {
          throw Object.assign(new Error('later write failed', { cause }), { committed: [prefix] })
        }
      },
      (outcome) => {
        if (outcome.status === 'rejected') {
          const prefix = (outcome.reason as { committed: readonly Written[] }).committed
          for (const one of prefix) sent[owner].push(one.ordinal)
        }
      },
    )
    const rejection = expect(writing).rejects.toThrow('later write failed')
    let afterFailure: { history: number[]; delivered: number[] } | undefined
    const reading = order.accept(
      async () => history(),
      (outcome) => {
        if (outcome.status === 'fulfilled')
          afterFailure = { history: outcome.value, delivered: [...sent.old] }
      },
    )
    await Promise.all([rejection, reading])
    expect(afterFailure).toEqual({ history: [0], delivered: [0] })
    expect(store.events(conversation).map((one) => one.event)).toEqual([
      { type: 'assistant_message', text: 'committed prefix' },
    ])
  })

  it('does not retry a committed write when its immediate application effect throws', async () => {
    const failure = new Error('application completion failed')
    const writing = order.accept(
      async () => append('one native write'),
      () => {
        throw failure
      },
    )
    const rejection = expect(writing).rejects.toBe(failure)
    const reading = order.accept(async () => history(), () => undefined)
    await rejection
    expect(await reading).toEqual([0])
    expect(store.events(conversation)).toHaveLength(1)
  })

  it('seals admission and waits for accepted effects before the real writer closes', async () => {
    const acknowledgement = barrier()
    const wrote = barrier()
    let applied = false
    const writing = order.accept(
      async () => {
        const written = append('final accepted write')
        wrote.release()
        await acknowledgement.waiting
        return written
      },
      (outcome) => {
        applied = outcome.status === 'fulfilled'
      },
    )
    await wrote.waiting
    const reading = order.accept(async () => history(), () => undefined)
    const sealed = order.seal()
    const closing = sealed.then(() => database.close())
    let ranLate = false
    const refused = order.accept(
      async () => {
        ranLate = true
        return append('not admitted')
      },
      () => undefined,
    )
    try {
      expect(order.seal()).toBe(sealed)
      await expect(refused).rejects.toThrow('the database is closing')
      expect(database.open).toBe(true)
      expect(database.inTransaction).toBe(false)
      expect(applied).toBe(false)
    } finally {
      acknowledgement.release()
    }
    await Promise.all([writing, reading, closing])
    expect(applied).toBe(true)
    expect(ranLate).toBe(false)
    expect(database.open).toBe(false)
  })

  it('lets a synchronous completion admit later work without waiting on itself', async () => {
    let followup: Promise<Written> | undefined
    const first = order.accept(
      async () => append('first'),
      (outcome) => {
        if (outcome.status === 'fulfilled') followup = receipt('follow-up')
      },
    )
    const second = receipt('already admitted second')
    await Promise.all([first, second])
    await order.drain()
    await followup
    expect(store.events(conversation).map((one) => one.event)).toEqual([
      { type: 'assistant_message', text: 'first' },
      { type: 'assistant_message', text: 'already admitted second' },
      { type: 'assistant_message', text: 'follow-up' },
    ])
  })

  it('retains the read owner cancellation reason and continues accepted writes', async () => {
    const acknowledgement = barrier()
    const wrote = barrier()
    const first = order.accept(
      async () => {
        const written = append('first')
        wrote.release()
        await acknowledgement.waiting
        return written
      },
      () => undefined,
    )
    await wrote.waiting
    const cancel = new AbortController()
    const failure = new Error('the requesting read was cancelled')
    let read = false
    const reading = order.accept(
      async () => {
        cancel.signal.throwIfAborted()
        read = true
        return history()
      },
      () => undefined,
    )
    const rejection = expect(reading).rejects.toBe(failure)
    const second = receipt('write after cancelled read')
    cancel.abort(failure)
    acknowledgement.release()
    await Promise.all([first, rejection, second])
    expect(read).toBe(false)
    expect(history()).toEqual([0, 1])
    expect(sent.old).toEqual([1])
  })

  it('keeps committed global effects when the requesting surface is gone before acknowledgement', async () => {
    const acknowledgement = barrier()
    const wrote = barrier()
    let alive = true
    const global: number[] = []
    const writing = order.accept(
      async () => {
        const written = append('durable even without its surface')
        wrote.release()
        await acknowledgement.waiting
        return written
      },
      (outcome) => {
        if (outcome.status === 'fulfilled') {
          global.push(outcome.value.ordinal)
          if (alive) sent[owner].push(outcome.value.ordinal)
        }
      },
    )
    await wrote.waiting
    alive = false
    acknowledgement.release()
    await writing
    expect(global).toEqual([0])
    expect(history()).toEqual([0])
    expect(sent).toEqual({ old: [], new: [] })
  })
})
