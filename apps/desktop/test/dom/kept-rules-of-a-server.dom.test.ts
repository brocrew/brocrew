import { afterEach, expect, it, vi } from 'vitest'
import type { Component } from 'vue'
import KeptRules from '../../src/renderer/src/components/KeptRules.vue'
import { RULES_AFTER_THE_UPDATE, STILL_HOLDS } from '../../src/shared/kept-rule-words'
import type { KeptRuleRemoved, KeptRules as Kept } from '../../src/shared/runtime-ipc'
import { mount, unmountAll } from './harness'

/** Each server's kept rules, under its name in the one list. */

afterEach(unmountAll)

const FILE = '/home/lark/app/.claude/settings.local.json'
const NONE: Kept = { claude: [], codex: [], opencode: [] }
const ONE: Kept = {
  ...NONE,
  claude: [{ file: FILE, rules: [{ kept: 'Read', rule: { kind: 'tool', tool: 'Read' } }] }],
}
const SERVERS = [
  { id: 'c1', provider: 'claude', name: 'Build box' },
  { id: 'c2', provider: 'claude', name: 'Spare box' },
  { id: 'c3', provider: 'codex', name: 'Codex box' },
]

function aPage(
  read: (connectionId: string | undefined, time: number) => Promise<Kept>,
  removed: KeptRuleRemoved = { removed: true },
) {
  const times = new Map<string | undefined, number>()
  const remove = vi.fn(() => Promise.resolve(removed))
  ;(window as unknown as { api: unknown }).api = {
    runtime: {
      keptRules: (id?: string) => {
        times.set(id, (times.get(id) ?? 0) + 1)
        return read(id, times.get(id)!)
      },
      removeKeptRule: remove,
    },
  }
  const m = mount(
    KeptRules as Component,
    { providers: ['claude'], servers: SERVERS },
    { width: 900, height: 700 },
  )
  const places = () =>
    m.all('kept-rules-place').map((one) => one.innerText.replace(/\s+/g, ' ').trim())
  return { m, places, remove }
}

it('names this computer and each of the provider’s servers, and a server that is off holds up none', async () => {
  const { places } = aPage((id) =>
    id === 'c1'
      ? Promise.resolve(ONE)
      : id === 'c2'
        ? new Promise(() => {})
        : Promise.resolve(NONE),
  )
  await vi.waitFor(() =>
    expect(places()).toEqual([
      'This computer None kept.',
      `Build box ${FILE} every Read call Remove`,
      'Spare box Checking…',
    ]),
  )
})

it('says when a server’s older program can’t tell its rules yet, and why another can’t be read', async () => {
  const { places } = aPage((id) =>
    id === undefined
      ? Promise.resolve(NONE)
      : Promise.reject(new Error(id === 'c1' ? RULES_AFTER_THE_UPDATE : 'ssh: no route')),
  )
  await vi.waitFor(() =>
    expect(places().slice(1)).toEqual([
      `Build box ${RULES_AFTER_THE_UPDATE}`,
      'Spare box They could not be read just now: ssh: no route',
    ]),
  )
})

it('leaves a folded list folded when a server can’t be read', async () => {
  let fail: (error: Error) => void = () => {}
  const { m, places } = aPage((id) =>
    id === 'c1' ? new Promise((_, reject) => (fail = reject)) : Promise.resolve(NONE),
  )
  await vi.waitFor(() => expect(places()).toHaveLength(3))
  m.q('kept-rules-fold').click()
  fail(new Error('ssh: no route'))
  await vi.waitFor(() => expect(places()[1]).toContain('ssh: no route'))
  expect(m.q('kept-rules-fold').getAttribute('aria-expanded')).toBe('false')
  m.q('kept-rules-fold').click()
})

it('removes a rule on the server it is listed under', async () => {
  const { m, places, remove } = aPage((id, time) =>
    Promise.resolve(id === 'c1' && time === 1 ? ONE : NONE),
  )
  await vi.waitFor(() => expect(m.all('kept-rule-remove')).toHaveLength(1))
  m.q('kept-rule-remove').click()
  await vi.waitFor(() => expect(places()[1]).toBe('Build box None kept.'))
  expect(remove).toHaveBeenCalledExactlyOnceWith({
    provider: 'claude',
    file: FILE,
    kept: 'Read',
    connectionId: 'c1',
  })
})

it.each([
  ['the rule is gone', () => Promise.resolve(NONE), null],
  ['the rule is still there', () => Promise.resolve(ONE), 'Not removed: ssh: lost'],
  [
    'the list can’t be read',
    () => Promise.reject(new Error('ssh: lost')),
    "Couldn't confirm that the rule is gone.",
  ],
] as const)('a Remove without an answer reads the list again: %s', async (_, after, said) => {
  const { m } = aPage(
    (id, time) =>
      id !== 'c1' ? Promise.resolve(NONE) : time === 1 ? Promise.resolve(ONE) : after(),
    { removed: false, why: 'ssh: lost', unanswered: true },
  )
  await vi.waitFor(() => expect(m.all('kept-rule-remove')).toHaveLength(1))
  m.q('kept-rule-remove').click()
  await vi.waitFor(() =>
    said === null
      ? expect(m.all('kept-rule')).toHaveLength(0)
      : expect(m.q('kept-rules-server-refused').textContent?.trim()).toBe(said),
  )
  if (said === null) expect(m.all('kept-rules-server-refused')).toEqual([])
})

const MANY: Kept = {
  ...NONE,
  claude: [
    {
      file: FILE,
      rules: Array.from({ length: 40 }, (_, at) => ({
        kept: `Read(${String(at)})`,
        rule: { kind: 'tool', tool: `Read ${String(at)}` },
      })),
    },
  ],
}

it.each([
  ['this computer', undefined, 'kept-rules-still-holds'],
  ['a server', 'c1', 'kept-rules-server-still-holds'],
] as const)(
  'says in view that an agent at work can still use a rule removed on %s',
  async (_, at, line) => {
    const { m } = aPage((id) => Promise.resolve(id === at ? MANY : NONE), {
      removed: true,
      stillAtWork: true,
    })
    await vi.waitFor(() => expect(m.all('kept-rule-remove')).toHaveLength(40))
    expect(m.all(line)).toEqual([])
    m.host.style.cssText += '; height: 200px; overflow: auto'
    const last = m.all('kept-rule-remove').at(-1)!
    last.scrollIntoView({ block: 'end' })
    last.click()
    await vi.waitFor(() => {
      expect(m.q(line).textContent?.trim()).toBe(STILL_HOLDS)
      const said = m.q(line).getBoundingClientRect()
      const room = m.host.getBoundingClientRect()
      expect(said.top >= room.top - 1 && said.bottom <= room.bottom + 1).toBe(true)
    })
  },
)

it('says nothing more when nobody is left who could use the rule', async () => {
  const { m, places } = aPage((id, time) =>
    Promise.resolve(id === undefined && time === 1 ? ONE : NONE),
  )
  await vi.waitFor(() => expect(m.all('kept-rule-remove')).toHaveLength(1))
  m.q('kept-rule-remove').click()
  await vi.waitFor(() => expect(places()[0]).toBe('This computer None kept.'))
  expect(m.all('kept-rules-still-holds')).toEqual([])
})
