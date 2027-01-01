import { execFileSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cy, desktopPid, note, out, page, quit, shot, sleep, start } from './desktop.mjs'
import { verifyVersion } from './release-checks.mjs'

const guest = (command) => execFileSync('ssh', [
  '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ControlMaster=no', '-o',
  'ControlPath=none', 'garden-server', command,
], { encoding: 'utf8', timeout: 16000, maxBuffer: 262144 }).trim()

const modelReceipt = () => guest('tail -n 120 "$HOME/model.log"')
const answerFor = (prompt) => cy('transcript').getByText(/Answer \d+\. I see/).filter({ hasText: prompt })
const send = () => cy('send-prompt')

function requireCheck(value, message) {
  if (!value) throw new Error(message)
}

function save(name, data) {
  writeFileSync(join(out, name + '.json'), JSON.stringify(data, null, 2) + '\n')
}

function outsideBroCrew(tag) {
  const start = Date.now()
  try {
    const command = guest("printf 'plain-ssh\\n'; date -u +%s%3N")
    const stopped = Date.now()
    const [marker, stamp] = command.split('\n')
    requireCheck(marker === 'plain-ssh' && /^\d{13}$/.test(stamp), 'The plain SSH command did not return its receipt.')
    const record = { elapsedMs: stopped - start, start, stopped, guestEpochMs: Number(stamp) }
    save(tag, record)
    return record
  } catch (error) {
    save(tag, { elapsedMs: Date.now() - start, start, error: error.message.split('\n')[0] })
    throw error
  }
}

function guestMessage(mark) {
  const lines = modelReceipt().split('\n')
  const matching = lines.filter((line) => {
    const offset = line.indexOf('person messages: ')
    if (offset < 0) return false
    return JSON.parse(line.slice(offset + 'person messages: '.length)).at(-1) === mark
  })
  const request = matching[0]
  const turn = request?.match(/claude turn (\d+) /)?.[1]
  const answered = turn && lines.find((line) => line.includes(`claude turn ${turn}: answered`))
  return {
    requests: matching.length,
    guestRequestAt: request?.split(' ')[0] ?? null,
    guestAnswerAt: answered?.split(' ')[0] ?? null,
  }
}

async function receipt(tag, prompt, extra = {}) {
  const numbers = {
    ...extra,
    submitted: await cy('transcript').getByText(prompt, { exact: true }).count(),
    answers: await answerFor(prompt).count(),
    draft: await cy('prompt-input').inputValue(),
    ...guestMessage(prompt),
  }
  note(tag + ': ' + JSON.stringify(numbers))
  save(tag, numbers)
  await shot(tag)
  return numbers
}

function exactlyOnce(result) {
  return result.submitted === 1 && result.requests === 1 && result.answers === 1 && result.draft === ''
}

async function reopen(version, tag, openConversation) {
  const previousPid = desktopPid()
  await quit()
  await start()
  const startedAt = Date.now()
  await verifyVersion(version, tag)
  requireCheck(previousPid !== desktopPid(), 'Expected a new desktop process after normal Quit.')
  await openConversation()
  return { previousPid, currentPid: desktopPid(), startedAt }
}

export async function measureOrdinaryRestarts({ version, samples, openConversation }) {
  const measurements = []
  for (let i = 1; i <= samples; i++) {
    const tag = 'restart-send-' + i
    const process = await reopen(version, tag, openConversation)
    const prompt = `Check the garden gate after ordinary restart ${i}.`
    await cy('prompt-input').fill(prompt)
    await send().waitFor({ timeout: 60000 })
    const ssh = outsideBroCrew(tag + '-outside')
    const clickAt = Date.now()
    await send().click({ timeout: 60000 })
    const clickedAt = Date.now()
    const answer = answerFor(prompt).first()
    let seen = false
    await answer.waitFor({ timeout: 155000 }).then(() => { seen = true }, () => {})
    const answerObservedAt = Date.now()
    const result = await receipt(tag, prompt, { process, ssh, clickAt, clickedAt, answerObservedAt, seen })
    measurements.push(result)
    save('ordinary-restart-measurements', measurements)
    requireCheck(seen && exactlyOnce(result), 'The first send after the ordinary restart did not answer exactly once.')
  }
}

function targetServer() {
  const code = `set -eu
unit=$(systemctl --user list-units --type=service --state=running --plain 'brocrew-server-*' --no-legend | awk '{print $1}')
test "$(printf '%s\\n' "$unit" | grep -c .)" -eq 1
pid=$(systemctl --user show "$unit" -p MainPID --value)
test "$pid" -gt 1
printf '%s\\n' "$pid"`
  const pid = guest(code)
  requireCheck(/^\d+$/.test(pid), 'The test guest did not have one BroCrew service process.')
  return Number(pid)
}

export async function forceRefusalAndRetry({ version, openConversation }) {
  const process = await reopen(version, 'same-app-before-refusal', openConversation)
  const prompt = 'Please describe the garden latch using this saved draft.'
  const refused = page.getByText(/Its server can't be reached just now|The server didn't answer in time/i).first()
  await cy('prompt-input').fill(prompt)
  const serverPid = targetServer()
  outsideBroCrew('before-pause-outside')
  const readyAt = Date.now()
  await page.waitForFunction(() => {
    const button = document.querySelector('[data-cy="send-prompt"]')
    return button && !button.disabled
  }, null, { timeout: 90000 })
  note('Healthy connection enabled Send after ' + (Date.now() - readyAt) + ' ms.')
  let pausedAt
  let refusalAt
  let original
  try {
    guest(`set -eu; kill -STOP ${serverPid}; ps -p ${serverPid} -o stat= | grep -q '^T'`)
    pausedAt = Date.now()
    const clickAt = Date.now()
    await send().click({ timeout: 12000 })
    await refused.waitFor({ timeout: 80000 })
    refusalAt = Date.now()
    const ssh = outsideBroCrew('at-refusal-outside')
    original = await receipt('refused-first-send', prompt, {
      process, serverPid, pausedAt, clickAt, refusalAt, ssh, text: await refused.innerText(),
    })
    requireCheck(original.requests === 0 && original.submitted === 0 && original.answers === 0 &&
      original.draft === prompt, 'The forced refusal did not preserve an undelivered draft.')
    await sleep(Math.max(0, pausedAt + 65000 - Date.now()))
  } finally {
    guest(`kill -CONT ${serverPid}`)
    save('outage', { serverPid, pausedAt, resumedAt: Date.now(), refusalAt })
  }
  await sleep(Math.max(0, refusalAt + 60000 - Date.now()))
  const ssh = outsideBroCrew('before-second-send-outside')
  requireCheck(desktopPid() === process.currentPid && targetServer() === serverPid,
    'The comparison lost the original desktop or server process.')
  requireCheck((await cy('prompt-input').inputValue()) === prompt && guestMessage(prompt).requests === 0,
    'The original draft changed or the first click started delivery before the retry.')
  const clickAt = Date.now()
  await send().click({ timeout: 12000 })
  await answerFor(prompt).first().waitFor({ timeout: 155000 })
  const answerObservedAt = Date.now()
  await sleep(8000)
  const retried = await receipt('second-send-same-draft', prompt, { process, serverPid, ssh, clickAt, answerObservedAt })
  requireCheck(exactlyOnce(retried), 'The retry did not deliver exactly once with an empty draft.')
}
