// The real desktop window, joined assistant receipts and a fictional provider login.
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

export async function joinedCases({ a, cy, say, pause, until, write, shot, show, conversation, newTag,
  steer, count, brought, lines, replacedElsewhere, release, out }) {
  const observed = []
  const waitFor = async (label, predicate, ms = 65000) => {
    if (!await until(predicate, ms)) throw new Error(`Timed out: ${label}`)
  }
  const api = (name, args) => a.page.evaluate(([name, args]) =>
    window.api.runtime[name](...(args === undefined ? [] : [args])), [name, args])
  const history = async (id) => (await api('latestHistory', { sessionId: id })).entries.map(({ event }) => event)
  const noticeKind = 'what-was-passed-on-was-answered'
  const notices = async (id) => (await history(id)).filter((event) => event.type === 'user_turn')
    .flatMap((event) => event.parts ?? [event]).filter((part) => part.appNotice === noticeKind)
  const userWords = async (id, text) => (await history(id)).filter((event) => event.type === 'user_turn' &&
    event.text?.includes(text) && !event.appNotice).length
  const receipts = (tag) => count(`RECEIPT ${tag}`)
  const carried = (tag) => lines('standin.log').filter((line) => line.includes(` ANSWERED CARRY ${tag} `)).length
  const pop = a.page.locator('[data-cy="assistant"]:visible')
  const button = cy(a, 'assistant-button').first()
  const sendFromAssistant = async (words) => {
    if (!await pop.isVisible()) await button.click({ timeout: 15000 })
    const field = pop.locator('[data-cy="prompt-input"]')
    await field.fill(words, { timeout: 15000 })
    await field.press(process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter')
  }
  const hides = async () => {
    if (await pop.isVisible()) {
      await pop.locator('[data-cy="assistant-close"]').click()
      await pop.waitFor({ state: 'hidden', timeout: 5000 })
    }
  }
  const passOn = (id, message) =>
    sendFromAssistant(`CALL write_for_person ${JSON.stringify({ to: id, message })}`)
  const isPaused = async () => await cy(a, 'pause').first().getAttribute('aria-pressed') === 'true'
  const togglePause = async (on) => {
    const control = cy(a, 'pause').first()
    await control.click()
    if (on) await control.click()
    await waitFor(on ? 'the app is paused' : 'the app has resumed', async () => await isPaused() === on, 15000)
  }
  const caseOf = async (name, run) => {
    say(`CASE ${name}`)
    try {
      await run()
      say(`PASS ${name}`)
      observed.push({ name, result: 'pass' })
    } catch (error) {
      say(`FAILED ${name}: ${error.message}`)
      observed.push({ name, result: 'fail', detail: error.message })
      await shot(a, `failed-${name}`)
    } finally {
      steer('hold-target', '')
      release()
      if (await isPaused().catch(() => false)) await togglePause(false).catch(() => {})
      await hides().catch(() => {})
    }
  }

  await caseOf('a-refused-sign-in-recovers-the-assistant-turn-once', async () => {
    const tag = newTag()
    steer('hold', tag)
    await sendFromAssistant(`The harbour has a new report. Please do ${tag}.`)
    await waitFor('the assistant reached the stand-in', () => count(`HELD ORDINARY ${tag}`) > 0)
    const assistant = (await api('assistant')).conversation
    assert.ok(assistant, 'the assistant exists')
    replacedElsewhere()
    release()
    await waitFor('the assistant question continues after the refused login', () => carried(tag) > 0)
    const pane = pop.locator('[data-cy="assistant-answer"]')
    await pane.getByText(`I carried on with ${tag}`, { exact: false }).waitFor({ timeout: 40000 })
    await pause(1800)
    assert.equal(await userWords(assistant, `Please do ${tag}.`), 1, 'the person’s words appear once')
    assert.equal(carried(tag), 1, 'the retry produced one completed answer')
    await shot(a, 'assistant-after-login-returns')
    await hides()
    await show(a, assistant)
    const transcript = await cy(a, 'transcript').first().innerText()
    say(`Visible after sign-in: ${transcript.replace(/\s+/g, ' ').slice(-500)}`)
    await shot(a, 'assistant-full-conversation-after-login')
  })

  await caseOf('pause-and-resume-carry-the-assistant-work-and-waiting-message-once', async () => {
    const id = await conversation(a)
    const assistant = (await api('assistant')).conversation
    assert.ok(assistant, 'the assistant exists before it passes on the work')
    const previousNotices = (await notices(assistant)).length
    const tag = newTag()
    const forwarded = `Please review the fictional harbour plan ${tag}.`
    steer('hold-target', tag)
    await passOn(id, forwarded)
    await waitFor('the target is working on the passed-on message', async () =>
      count(`HELD ORDINARY ${tag}`) > 0 && await userWords(id, forwarded) === 1)
    await hides()
    await show(a, id)
    await togglePause(true)
    const waitingTag = newTag()
    const waiting = `Please read the tide table ${waitingTag}.`
    await write(a, waiting)
    await waitFor('the person sees their waiting words', async () =>
      (await a.page.locator('body').innerText()).includes(waiting), 15000)
    assert.equal(brought(waitingTag), 0, 'nothing sent the waiting words during Pause')
    await shot(a, 'assistant-work-and-person-message-paused')
    replacedElsewhere()
    steer('hold-target', '')
    release()
    await waitFor('the stand-in refused the expired login', () => lines('standin.log')
      .some((line) => line.includes(' REFUSED ') && line.includes(`ORDINARY ${tag}`)), 50000)
    await pause(1500)
    assert.equal(brought(waitingTag), 0, 'the waiting message still has not gone')
    assert.equal(receipts(tag), 0, 'no result was handed back during Pause')
    assert.equal((await notices(assistant)).length, previousNotices, 'the assistant has no new completion during Pause')
    const carryRequests = () => lines('standin.log').filter((line) => line.includes(' ASKED CARRY ') &&
      (/ new=(\S*)/.exec(line)?.[1] ?? '').split('+').includes(waitingTag))
    try {
      await togglePause(false)
      await waitFor('the queued words reach the model with the cut-work note', () => carryRequests().length > 0, 85000)
      await waitFor('the carried answer finishes', () => carried(tag) > 0 || carried(waitingTag) > 0, 65000)
      // This is the only work sent by the assistant in the fixture. The replacement answer
      // can name the later queued message’s tag, so count the fresh app completion itself.
      await waitFor('the completion is in the assistant’s transcript', async () =>
        (await notices(assistant)).length > previousNotices, 65000)
      await pause(1800)
      assert.equal(await userWords(id, forwarded), 1, 'the sent request appears once')
      assert.equal(await userWords(id, waiting), 1, 'the waiting message appears once')
      assert.equal((await notices(assistant)).length - previousNotices, 1, 'the assistant has one final receipt')
      await shot(a, 'target-after-resume')
      await show(a, assistant)
      await shot(a, 'assistant-receipt-after-resume')
    } finally {
      const endings = (await notices(assistant).catch(() => [])).slice(previousNotices)
      const receipt = {
        forwardedTag: tag, waitingTag, previousNotices, carryRequests: carryRequests(),
        forwardedCount: await userWords(id, forwarded).catch(() => null),
        waitingCount: await userWords(id, waiting).catch(() => null),
        endings: endings.map(({ appNotice, relayedFrom, text }) => ({ appNotice, relayedFrom, text })),
      }
      writeFileSync(join(out, 'pause-receipt.json'), JSON.stringify(receipt, null, 2) + '\n')
    }
  })

  writeFileSync(join(out, 'results.json'), JSON.stringify(observed, null, 2) + '\n')
  return observed.every(({ result }) => result === 'pass') ? 0 : 1
}
