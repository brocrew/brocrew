import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { withMovedFiles } from '../lib/moved-state-files.mjs'
import * as upgradeRules from '../lib/upgrade-path.mjs'
import {
  buildLineage,
  contains,
  draftsKept,
  historyOf,
  keptTables,
  lineageFits,
  recordedLineage,
  recordedWith,
  registryKept,
  rowsPreserved,
  sessionsKept,
  sha256,
  makeEarlierMigrationFixture,
  stateFileNames,
  stateKept,
  transcriptsOf,
} from '../lib/upgrade-path.mjs'
import { copy, ROOT, runnerSource } from './upgrade-runner-source.mjs'

describe('the migrations a build carries', () => {
  const journal = {
    entries: [
      { idx: 0, when: 10, tag: 'a' },
      { idx: 1, when: 20, tag: 'b' },
    ],
  }
  const sql = {
    a: "CREATE TABLE a (\n  id text\n); INSERT INTO a VALUES ('fictional');\n",
    b: 'CREATE INDEX b ON a (id);',
  }
  const built = buildLineage(journal, (tag) => sql[tag])
  const crlf = (text) => sha256(text.replace(/\n/g, '\r\n'))

  it('are the journal’s, each with its SQL’s hash with either line ending, in order', () => {
    expect(built).toEqual([
      { createdAt: 10, hash: sha256(sql.a), lf: sha256(sql.a), crlf: crlf(sql.a) },
      { createdAt: 20, hash: sha256(sql.b), lf: sha256(sql.b), crlf: sha256(sql.b) },
    ])
    expect(() => buildLineage({ entries: [{ idx: 1, when: 1, tag: 'a' }] }, () => '')).toThrow(
      'out of order',
    )
    const fromCrlf = buildLineage(journal, (tag) => sql[tag].replace(/\n/g, '\r\n'))
    expect(fromCrlf.map(({ lf, crlf: other }) => [lf, other])).toEqual(
      built.map(({ lf, crlf: other }) => [lf, other]),
    )
  })

  it('fit a database that recorded them with either line ending, as the app’s start reads it', () => {
    const asLf = [
      { createdAt: 10, hash: sha256(sql.a) },
      { createdAt: 20, hash: sha256(sql.b) },
    ]
    const asCrlf = [{ createdAt: 10, hash: crlf(sql.a) }, asLf[1]]
    expect(lineageFits(asLf, built)).toBe(true)
    expect(lineageFits(asCrlf, built)).toBe(true)
    expect(lineageFits(asCrlf.slice(0, 1), built)).toBe(true)
    expect(recordedWith(asLf, built)).toEqual(['LF', 'either'])
    expect(recordedWith(asCrlf, built)).toEqual(['CRLF', 'either'])
  })

  it('do not fit a changed file, a moved time, or a migration the build does not carry', () => {
    const changed = [{ createdAt: 10, hash: sha256(`${sql.a} `) }]
    expect(lineageFits(changed, built)).toBe(false)
    expect(recordedWith(changed, built)).toEqual(['not this build’s'])
    expect(lineageFits([{ createdAt: 11, hash: sha256(sql.a) }], built)).toBe(false)
    const more = [...built, { createdAt: 30, hash: 'x' }].map(({ createdAt, hash }) => ({
      createdAt,
      hash,
    }))
    expect(lineageFits(more, built)).toBe(false)
    expect(recordedWith(more, built).at(-1)).toBe('not this build’s')
  })

  it('read the same way from the repository and from a database', () => {
    const real = JSON.parse(
      readFileSync(join(ROOT, 'apps/desktop/src/main/db/migrations/meta/_journal.json'), 'utf8'),
    )
    const lineage = buildLineage(real, (tag) =>
      readFileSync(join(ROOT, `apps/desktop/src/main/db/migrations/${tag}.sql`), 'utf8'),
    )
    expect(lineage.length).toBe(real.entries.length)
    const recorded = recordedLineage(
      lineage.map(({ createdAt, hash }) => ({ hash, created_at: String(createdAt) })),
    )
    expect(recorded).toEqual(lineage.map(({ createdAt, hash }) => ({ createdAt, hash })))
    expect(lineageFits(recorded, lineage)).toBe(true)
  })
  it('constructs the real earlier SQL prefix, preserving its rows when the next migration runs', () => {
    const db = new DatabaseSync(':memory:')
    try {
      expect(makeEarlierMigrationFixture(db, journal, (tag) => sql[tag])).toEqual([
        { hash: sha256(sql.a), createdAt: 10 },
      ])
      expect(db.prepare("SELECT name FROM sqlite_master WHERE name='b'").get()).toBeUndefined()
      db.exec(sql.b)
      expect(db.prepare('SELECT id FROM a').get().id).toBe('fictional')
    } finally {
      db.close()
    }
  })
})

describe('the state files a build copies', () => {
  it('are read from its registry, and include the drafts', () => {
    const source = readFileSync(join(ROOT, 'apps/desktop/src/main/recovery/state-files.ts'), 'utf8')
    const names = stateFileNames(source)
    expect(names).toContain('drafts.json')
    expect(names).not.toContain('resources')
    const later = "\nexport const UNRELATED = [{ name: 'resources' }]\n"
    expect(stateFileNames((source + later).replaceAll('\n', '\r\n'))).toEqual(names)
  })
})

describe('the rows the beta left', () => {
  const before = {
    provider_session: [{ id: 's1', status: 'idle', updated_at: 1, title: 'café ☕' }],
    events: [
      { id: 1, session_id: 's1', at: 100, payload: '{"text":"café ☕"}' },
      { id: 2, session_id: 's1', at: 101, payload: '{"text":"日本語"}' },
    ],
    raw_frame: [{ id: 1, session_id: 's1', bytes: new Uint8Array([1, 2, 3]) }],
  }
  const keys = { provider_session: ['id'], events: ['id'], raw_frame: ['id'] }

  it('are all there when nothing changed, and rows the candidate added are counted', () => {
    expect(rowsPreserved(before, copy(before))).toEqual({ lost: [], added: {} })
    const after = copy(before)
    after.events.push({ id: 3, session_id: 's1', at: 102, payload: '{}' })
    after.provider_session[0].status = 'closed'
    after.provider_session[0].updated_at = 9
    expect(rowsPreserved(before, after)).toEqual({ lost: [], added: { events: 1 } })
  })

  it('fail one changed byte, a moved timestamp and a changed title, naming the column', () => {
    const byte = copy(before)
    byte.raw_frame[0].bytes = new Uint8Array([1, 2, 4])
    expect(rowsPreserved(before, byte, undefined, keys).lost).toEqual([
      { table: 'raw_frame', row: '[1]', changed: ['bytes'] },
    ])
    const moved = copy(before)
    moved.events[0].at = 99
    expect(rowsPreserved(before, moved, undefined, keys).lost).toEqual([
      { table: 'events', row: '[1]', changed: ['at'] },
    ])
    const titled = copy(before)
    titled.provider_session[0].title = 'cafe'
    expect(rowsPreserved(before, titled, undefined, keys).lost).toEqual([
      { table: 'provider_session', row: '["s1"]', changed: ['title'] },
    ])
  })

  it('fail a lost row and a gone table', () => {
    const lost = copy(before)
    lost.events.pop()
    expect(rowsPreserved(before, lost, undefined, keys).lost).toEqual([
      { table: 'events', row: '[2]', gone: 'the row' },
    ])
    const gone = copy(before)
    delete gone.raw_frame
    expect(rowsPreserved(before, gone).lost).toEqual([{ table: 'raw_frame', gone: 'the table' }])
  })

  it('hold a candidate to every table but those a migration retires', () => {
    const gone = copy(before)
    delete gone.raw_frame
    expect(Object.keys(keptTables(before))).toEqual(['provider_session', 'events'])
    expect(rowsPreserved(keptTables(before), gone).lost).toEqual([])
    delete gone.events
    expect(rowsPreserved(keptTables(before), gone).lost).toEqual([
      { table: 'events', gone: 'the table' },
    ])
  })

  it('do not count a cache the newer build remade under its own name', () => {
    const before = {
      events: [{ id: 'e1' }],
      window_fold_checkpoint: [{ session_id: 's1', made_by: 'old' }],
    }
    const after = { events: [], window_fold_checkpoint: [{ session_id: 's1', made_by: 'new' }] }
    expect(rowsPreserved(keptTables(before), after).lost).toEqual([
      expect.objectContaining({ table: 'events' }),
    ])
  })

  it('let the derived question copies go with their tables, and nothing else', () => {
    const left = {
      ...copy(before),
      question_copy: [{ event_id: 1, passed_up_from: 'req_fictional', session_id: 's1' }],
      question_copy_progress: [{ id: 1, done: 1 }],
    }
    expect(rowsPreserved(keptTables(left), copy(before)).lost).toEqual([])
  })

  it('count a duplicated row once: two equal rows need two', () => {
    const twice = { notes: [{ text: 'same' }, { text: 'same' }] }
    expect(rowsPreserved(twice, { notes: [{ text: 'same' }] }).lost).toHaveLength(1)
  })

  it('with no column allowed to move, fail a moved status: the rule for the recovery copy', () => {
    const after = copy(before)
    after.provider_session[0].status = 'closed'
    expect(rowsPreserved(before, after, {}, keys).lost).toEqual([
      { table: 'provider_session', row: '["s1"]', changed: ['status'] },
    ])
  })
})

describe('standing-rule history gains an unknown author during an upgrade', () => {
  const legacy = { id: 'rules-lark-1', text: 'Keep reviews short', wrote_it: 'a-person' }
  const keys = { identity_instruction: ['id'] }
  const compare = (before, after) =>
    rowsPreserved(
      { identity_instruction: before },
      { identity_instruction: after },
      undefined,
      keys,
    )

  it('accepts only the null default added to legacy rows without masking changes', () => {
    expect(compare([legacy], [{ ...legacy, author: null }])).toEqual({ lost: [], added: {} })
    expect(compare([legacy], [{ ...legacy, author: null, text: 'Changed' }]).lost).toEqual([
      { table: 'identity_instruction', row: '["rules-lark-1"]', changed: ['text'] },
    ])
    expect(
      compare([legacy], [{ ...legacy, author: '{"profile":"wren","name":"Wren"}' }]).lost,
    ).toEqual([{ table: 'identity_instruction', row: '["rules-lark-1"]', changed: ['author'] }])
  })

  it('continues to compare an already recorded author and a missing author column exactly', () => {
    const recorded = { ...legacy, author: '{"profile":"wren","name":"Wren"}' }
    expect(compare([recorded], [{ ...recorded }]).lost).toEqual([])
    expect(compare([recorded], [{ ...recorded, author: null }]).lost).toEqual([
      { table: 'identity_instruction', row: '["rules-lark-1"]', changed: ['author'] },
    ])
    expect(compare([{ ...legacy, author: null }], [legacy]).lost).toEqual([
      { table: 'identity_instruction', row: '["rules-lark-1"]', changed: ['author'] },
    ])
    expect(compare([legacy], [{ ...legacy }]).lost).toEqual([])
  })
})

describe.each(['description', 'ssh_host'])(
  'a connection gains an empty %s during an upgrade',
  (column) => {
    const legacy = {
      id: 'claude:sign-in',
      provider: 'claude',
      name: 'subscription',
      auth_method: 'sign-in',
      enabled: 1,
    }
    const compare = (before, after) =>
      rowsPreserved({ provider_connection: before }, { provider_connection: after }, undefined, {
        provider_connection: ['id'],
      })

    it('accepts only the null default added to old rows, and still reports any other change', () => {
      expect(compare([legacy], [{ ...legacy, [column]: null }])).toEqual({ lost: [], added: {} })
      expect(compare([legacy], [{ ...legacy, [column]: null, name: 'Changed' }]).lost).toEqual([
        { table: 'provider_connection', row: '["claude:sign-in"]', changed: ['name'] },
      ])
      expect(compare([legacy], [{ ...legacy, [column]: 'A made-up note' }]).lost).toEqual([
        { table: 'provider_connection', row: '["claude:sign-in"]', changed: [column] },
      ])
    })

    it('continues to compare a recorded value and a missing column exactly', () => {
      const recorded = { ...legacy, [column]: 'A made-up note' }
      expect(compare([recorded], [{ ...recorded }]).lost).toEqual([])
      expect(compare([recorded], [{ ...recorded, [column]: null }]).lost).toEqual([
        { table: 'provider_connection', row: '["claude:sign-in"]', changed: [column] },
      ])
      expect(compare([{ ...legacy, [column]: null }], [legacy]).lost).toEqual([
        { table: 'provider_connection', row: '["claude:sign-in"]', changed: [column] },
      ])
      expect(compare([legacy], [{ ...legacy }]).lost).toEqual([])
    })
  },
)

describe('memory history gains an unknown restoration source during an upgrade', () => {
  const legacy = {
    id: 'memory-lark-1',
    act: 'removed',
    text_before: 'Kept',
    text_after: null,
    by: 'person',
  }
  const compare = (before, after) =>
    rowsPreserved(
      { identity_memory_amendment: before },
      { identity_memory_amendment: after },
      undefined,
      { identity_memory_amendment: ['id'] },
    )
  it('accepts the new null source only and still reports changed text, author or a fabricated source', () => {
    expect(compare([legacy], [{ ...legacy, source_id: null }])).toEqual({ lost: [], added: {} })
    for (const field of ['text_before', 'by', 'source_id'])
      expect(compare([legacy], [{ ...legacy, source_id: null, [field]: 'changed' }]).lost).toEqual([
        { table: 'identity_memory_amendment', row: '["memory-lark-1"]', changed: [field] },
      ])
    expect(
      rowsPreserved({ other: [legacy] }, { other: [{ ...legacy, source_id: null }] }).lost,
    ).not.toEqual([])
  })
  it('continues to compare recorded sources and a missing source column exactly', () => {
    const recorded = { ...legacy, source_id: 'memory-lark-0' }
    expect(compare([recorded], [{ ...recorded }]).lost).toEqual([])
    expect(compare([recorded], [{ ...recorded, source_id: null }]).lost).toEqual([
      { table: 'identity_memory_amendment', row: '["memory-lark-1"]', changed: ['source_id'] },
    ])
    expect(compare([{ ...legacy, source_id: null }], [legacy]).lost).toEqual([
      { table: 'identity_memory_amendment', row: '["memory-lark-1"]', changed: ['source_id'] },
    ])
    expect(compare([legacy], []).lost).not.toEqual([])
  })
  it('accepts only the legacy recovery defaults and reports invented or changed observations', () => {
    const defaults = {
      source_id: null,
      outcome: 'done',
      actual: null,
      settled_by: null,
      settled_at: null,
    }
    expect(compare([legacy], [{ ...legacy, ...defaults }]).lost).toEqual([])
    for (const field of ['outcome', 'actual', 'settled_by', 'settled_at']) {
      expect(compare([legacy], [{ ...legacy, ...defaults, [field]: 'fabricated' }]).lost).toEqual([
        { table: 'identity_memory_amendment', row: '["memory-lark-1"]', changed: [field] },
      ])
      const recorded = { ...legacy, ...defaults, [field]: 'recorded' }
      expect(compare([recorded], [{ ...legacy, ...defaults }]).lost).toEqual([
        { table: 'identity_memory_amendment', row: '["memory-lark-1"]', changed: [field] },
      ])
      const missing = { ...recorded }
      delete missing[field]
      expect(compare([recorded], [missing]).lost).toEqual([
        { table: 'identity_memory_amendment', row: '["memory-lark-1"]', changed: [field] },
      ])
    }
    expect(compare([legacy], []).lost).not.toEqual([])
    expect(
      rowsPreserved({ other: [legacy] }, { other: [{ ...legacy, ...defaults }] }).lost,
    ).not.toEqual([])
  })
})

describe('the rows the beta left, after its conversations carried on', () => {
  const ref = (sessionId) =>
    JSON.stringify({ provider: 'codex', sessionId, cwd: '/w', rotation: 0 })
  const before = {
    provider_session: [
      {
        id: 'a',
        status: 'idle',
        updated_at: 1,
        closed_by_the_quit_at: null,
        external_ref: ref('codex-a'),
        title: 'W1',
      },
      {
        id: 'b',
        status: 'idle',
        updated_at: 1,
        closed_by_the_quit_at: null,
        external_ref: ref('codex-b'),
        title: 'W2',
      },
    ],
    events: [{ id: 1, session_id: 'a' }],
  }
  const keys = { provider_session: ['id'], events: ['id'] }
  const history = [
    { conversation: 'a', codexSession: 'codex-a' },
    { conversation: 'b', codexSession: 'codex-b' },
  ]
  const carriedOn = () => {
    const after = copy(before)
    after.events.push({ id: 2, session_id: 'a' })
    Object.assign(after.provider_session[0], {
      status: 'closed',
      updated_at: 9,
      closed_by_the_quit_at: 9,
    })
    return after
  }

  it('are kept when only new rows came and a conversation’s own state moved', () => {
    const after = carriedOn()
    expect(rowsPreserved(before, after, undefined, keys)).toEqual({
      lost: [],
      added: { events: 1 },
    })
    expect(sessionsKept(history, after)).toEqual([])
  })

  it('are not kept when a row names another session, none, or changed a durable field', () => {
    const elsewhere = carriedOn()
    elsewhere.provider_session[1].external_ref = ref('codex-other')
    expect(rowsPreserved(before, elsewhere, undefined, keys).lost).toEqual([
      { table: 'provider_session', row: '["b"]', changed: ['external_ref'] },
    ])
    expect(sessionsKept(history, elsewhere)).toEqual([
      'b: its row no longer names the Codex session the beta recorded',
    ])
    const nowhere = carriedOn()
    nowhere.provider_session[1].external_ref = null
    expect(rowsPreserved(before, nowhere, undefined, keys).lost).toHaveLength(1)
    expect(sessionsKept(history, nowhere)).toHaveLength(1)
    const retitled = carriedOn()
    retitled.provider_session[1].title = 'something else'
    expect(rowsPreserved(before, retitled, undefined, keys).lost).toEqual([
      { table: 'provider_session', row: '["b"]', changed: ['title'] },
    ])
    expect(sessionsKept(history, { provider_session: [before.provider_session[0]] })).toEqual([
      'b: its row is gone',
    ])
  })
})

describe('the history the beta made', () => {
  const ref = (sessionId) => JSON.stringify({ provider: 'codex', sessionId, cwd: '/w' })
  const tables = {
    provider_session: [
      { id: 'a', external_ref: ref('codex-a') },
      { id: 'b', external_ref: ref('codex-b') },
    ],
    events: [
      { id: 1, session_id: 'a' },
      { id: 2, session_id: 'b' },
    ],
  }

  it('is each conversation’s own events and Codex session', () => {
    expect(historyOf(tables, ['a', 'b'])).toEqual([
      { conversation: 'a', events: 1, codexSession: 'codex-a' },
      { conversation: 'b', events: 1, codexSession: 'codex-b' },
    ])
  })

  it('is refused when one conversation has no events, though the other has many', () => {
    const onlyA = { ...tables, events: [tables.events[0], { id: 3, session_id: 'a' }] }
    expect(() => historyOf(onlyA, ['a', 'b'])).toThrow('no events for conversation b')
  })

  it('is refused with one conversation, a missing row or no Codex session', () => {
    expect(() => historyOf(tables, ['a'])).toThrow('fewer than two')
    expect(() => historyOf(tables, ['a', 'c'])).toThrow('no row for conversation c')
    const unnamed = copy(tables)
    unnamed.provider_session[1].external_ref = null
    expect(() => historyOf(unnamed, ['a', 'b'])).toThrow('names no Codex session')
  })

  it('has one transcript per conversation, by its Codex session, and ignores any other file', () => {
    const history = historyOf(tables, ['a', 'b'])
    const files = [
      'sessions/2026/10/07/rollout-2026-10-07T10-00-00-codex-a.jsonl',
      'sessions/2026/10/07/rollout-2026-10-07T10-01-00-codex-b.jsonl',
      'sessions/2026/10/07/rollout-2026-10-07T10-02-00-someone-else.jsonl',
    ]
    expect(transcriptsOf(history, files)).toEqual({ a: files[0], b: files[1] })
    expect(() => transcriptsOf(history, [files[0], files[2]])).toThrow(
      'Conversation b has 0 Codex transcripts',
    )
    expect(() =>
      transcriptsOf(history, [...files, 'sessions/archived/rollout-x-codex-a.jsonl']),
    ).toThrow('Conversation a has 2 Codex transcripts')
  })
})

describe('what a newer build may do to what an older one wrote', () => {
  it('may add, and may not drop or change', () => {
    const was = { version: 1, names: ['a', 'b'], set: { on: false } }
    expect(contains(copy(was), was)).toBe(true)
    expect(contains({ ...was, savedAt: 5, names: ['z', 'a', 'm', 'b'] }, was)).toBe(true)
    expect(contains({ ...was, names: ['a'] }, was)).toBe(false)
    expect(contains({ version: 1 }, was)).toBe(false)
    expect(contains({ ...was, version: 2 }, was)).toBe(false)
    expect(contains({ ...was, set: { on: true } }, was)).toBe(false)
  })

  it('may not reorder a list, nor make two of its items one', () => {
    expect(contains(['b', 'a'], ['a', 'b'])).toBe(false)
    expect(contains(['a'], ['a', 'a'])).toBe(false)
    expect(contains(['a', 'x', 'a'], ['a', 'a'])).toBe(true)
  })
})

describe('the drafts the beta left, as the app reads them', () => {
  const draft = { slot: 'new', text: 'café ☕', attached: [] }
  const was = { version: 1, drafts: [draft] }

  it('are kept when rewritten as they were, with new fields or a draft for another slot', () => {
    expect(draftsKept(was, copy(was))).toEqual([])
    const more = {
      version: 1,
      savedBy: 'a newer build',
      drafts: [
        { slot: 'session:s1', text: 'another', attached: [] },
        { ...draft, seenAt: 5 },
      ],
    }
    expect(draftsKept(was, more)).toEqual([])
  })

  it('are not kept behind a wrong first draft for the same slot: the app reads the first', () => {
    const shadowed = { version: 1, drafts: [{ ...draft, text: 'wrong' }, draft] }
    expect(draftsKept(was, shadowed)).toEqual([
      'it holds two drafts for new, and the app reads only the first',
      'the draft for new changed',
    ])
    expect(draftsKept(was, { version: 1, drafts: [draft, { ...draft, text: 'wrong' }] })).toEqual([
      'it holds two drafts for new, and the app reads only the first',
    ])
  })

  it('are not kept when one went, lost a word, lost an attached path, or the list went', () => {
    expect(draftsKept(was, { version: 1, drafts: [] })).toEqual(['the draft for new is gone'])
    expect(draftsKept(was, { version: 1, drafts: [{ ...draft, text: 'cafe' }] })).toEqual([
      'the draft for new changed',
    ])
    const attached = {
      version: 1,
      drafts: [{ ...draft, attached: [{ path: '/a', kind: 'file' }] }],
    }
    expect(draftsKept(attached, was)).toEqual(['the draft for new changed'])
    expect(draftsKept(was, { version: 1 })).toEqual(['it holds no list of drafts'])
    expect(draftsKept(was, { ...was, version: 2 })).toEqual(['its format version changed'])
  })
})

describe('the state files the beta left', () => {
  const names = ['drafts.json', 'workspace.json', 'archived.json']
  const drafts = { version: 1, drafts: [{ slot: 'new', text: 'café ☕', attached: [] }] }
  const before = {
    'drafts.json': Buffer.from(JSON.stringify(drafts)),
    'workspace.json': Buffer.from('{"name":"Fictional café lab"}'),
  }

  it('are kept when untouched, rewritten with all they said, or joined by a new one', () => {
    expect(stateKept(before, { ...before }, names)).toEqual({
      lost: [],
      rewritten: [],
      appeared: [],
    })
    const after = {
      'drafts.json': Buffer.from(JSON.stringify({ ...drafts, savedBy: 'a newer build' }, null, 2)),
      'workspace.json': Buffer.from('{"name":"Fictional café lab","renamedAt":5}'),
      'archived.json': Buffer.from('{"version":1,"archived":{}}'),
    }
    expect(stateKept(before, after, names)).toEqual({
      lost: [],
      rewritten: ['drafts.json', 'workspace.json'],
      appeared: ['archived.json'],
    })
  })

  it('are lost when one went, changed a word, or stopped being readable', () => {
    const gone = stateKept(before, { 'drafts.json': before['drafts.json'] }, names)
    expect(gone.lost).toEqual(['workspace.json: it is gone'])
    const renamed = { ...before, 'workspace.json': Buffer.from('{"name":"Default"}') }
    expect(stateKept(before, renamed, names).lost).toEqual([
      'workspace.json: it no longer says what the beta wrote',
    ])
    const unreadable = { ...before, 'drafts.json': Buffer.from('not json') }
    expect(stateKept(before, unreadable, names).lost).toEqual([
      'drafts.json: it no longer says what the beta wrote',
    ])
  })

  it('hold the drafts file to the drafts’ own rule, not to what it still contains', () => {
    const [draft] = drafts.drafts
    const shadowed = { version: 1, drafts: [{ ...draft, text: 'wrong' }, draft] }
    const after = { ...before, 'drafts.json': Buffer.from(JSON.stringify(shadowed)) }
    expect(stateKept(before, after, names).lost).toEqual([
      'drafts.json: it holds two drafts for new, and the app reads only the first; the draft for new changed',
    ])
  })
})

describe('a state file the candidate moved into its database', () => {
  const archived = { version: 1, archived: { a: { at: 5 } } }
  const before = { 'archived.json': Buffer.from(JSON.stringify(archived)) }
  const lostOf = (was, tables) => stateKept(was, withMovedFiles({}, tables), Object.keys(was)).lost

  it('is kept when its rows say all it said and the import is marked', () => {
    const tables = {
      imported_side_file: [{ name: 'archived.json' }],
      archived_conversation: [{ conversation_id: 'a', archived_at: 5 }],
    }
    expect(lostOf(before, tables)).toEqual([])
  })

  it('rebuilds provider usage in its rows’ order, with an empty list for a provider without one', () => {
    const usage = {
      readings: {
        claude: [
          { window: 'five_hour', usedPercent: 3, resetsAt: null, at: 2 },
          { window: 'seven_day', usedPercent: 40, resetsAt: 9, at: 2, account: 'a' },
        ],
        codex: [],
      },
      seen: { claude: [{ window: 'five_hour', first: 1, last: 2 }], codex: [] },
    }
    const row = { provider: 'claude', at: 2, resets_at: null, account: null }
    const tables = {
      imported_side_file: [{ name: 'provider-usage.json' }],
      provider_usage_reading: [
        { ...row, window: 'seven_day', position: 1, used_percent: 40, resets_at: 9, account: 'a' },
        { ...row, window: 'five_hour', position: 0, used_percent: 3 },
      ],
      provider_usage_window_seen: [
        { provider: 'claude', window: 'five_hour', position: 0, first: 1, last: 2 },
      ],
      provider_usage_read_on: [],
    }
    const was = { 'provider-usage.json': Buffer.from(JSON.stringify(usage)) }
    expect(lostOf(was, tables)).toEqual([])
  })

  it('rejects lost rows and reads native rows without an import receipt', () => {
    const marked = { imported_side_file: [{ name: 'archived.json' }], archived_conversation: [] }
    expect(lostOf(before, marked)).toEqual(['archived.json: it no longer says what the beta wrote'])
    const unmarked = { archived_conversation: [{ conversation_id: 'a', archived_at: 5 }] }
    expect(lostOf(before, unmarked)).toEqual([])
  })
})

describe('the computer’s list of workspaces', () => {
  const before = {
    version: 1,
    workspaces: [
      { path: '/data/desktop', lastOpenedAt: 10 },
      { path: '/other', lastOpenedAt: 5, note: 'unopened' },
    ],
  }

  it('is kept when only an opening time moved forward, or a workspace was added', () => {
    const after = copy(before)
    after.workspaces[0].lastOpenedAt = 99
    after.workspaces.push({ path: '/new', lastOpenedAt: 100 })
    expect(registryKept(before, after)).toEqual([])
  })

  it('is not kept when a workspace left it, changed, went back in time, or the list went', () => {
    const dropped = { ...before, workspaces: before.workspaces.slice(0, 1) }
    expect(registryKept(before, dropped)).toEqual(['/other: no longer listed'])
    const changed = copy(before)
    changed.workspaces[1].note = 'opened'
    expect(registryKept(before, changed)).toEqual(['/other: its row changed'])
    const earlier = copy(before)
    earlier.workspaces[0].lastOpenedAt = 1
    expect(registryKept(before, earlier)).toEqual([
      '/data/desktop: its last opening moved backwards',
    ])
    expect(registryKept(before, null)).toEqual(['the list of workspaces is gone or unreadable'])
    expect(registryKept(before, { ...before, version: 2 })).toEqual(['its format version changed'])
    expect(registryKept(null, before)).toEqual(['the beta left no list of workspaces'])
    const twice = { ...before, workspaces: [...before.workspaces, before.workspaces[1]] }
    expect(registryKept(before, twice)).toEqual(['/other: listed more than once'])
  })
})

describe('the workspace registry selected for an upgrade', () => {
  const root = join('/fictional', 'app-data')
  const workspace = join(root, 'desktop')
  const packaged = join(root, 'packaged-workspaces.json')
  const legacy = join(root, 'workspaces.json')
  const book = () => ({
    version: 1,
    workspaces: [
      { path: workspace, lastOpenedAt: 10 },
      { path: join(root, 'orchard'), lastOpenedAt: 5, note: 'kept' },
    ],
  })
  const readFrom = (files, seen) => (path) => {
    seen.push(path)
    return copy(files.get(path) ?? null)
  }

  it.each([
    ['packaged', 'packaged-workspaces.json'],
    ['legacy', 'workspaces.json'],
  ])('uses the declared %s launch contract', (contract, basename) => {
    expect(upgradeRules.workspaceRegistrySnapshot(root, contract, () => book()).basename).toBe(
      basename,
    )
  })

  it('refuses an unknown build contract instead of guessing from files', () => {
    expect(() => upgradeRules.workspaceRegistrySnapshot(root, 'guess', () => book())).toThrow(
      /contract/,
    )
  })

  it('keeps the packaged filename in step with the application launch contract', () => {
    const source = readFileSync(join(ROOT, 'apps/desktop/src/main/workspace-routing.ts'), 'utf8')
    const declared = /export const PACKAGED_WORKSPACE_LIST = '([^']+)'/.exec(source)?.[1]
    expect(declared).toBeTruthy()
    expect(upgradeRules.workspaceRegistrySnapshot(root, 'packaged', () => book()).basename).toBe(
      declared,
    )
  })

  it('reads only the packaged path and retains its name, path and nonempty baseline', () => {
    const seen = []
    const expected = book()
    const files = new Map([
      [packaged, expected],
      [legacy, { version: 1, workspaces: [{ path: '/wrong', lastOpenedAt: 99 }] }],
    ])
    const read = upgradeRules.workspaceRegistrySnapshot(root, 'packaged', readFrom(files, seen))
    expect(seen).toEqual([packaged])
    expect(read).toEqual({
      contract: 'packaged',
      basename: 'packaged-workspaces.json',
      path: packaged,
      value: expected,
    })
    expect(upgradeRules.workspaceRegistryBaseline(read, workspace)).toEqual([])
  })

  it('reads the legacy path only when that build contract explicitly selects it', () => {
    const seen = []
    const files = new Map([
      [packaged, { version: 1, workspaces: [] }],
      [legacy, book()],
    ])
    const read = upgradeRules.workspaceRegistrySnapshot(root, 'legacy', readFrom(files, seen))
    expect(seen).toEqual([legacy])
    expect(read.basename).toBe('workspaces.json')
    expect(upgradeRules.workspaceRegistryBaseline(read, workspace)).toEqual([])
  })

  it('does not let a healthy legacy file hide a missing packaged registry', () => {
    const seen = []
    const read = upgradeRules.workspaceRegistrySnapshot(
      root,
      'packaged',
      readFrom(new Map([[legacy, book()]]), seen),
    )
    expect(seen).toEqual([packaged])
    expect(read.value).toBeNull()
    expect(upgradeRules.workspaceRegistryBaseline(read, workspace)).not.toEqual([])
  })

  it('retains an unreadable selected path as failure evidence without trying another name', () => {
    const seen = []
    const read = upgradeRules.workspaceRegistrySnapshot(root, 'packaged', (path) => {
      seen.push(path)
      throw new Error('fixture read refused')
    })
    expect(seen).toEqual([packaged])
    expect(read.value).toEqual({ unreadable: true })
    expect(upgradeRules.workspaceRegistryBaseline(read, workspace)).not.toEqual([])
  })

  it.each([
    ['missing', null],
    ['unreadable', { unreadable: true }],
    ['invalid format', { version: 2, workspaces: [] }],
    ['empty', { version: 1, workspaces: [] }],
    ['no current workspace', { version: 1, workspaces: [{ path: '/other', lastOpenedAt: 1 }] }],
    ['invalid opening time', { version: 1, workspaces: [{ path: workspace, lastOpenedAt: null }] }],
  ])('refuses a %s baseline, so preservation cannot pass without measuring it', (_, value) => {
    const read = upgradeRules.workspaceRegistrySnapshot(root, 'packaged', () => value)
    expect(upgradeRules.workspaceRegistryBaseline(read, workspace)).not.toEqual([])
  })

  it('keeps both candidate readings on the selected path and still detects each planted loss', () => {
    const seen = []
    const files = new Map([[packaged, book()]])
    const read = () =>
      upgradeRules.workspaceRegistrySnapshot(root, 'packaged', readFrom(files, seen))
    const before = read()
    expect(upgradeRules.workspaceRegistryBaseline(before, workspace)).toEqual([])
    for (const stage of ['first start', 'second start']) {
      const after = read()
      expect(after.path, stage).toBe(before.path)
      expect(registryKept(before.value, after.value), stage).toEqual([])
    }
    expect(seen).toEqual([packaged, packaged, packaged])
    const dropped = book()
    dropped.workspaces.pop()
    const changed = book()
    changed.workspaces[1].note = 'changed'
    const backwards = book()
    backwards.workspaces[0].lastOpenedAt = 9
    for (const value of [null, { unreadable: true }, dropped, changed, backwards]) {
      files.set(packaged, value)
      expect(registryKept(before.value, read().value)).not.toEqual([])
    }
  })

  it('connects the runner to the explicit baseline contract and packaged candidate readings', () => {
    const source = runnerSource()
    expect(source).toContain("'beta-registry': { type: 'string', default: 'packaged' }")
    expect(source).toContain("besideTheFolder(args['beta-registry'])")
    expect(source).toContain("besideTheFolder('packaged')")
    expect(source).toMatch(/workspaceRegistrySnapshot\(appRoot, contract,/)
    expect(source).toMatch(/workspaceRegistryBaseline\(\s*besideBefore\.registry,/)
  })
})
