// A made-up codex app-server for the phone walk: every turn is answered with a line naming the
// person's words; words containing 'approve' first ask permission for a made-up command. What the
// app sends is logged, with the size and sha256 of any attached file it names.
import { appendFileSync, existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { join } from 'node:path'
const LOG = process.env.FAKE_LOG_DIR ? `${process.env.FAKE_LOG_DIR}/fake-codex.log` : '/dev/null'
const log = (line) => appendFileSync(LOG, `${new Date().toISOString()} pid=${process.pid} ${line}\n`)
const args = process.argv.slice(2)
log(`started args=${JSON.stringify(args)}`)
if (args.includes('--version')) { console.log('codex-cli 0.177.3'); process.exit(0) }
if (!args.includes('app-server')) { log('not app-server; exiting 0'); process.exit(0) }
const turn = (id) => ({ id, rootTurnId: null, items: [], itemsView: 'full', status: 'inProgress', error: null, startedAt: Math.floor(Date.now() / 1000), completedAt: null, durationMs: null })
const thread = (id, cwd) => ({ id, extra: null, sessionId: `sess_${id}`, forkedFromId: null, parentThreadId: null, name: null, preview: '', ephemeral: false, environments: null, section: null, sectionEnteredAt: null, projectId: null, historyMode: 'paginated', modelProvider: 'openai', model: null, reasoningEffort: null, createdAt: 1_700_000_000, updatedAt: 1_700_000_000, recencyAt: null, status: { type: 'idle' }, cwd, path: null, gitInfo: null, cliVersion: '0.177.3', originator: null, source: 'appServer', threadSource: null, turns: [], agentNickname: null, agentRole: null, canAcceptDirectInput: true, daybreakEnabled: null })
let threadId = `th_${process.pid}`
let roots = []
const front = (file) => {
  const text = readFileSync(file, 'utf8').split('\n')
  const out = {}
  if (text[0]?.trim() !== '---') return out
  for (const line of text.slice(1)) {
    if (line.trim() === '---') break
    const m = line.match(/^(name|description):\s*(.*)$/)
    if (m) out[m[1]] = m[2].trim().replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}
const skillsUnder = () => roots.flatMap((root) => {
  try {
    return readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory() && existsSync(join(root, d.name, 'SKILL.md'))).map((d) => {
      const path = join(root, d.name, 'SKILL.md'); const f = front(path)
      return { name: f.name ?? d.name, description: f.description ?? '', path, enabled: true }
    })
  } catch { return [] }
})
let turns = 0
const waiting = new Map()
let asks = 900
const wordsOf = (input) => {
  const all = (input ?? []).map((i) => i.text ?? i.path ?? '').join('\n')
  for (const path of new Set(all.match(/\/[^\n"']*?fictional-[a-z-]+\.txt/g) ?? [])) {
    try { log(`ATTACHED FILE read at the Mac: bytes=${statSync(path).size} sha256=${createHash('sha256').update(readFileSync(path)).digest('hex')} path=${path}`) } catch (e) { log(`ATTACHED FILE not readable ${path}: ${e.code}`) }
  }
  return all.split('\n').map((l) => l.trim()).find((l) => l.startsWith('Fictional')) ?? 'no fictional line'
}
const finish = (thread, id, text) => {
  send({ method: 'item/completed', params: { threadId: thread, turnId: id, completedAtMs: Date.now(), item: { type: 'agentMessage', id: `msg_${id}`, text, phase: 'final_answer', memoryCitation: null } } })
  send({ method: 'turn/completed', params: { threadId: thread, turn: { ...turn(id), status: 'completed', completedAt: Math.floor(Date.now() / 1000), durationMs: 100 } } })
  log(`TURN COMPLETED ${id}`)
}
const sandboxOf = (asked) => asked === 'danger-full-access' ? { type: 'dangerFullAccess' }
  : asked === 'read-only' ? { type: 'readOnly', access: { type: 'fullAccess' }, networkAccess: false }
  : { type: 'workspaceWrite', writableRoots: [], networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }
const send = (msg) => process.stdout.write(JSON.stringify(msg) + '\n')
const answer = (method, params) => {
  switch (method) {
    case 'initialize': return { userAgent: 'codex_cli_rs/0.177.3', codexHome: process.env.CODEX_HOME ?? '', platformFamily: 'unix', platformOs: 'macos' }
    case 'thread/start': case 'thread/resume': {
      const cwd = params?.cwd ?? process.cwd()
      if (method === 'thread/resume' && params?.threadId) threadId = params.threadId
      return { thread: thread(threadId, cwd), model: 'gpt-5', modelProvider: 'openai', serviceTier: null, disabledPluginIds: [], cwd, runtimeWorkspaceRoots: [], instructionSources: [], approvalPolicy: params?.approvalPolicy ?? 'on-request', approvalsReviewer: 'user', sandbox: sandboxOf(params?.sandbox), activePermissionProfile: null, reasoningEffort: null, multiAgentMode: 'explicitRequestOnly' }
    }
    case 'turn/start': {
      const t = turn(`tn_${process.pid}_${++turns}`)
      const thread = params?.threadId ?? threadId
      const words = wordsOf(params?.input)
      log(`TURN INPUT ${t.id} words=${JSON.stringify(words)}`)
      setTimeout(() => send({ method: 'turn/started', params: { threadId: thread, turn: t } }), 20)
      if (/approve/i.test(words)) {
        const ask = ++asks
        waiting.set(ask, { thread, id: t.id, words })
        setTimeout(() => { send({ id: ask, method: 'item/commandExecution/requestApproval', params: { threadId: thread, turnId: t.id, itemId: `cmd_${t.id}`, command: 'echo fictional-approval', cwd: process.cwd(), reason: 'Fictional approval for the phone walk', startedAtMs: Date.now() } }); log(`ASKED permission id=${ask}`) }, 300)
      } else setTimeout(() => finish(thread, t.id, `Fictional reply to: ${words}`), /slow/i.test(words) ? 20_000 : 600)
      return { turn: t }
    }
    case 'skills/extraRoots/set': roots = params?.extraRoots ?? []; return {}
    case 'skills/list': return { data: (params?.cwds ?? []).map((cwd) => ({ cwd, skills: skillsUnder(), errors: [] })) }
    case 'hooks/list': case 'thread/backgroundTerminals/list': return { data: [] }
    case 'mcpServerStatus/list': return { data: [], nextCursor: null }
    case 'model/list': return { data: [{ id: 'gpt-fictional', model: 'gpt-fictional', upgrade: null, upgradeInfo: null, availabilityNux: null, displayName: 'GPT Fictional', description: 'A made-up model', modelSpecialty: null, hidden: false, supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: 'Medium' }], defaultReasoningEffort: 'medium', inputModalities: ['text'], supportsPersonality: false, multiAgentVersion: null, additionalSpeedTiers: [], serviceTiers: [], defaultServiceTier: null, availableAccessPrograms: null, isDefault: true }], nextCursor: null }
    case 'account/read': return { account: { type: 'apiKey' }, requiresOpenaiAuth: false }
    case 'getAuthStatus': return { authMethod: 'apikey', authToken: null, requiresOpenaiAuth: false }
    case 'account/login/start': return { type: 'apiKey' }
    default: return {}
  }
}
let buffer = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', (chunk) => {
  buffer += chunk
  let at
  while ((at = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, at); buffer = buffer.slice(at + 1)
    if (!line.trim()) continue
    let msg
    try { msg = JSON.parse(line) } catch { log(`unparsed ${line.slice(0, 120)}`); continue }
    if (msg.method !== undefined && msg.id !== undefined) {
      log(`request ${msg.method}${msg.method === 'thread/start' ? ' ' + JSON.stringify({ approvalPolicy: msg.params?.approvalPolicy, sandbox: msg.params?.sandbox }) : ''}`)
      send({ id: msg.id, result: answer(msg.method, msg.params) })
    } else if (msg.method !== undefined) log(`notification ${msg.method}`)
    else {
      log(`response id=${msg.id} ${JSON.stringify(msg.result ?? msg.error)}`)
      const asked = waiting.get(msg.id)
      if (asked) { waiting.delete(msg.id); finish(asked.thread, asked.id, `Fictional approval answered: ${msg.result?.decision}`) }
    }
  }
})
process.stdin.on('end', () => log('stdin closed; staying up'))
process.on('SIGTERM', () => { log('SIGTERM; exiting'); process.exit(0) })
setInterval(() => {}, 60_000)
