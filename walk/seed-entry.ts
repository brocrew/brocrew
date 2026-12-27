// Four made-up conversations: one with a long to-do, a long task and a small transcript; the one that
// gave the task; an empty one; and one with file changes and a row nobody can read.
import { openDatabase } from '../src/main/db/connection'
import { applyMigrations } from '../src/main/db/migrate'
import { createSessionStore } from '../src/main/db/session-store'
const [file, migrations, cwd] = process.argv.slice(2)
const db = openDatabase(file!, { fileMustExist: true })
applyMigrations(db, migrations!)
let clock = Date.now() - 3_600_000
const store = createSessionStore(db, () => clock)
const insert = db.prepare('INSERT INTO events (id, session_id, generation, ordinal, type, payload, created_at) VALUES (?, ?, 0, ?, ?, ?, ?)')
const row = (id: string, payload: Record<string, unknown> & { type: string }) => {
  const ordinal = store.nextOrdinal(id); clock += 1000
  insert.run(`${id}-${ordinal}`, id, ordinal, payload.type, JSON.stringify(payload), clock)
}
const turn = db.prepare("INSERT INTO turn (id, session_id, generation, ordinal, prompt, opened_at, closed_at, end_reason) VALUES (?, ?, 0, 0, ?, ?, ?, 'completed')")
const LONG = 'Check the bakery’s opening hours on the landing page against the shop’s own sign. '.repeat(12).trim()
const IDS = { giver: 'made-up-giver', baker: 'made-up-baker', quiet: 'made-up-quiet', editor: 'made-up-editor', cook: 'made-up-cook' }
const TITLES: Record<string, string> = { giver: 'Bakery website', baker: 'Landing page', quiet: 'Shop photos', editor: 'Recipe pages', cook: 'Order list' }
if (process.env.TORN === '1') {
  clock = Date.now()
  for (const id of [IDS.baker]) { const o = store.nextOrdinal(id); insert.run(`${id}-${o}`, id, o, 'work_replied', '{not json at all', clock) }
  db.pragma('wal_checkpoint(TRUNCATE)'); db.close(); console.log('two rows nobody can read'); process.exit(0)
}
for (const [key, id] of Object.entries(IDS)) {
  store.create({ id, provider: 'codex', profileId: 'brobot', cwd: cwd!, approvalMode: 'ask', ...(key === 'baker' ? { parentSessionId: IDS.giver } : {}) } as never)
  store.ensurePersonalRoot(id, clock)
  store.titleConversation(id, store.nextOrdinal(id), { type: 'titled', title: TITLES[key]!, author: { kind: 'person' } } as never, clock)
  row(id, { type: 'launched' })
  row(id, { type: 'user_turn', text: 'Please look at the bakery pages.', sent: 'Please look at the bakery pages.', humanInitiated: true })
  row(id, { type: 'assistant_message', text: 'I read the pages and wrote down what to change.', phase: 'final' })
  turn.run(`${id}-turn`, id, 'Please look at the bakery pages.', clock - 1000, clock)
  row(id, { type: 'turn', state: 'completed' })
}
const root = store.rootOf(IDS.giver)!
const number = store.numberUnder(root.piece)
const label = `${root.label}.${number}`
const given = { type: 'work_given' as const, piece: 'work_landing', label, parent: root.piece, givenBy: IDS.giver, title: 'Bakery landing page', brief: LONG, definitionOfDone: 'The page shows the right hours.' }
store.recordGive({ ...given, number, owner: IDS.baker, folder: null, inputs: [] } as never, store.nextOrdinal(IDS.baker), given as never, clock)
row(IDS.baker, { type: 'user_turn', text: LONG, sent: LONG, relayedFrom: IDS.giver, relayedFromProfile: 'brobot', piece: 'work_landing', label })
row(IDS.baker, { type: 'thinking', phase: 'complete', text: 'Compare the page with the sign first.' })
row(IDS.baker, { type: 'assistant_message', text: 'I will compare the two.' })
row(IDS.baker, { type: 'tool_call', id: 'call_1', name: 'Read', summary: 'pages/landing.md' })
row(IDS.baker, { type: 'tool_result', id: 'call_1', summary: 'Open 8 to 17', ok: true })
for (const [n, name, summary, ok] of [[2, 'Bash', 'ls pages', true], [3, 'Edit', 'pages/landing.md', true], [4, 'Bash', 'npm test', false], [5, 'mcp__brobot__search_past_work', 'opening hours', true], [6, 'Read', 'sign.md', true]] as const) {
  row(IDS.baker, { type: 'tool_call', id: `call_${n}`, name, summary }); row(IDS.baker, { type: 'tool_result', id: `call_${n}`, summary: ok ? 'Done' : 'Two tests failed', ok })
}
row(IDS.baker, { type: 'assistant_message', text: 'The hours differ on Saturday.' })
row(IDS.baker, { type: 'turn', state: 'completed' })
const JOBS = ['Opening hours', 'Bread prices', 'Cake photos', 'Holiday notice', 'Contact form', 'Map and parking', 'Allergy list', 'Order by phone', 'Weekend offers', 'Shop history', 'Job adverts', 'Newsletter words']
JOBS.forEach((title, at) => {
  const n = store.numberUnder(root.piece)
  const one = { type: 'work_given' as const, piece: `work_made_up_${at}`, label: `${root.label}.${n}`, parent: root.piece, givenBy: IDS.giver, title: `Bakery: ${title}`, brief: `Bakery work: ${title}.`, definitionOfDone: 'The bakery page says it, and the shop has read it.' }
  clock += 1000
  store.recordGive({ ...one, number: n, owner: at % 2 ? IDS.quiet : IDS.editor, folder: null, inputs: [] } as never, store.nextOrdinal(at % 2 ? IDS.quiet : IDS.editor), one as never, clock)
})
for (const [n, name] of ['Read', 'Grep', 'Read', 'Bash', 'Edit', 'mcp__brobot__search_past_work', 'Bash', 'Read', 'Edit', 'Edit', 'Bash', 'mcp__plugin-chrome__screenshot', 'Read', 'Bash'].entries()) {
  row(IDS.quiet, { type: 'tool_call', id: `many_${n}`, name, summary: `step ${n + 1}` }); row(IDS.quiet, { type: 'tool_result', id: `many_${n}`, summary: 'Done', ok: n !== 6 })
}
row(IDS.quiet, { type: 'assistant_message', text: 'The photos are in place.' }); row(IDS.quiet, { type: 'turn', state: 'completed' })
const requestId = 'req_made_up_todo'
row(IDS.baker, { type: 'question_asked', action: { files: [] }, requestId, piece: store.rootOf(IDS.baker)!.piece, label: store.rootOf(IDS.baker)!.label, prompt: LONG, questions: [{ id: 'answer', prompt: LONG, options: [{ label: 'Done' }, { label: 'Can’t do it' }], allowOther: true }] })
row(IDS.baker, { type: 'request_routed', requestId, to: 'a-person' })
row(IDS.editor, { type: 'plan_update', steps: [{ text: 'Read the recipe', status: 'done' }, { text: 'Change the flour', status: 'active' }], body: '# Bread\n\nUse *less* flour.' })
row(IDS.editor, { type: 'file_change', source: 'provider', changes: [{ path: 'recipes/bread.md', status: 'modified', added: 4, removed: 1, diff: '@@ -1,1 +1,4 @@\n-Flour\n+Flour\n+Water\n+Salt\n+Yeast' }] })
row(IDS.editor, { type: 'turn', state: 'completed' })
row(IDS.cook, { type: 'permission_request', id: 'req_made_up_build', kind: 'command', action: 'Bash', detail: 'npm run build', scope: { cwd: cwd!, paths: [], networkHosts: [], persistence: 'once', amendments: [], availableDecisions: ['allow', 'deny'], underDisclosed: false } })
row(IDS.cook, { type: 'user_decision', requestId: 'req_made_up_build', outcome: 'allow', by: { who: 'a-person' } })
row(IDS.cook, { type: 'unknown', provider: 'codex', category: 'unrecognized', label: 'madeUp', raw: { type: 'madeUp', text: null } })
row(IDS.cook, { type: 'command_summary', description: 'Counted the orders for Saturday, and compared them with the flour that is left. '.repeat(3) })
row(IDS.cook, { type: 'tool_call', id: 'toolu_wf', name: 'Workflow', summary: '{"script":"made up"}' })
row(IDS.cook, { type: 'workflow_run', taskId: 'wq1demo', toolUseId: 'toolu_wf', name: 'order-review', description: 'Two drafters, then a judge', phases: [{ index: 1, title: 'Draft' }, { index: 2, title: 'Judge' }], agents: [{ agentId: 'w1', label: 'drafter:one', phaseIndex: 1, state: 'done', tokens: 7718 }, { agentId: 'w2', label: 'drafter:two', phaseIndex: 1, state: 'done' }, { agentId: 'w3', label: 'judge', phaseIndex: 2, state: 'done' }], usage: { tokens: 30982, toolCalls: 4, ms: 20985 }, source: 'task_progress' })
row(IDS.cook, { type: 'turn', state: 'completed' })
const plain = store.rootOf(IDS.quiet)!
row(IDS.quiet, { type: 'question_asked', action: { files: [] }, requestId: 'req_made_up_photos', piece: plain.piece, label: plain.label, prompt: LONG, questions: [{ id: 'answer', prompt: LONG, options: [{ label: 'Done' }, { label: 'Can’t do it' }], allowOther: true }] })
row(IDS.quiet, { type: 'request_routed', requestId: 'req_made_up_photos', to: 'a-person' })
// Enough conversations that the menu's list scrolls.
if (process.env.MANY === '1') {
  const names = ['Opening hours', 'Bread prices', 'Cake photos', 'Holiday notice', 'Contact form', 'Map and parking', 'Allergy list', 'Order by phone', 'Weekend offers', 'Shop history', 'Job adverts', 'Newsletter words', 'Flour order', 'Window sign']
  names.forEach((name, at) => {
    const id = `made-up-more-${at}`
    store.create({ id, provider: 'codex', profileId: 'brobot', cwd: cwd!, approvalMode: 'ask' } as never)
    store.ensurePersonalRoot(id, clock)
    store.titleConversation(id, store.nextOrdinal(id), { type: 'titled', title: name, author: { kind: 'person' } } as never, clock)
    row(id, { type: 'launched' })
    row(id, { type: 'assistant_message', text: 'Done.', phase: 'final' })
    row(id, { type: 'turn', state: 'completed' })
  })
}
db.pragma('wal_checkpoint(TRUNCATE)')
db.close()
console.log('seeded', JSON.stringify({ IDS, label }))
