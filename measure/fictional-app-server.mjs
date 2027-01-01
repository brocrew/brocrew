import { appendFileSync } from 'node:fs'
import { createInterface } from 'node:readline'
import {
  completedTurn, threadStartResponse, turnCompletedNotification, turnStartedNotification,
  turnStartResponse,
} from './codex-protocol.ts'

const receipt = process.argv[2]
let thread = 'fictional-quit-thread'
let number = 0
let latest
const send = (value) => process.stdout.write(JSON.stringify(value) + '\n')
const response = (id, result) => send({ id, result })
const note = (method, params) => send({ method, params })

createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line)
  if (id === undefined) return
  if (method === 'initialize') return response(id, {
    userAgent: 'fixture/0.177.3', codexHome: process.env.CODEX_HOME,
    platformFamily: 'unix', platformOs: 'macos',
  })
  if (method === 'getAuthStatus')
    return response(id, { authMethod: 'chatgpt', authToken: null, requiresOpenaiAuth: false })
  if (method === 'account/read')
    return response(id, {
      account: { type: 'chatgpt', email: 'fixture@example.invalid', planType: 'pro' },
      requiresOpenaiAuth: false,
    })
  if (method === 'model/list') return response(id, {
    data: [{ id: 'gpt-5', model: 'gpt-5', displayName: 'Fictional Model', description: 'Local fixture',
      isDefault: true, hidden: false, upgrade: null, upgradeInfo: null, availabilityNux: null,
      supportedReasoningEfforts: [{ reasoningEffort: 'medium', description: 'Fixture' }],
      defaultReasoningEffort: 'medium', inputModalities: ['text'], supportsPersonality: false,
      modelSpecialty: null, multiAgentVersion: null, additionalSpeedTiers: [], serviceTiers: [],
      defaultServiceTier: null, availableAccessPrograms: null }], nextCursor: null,
  })
  if (method === 'hooks/list') return response(id, { data: [] })
  if (method === 'thread/start' || method === 'thread/resume') {
    thread = params?.threadId ?? thread
    return response(id, threadStartResponse(thread, params?.cwd, params?.approvalPolicy === 'never'
      ? { approvalPolicy: 'never', sandbox: { type: 'dangerFullAccess' } } : {}))
  }
  if (method === 'thread/read') return response(id, { thread: threadStartResponse(params?.threadId ?? thread, params?.cwd).thread })
  if (method === 'turn/start') {
    latest = `fictional-${++number}`
    // Only fictional messages named by the test are recorded.
    const texts = (params?.input ?? []).flatMap((entry) =>
      typeof entry?.text === 'string' && entry.text.includes('Fictional quit probe') ? [entry.text] : [])
    if (texts.length > 0)
      appendFileSync(receipt, JSON.stringify({ method, texts, at: Date.now() }) + '\n')
    response(id, turnStartResponse(latest))
    note('turn/started', turnStartedNotification(thread, latest))
    return
  }
  if (method === 'turn/interrupt' && latest) {
    response(id, {})
    note('turn/completed', turnCompletedNotification(thread, completedTurn(latest, { status: 'interrupted' })))
    return
  }
  if (method === 'turn/steer') {
    const texts = (params?.input ?? []).flatMap((entry) =>
      typeof entry?.text === 'string' && entry.text.includes('Fictional quit probe') ? [entry.text] : [])
    if (texts.length > 0)
      appendFileSync(receipt, JSON.stringify({ method, texts, at: Date.now() }) + '\n')
    return response(id, { turnId: latest })
  }
  response(id, {})
})
