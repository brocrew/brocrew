import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { cy, note, out, page, shot } from './desktop.mjs'

export async function verifyVersion(expected, tag) {
  const control = cy('rail-version')
  await control.waitFor()
  const label = (await control.getAttribute('aria-label')) + ' ' + (await control.innerText())
  note('Visible version for ' + tag + ': ' + label)
  await shot(tag + '-version')
  if (!label.split(/[^0-9.]+/).includes(expected)) {
    throw new Error('Expected version ' + expected + ' in the app, saw ' + label)
  }
}

export async function addCodexKey() {
  await cy('rail-settings').click()
  await page.getByRole('tab', { name: 'Providers', exact: true }).click()
  await cy('provider-tile-codex').click()
  const setup = page.locator('[data-cy="provider-install"]:visible button').first()
  if (await setup.isVisible()) await setup.click()
  const add = cy('connection-add')
  const key = cy('connection-add-api-key')
  await add.or(key).first().waitFor({ timeout: 180000 })
  if (await add.isVisible()) await add.click()
  await key.click()
  await page.locator('input[type="password"]:visible').fill('sk-made-up-good-walk-codex')
  const save = cy('connection-key-save')
  if (await save.isVisible()) await save.click()
  else await page.keyboard.press('Enter')
  await page.locator('[data-cy="connection-row"]:visible').filter({ hasText: /API key/i })
    .getByText(/^Ready$/i).first().waitFor({ timeout: 90000 })
  await shot('new-codex-ready')
}

export async function verifyCodexAnswer() {
  const prompt = 'Please check the garden label after updating. WORDS-codex-after-update'
  const answer = 'Stand-in answer: done.'
  await addCodexKey()
  await cy('new-conversation').click()
  await cy('prompt-input').fill(prompt)
  if (await cy('choose-ask').isVisible()) await cy('choose-ask').click()
  if (!(await cy('model-picker-panel').isVisible())) await cy('model-picker-face').click()
  await cy('model-picker-choose-codex').click()
  const row = page.locator('[data-cy="model-picker-row"]:visible').filter({ hasText: /gpt-[56]/i }).first()
  await row.locator('input').click({ timeout: 65000 })
  await cy('model-picker-take').click()
  await cy('send-prompt').click()
  const transcript = cy('transcript')
  await transcript.getByText(answer, { exact: true }).first().waitFor({ timeout: 100000 })
  const active = page.locator('[data-session-id][data-active="true"]:visible').first()
  const receipt = {
    conversationId: await active.getAttribute('data-session-id'),
    prompt,
    answer,
    messages: await transcript.getByText(prompt, { exact: true }).count(),
    answers: await transcript.getByText(answer, { exact: true }).count(),
    draft: await cy('prompt-input').inputValue(),
    modelRequests: readFileSync(join(out, 'standin.log'), 'utf8').match(/codex asked WORDS-codex-after-update/g)?.length ?? 0,
  }
  writeFileSync(join(out, 'codex-after-update.json'), JSON.stringify(receipt, null, 2))
  await shot('new-codex-answer')
  if (!receipt.conversationId || receipt.messages !== 1 || receipt.answers !== 1 || receipt.draft !== '' || receipt.modelRequests !== 1) {
    throw new Error('Expected one Codex request and reply, and a cleared draft. ' + JSON.stringify(receipt))
  }
  return receipt
}
