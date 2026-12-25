// The data an update check makes through the old build's own window, and what the new build's window
// shows of it. Node built-ins only.
import {
  SCRIPTED_MODEL,
  saveRehearsalCodexKey,
  press,
  sleep,
  until,
} from './update-rehearsal-app.mjs'

/** The words A types into the launcher and leaves unsent: B must give them back. */
export const THE_DRAFT = 'An unsent draft the update must keep: résumé, “quotes” and 漢字.'

/** A conversation's rows, through the window, as the person's own view of it. */
const historyOf = (cdp, id) =>
  cdp.evaluate(
    `return await window.api.runtime.latestHistory({ sessionId: ${JSON.stringify(id)} }).catch((e) => ({ error: String(e) }))`,
  )
const typesIn = (history) => (history?.entries ?? []).map((entry) => String(entry.event?.type))

/** Wait for a conversation to show `count` answers from the model. */
const answered = (cdp, id, count, ms) =>
  until(
    async () =>
      typesIn(await historyOf(cdp, id)).filter((type) => type === 'assistant_message').length >=
      count,
    ms,
    1_000,
  )

/** Send a message in a conversation through the window's bridge; throws if it was refused. */
async function send(cdp, id, text) {
  const sent = await cdp.evaluate(
    `return await window.api.runtime.send({ sessionId: ${JSON.stringify(id)}, text: ${JSON.stringify(text)} }).then(() => 'sent').catch((e) => 'ERROR: ' + String(e))`,
  )
  if (sent !== 'sent') throw new Error(`the message was refused: ${String(sent)}`)
}

/**
 * A Codex conversation, started through the window's bridge. It names the sign-in connection unless
 * `connectionId` says another: the Mac upgrade test saves only a key, so it names the key's.
 */
export async function aConversation(
  cdp,
  { answerARefusal = false, connectionId = 'codex:sign-in' } = {},
) {
  const options = {
    provider: 'codex',
    connectionId,
    model: SCRIPTED_MODEL,
    approvalMode: 'auto',
    ...(answerARefusal ? { answerARefusal: true } : {}),
  }
  const created = await cdp.evaluate(
    `return await window.api.runtime.createSession(${JSON.stringify(options)}).catch((e) => ${JSON.stringify(answerARefusal)} ? ({refused:{said:typeof e?.message === 'string' ? e.message : String(e)}}) : 'ERROR: ' + String(e))`,
  )
  if (answerARefusal && created?.refused) {
    const error = new Error('The fixture conversation was refused.')
    error.refusal = created.refused
    throw error
  }
  if (typeof created?.sessionId !== 'string' || created.sessionId.length === 0) {
    throw new Error(`no conversation: ${typeof created === 'string' ? created : 'no session id'}`)
  }
  if (created.provider !== 'codex' || created.settings?.model !== SCRIPTED_MODEL) {
    throw new Error('the conversation did not start on the configured local model')
  }
  return created.sessionId
}

/**
 * A makes its own data, through its window: a fake Codex key, an unsent draft typed into the launcher
 * as a person types it, and two conversations, each answered once by the scripted model. ⚑ The draft
 * is typed, not saved through the bridge: the window's own book is what it writes at quit.
 */
export async function makeData(cdp, { say, connectionId }) {
  // A fresh workspace opens Providers once its launch check has read the providers, and that opens
  // over whatever was pressed before it. So the window is let to get there first, as a person lets it.
  await until(
    () => cdp.evaluate(`return document.querySelector('[data-cy="providers-screen"]') !== null`),
    90_000,
    500,
  )
  await saveRehearsalCodexKey(cdp)
  say('the fictional Codex key is saved and usable')
  await press(cdp, '[data-cy="new-conversation"]')
  const input = '[data-cy="prompt-input"]'
  if (
    !(await until(
      () => cdp.evaluate(`return document.querySelector('${input}') !== null`),
      60_000,
      500,
    ))
  ) {
    // What the window shows instead, so a check that stops here says why.
    const shown = await cdp
      .evaluate(
        `return JSON.stringify({ cy: [...new Set([...document.querySelectorAll('[data-cy]')].map((one) => one.getAttribute('data-cy')))].slice(0, 60), text: document.body.innerText.replace(/\\s+/g, ' ').slice(0, 600) })`,
      )
      .catch((error) => `could not be read: ${String(error)}`)
    throw new Error(
      `the launcher shows no message box to type a draft into; the window shows ${shown}`,
    )
  }
  await press(cdp, input)
  await cdp.send('Input.insertText', { text: THE_DRAFT })
  say('a draft is typed into the launcher, and left unsent')
  const conversations = []
  for (const words of [
    'The first conversation before the update',
    'The second one, with “quotes” and ü',
  ]) {
    const id = await aConversation(cdp, { connectionId })
    await send(cdp, id, words)
    if (!(await answered(cdp, id, 1, 180_000)))
      throw new Error(`the scripted model never answered ${id}`)
    conversations.push(id)
    say(`conversation ${id} was answered by the scripted model`)
  }
  // ⚑ The window saves a draft shortly after it changes; the quit hands its book over once more.
  await sleep(3_000)
  return { draft: { slot: 'new', text: THE_DRAFT }, conversations }
}

/**
 * What B shows of what A made, through its window, before anything is sent: each conversation's
 * rows, the draft, and no question the person must answer first.
 */
export async function whatBShows(cdp, made, rowsBefore) {
  const problems = []
  // ⚑ A question is a window or a dialog the person must answer before going on: the recovery
  // window, or a modal in the ordinary one. A menu or a picker that waits to be opened is neither.
  const windows = (await cdp.targets()).map((one) => String(one.url))
  if (windows.some((url) => url.endsWith('/recovery.html'))) {
    problems.push('the recovery window is open')
  }
  const asking = await cdp.evaluate(`
    return [...document.querySelectorAll('[aria-modal="true"], [role="alertdialog"], dialog[open]')]
      .filter((one) => one.getClientRects().length > 0)
      .map((one) => one.getAttribute('aria-label') ?? one.getAttribute('data-cy') ?? one.textContent.slice(0, 80))`)
  if (asking.length > 0)
    problems.push(`the window asks the person something: ${JSON.stringify(asking)}`)
  for (const id of made.conversations) {
    const history = await historyOf(cdp, id)
    if (history?.error) problems.push(`B cannot read ${id}: ${history.error}`)
    const rows = (history?.entries ?? []).map(
      (entry) => `${String(entry.ordinal)}:${String(entry.event?.type)}`,
    )
    const lost = (rowsBefore[id] ?? []).filter((row) => !rows.includes(row))
    if (lost.length > 0) problems.push(`${id} lost rows ${lost.join(', ')}`)
  }
  const drafts = await cdp.evaluate('return await window.api.savedDrafts()')
  const kept = (drafts?.drafts ?? []).some(
    (one) => one.slot === made.draft.slot && one.text === made.draft.text,
  )
  if (!kept) problems.push(`the draft is not kept: ${JSON.stringify(drafts)}`)
  return problems
}

/** Each conversation's rows as the window shows them: ordinal and type. */
export async function rowsShown(cdp, ids) {
  const rows = {}
  for (const id of ids) {
    rows[id] = ((await historyOf(cdp, id))?.entries ?? []).map(
      (entry) => `${String(entry.ordinal)}:${String(entry.event?.type)}`,
    )
  }
  return rows
}

/**
 * A conversation A made goes on in B: a message sent, and the scripted model's answer shown.
 * ⚑ The last step of a lane: on the Mac, B opens a key that A sealed, which the system may hold.
 */
export async function goesOn(cdp, id, ms = 180_000) {
  const before = typesIn(await historyOf(cdp, id)).filter(
    (type) => type === 'assistant_message',
  ).length
  const started = Date.now()
  await send(cdp, id, 'Still here after the update?')
  const done = await answered(cdp, id, before + 1, ms)
  return { answered: Boolean(done), seconds: Math.round((Date.now() - started) / 1000) }
}
