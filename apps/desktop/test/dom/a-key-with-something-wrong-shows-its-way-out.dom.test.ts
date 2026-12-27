import { settleDom as settled } from './settle-dom'
import { afterEach, expect, it } from 'vitest'
import { nextTick } from 'vue'
import { type ApiKeyCheck, type ApiKeyStatus } from '../../src/shared/runtime-ipc'
import { unmountAll } from './harness'
import {
  NOW,
  text,
  held,
  A_KEY,
  theCard,
  open,
  saveButton,
  typeKey,
} from './the-providers-card.fixture'

/**
 * What is wrong with a saved key stands under its status, with the two ways out, so that it shows
 * without scrolling. With a key that works they stand at the bottom.
 */

afterEach(unmountAll)

it('what is wrong with a key and the ways out stand under its status, and move only once it is known', async () => {
  let answer = held<ApiKeyCheck>()
  let rejected = false
  const { m } = theCard({
    apiKeyStatus: async () => ({ ...A_KEY, ...(rejected ? { rejected: true } : {}) }),
    checkApiKey: () => answer.promise,
  })
  await settled()
  await open(m, 'API key')
  const pane = m.q('provider-key').closest<HTMLElement>('[data-cy="provider-connection"]')!
  const at = (part: string) => {
    const all = [...pane.querySelectorAll<HTMLElement>(`[data-cy="${part}"]`)]
    expect(all, part).toHaveLength(1)
    return all[0]!.getBoundingClientRect()
  }
  const below = () => at('provider-key').top
  const theWaysOut = ['provider-key-check', 'provider-key-replace']
  const areBelow = () => theWaysOut.map((one) => at(one).top >= below())
  expect(areBelow()).toEqual([true, true])
  expect(m.all('provider-key-wrong')).toHaveLength(0)

  const check = async (said: ApiKeyCheck) => {
    answer = held<ApiKeyCheck>()
    const button = m.q('provider-key-check')
    button.focus()
    button.click()
    await nextTick()
    const asked = areBelow()
    rejected = !said.ok
    answer.answer(said)
    await settled()
    expect(document.activeElement).toBe(m.q('provider-key-check'))
    return asked
  }
  // While it is asked nothing moves away under the press.
  expect(await check({ ok: false, rejected: true, reason: 'No.' })).toEqual([true, true])
  const facts = pane.querySelector('.facts')!.getBoundingClientRect()
  for (const part of ['provider-key-said', ...theWaysOut]) {
    expect(at(part).top, part).toBeGreaterThanOrEqual(at('connection-status').bottom)
    expect(at(part).bottom, part).toBeLessThanOrEqual(facts.top)
  }
  expect(at('provider-key-remove').top).toBeGreaterThanOrEqual(below())
  const pressedAt = at('provider-key-check').top
  const again = check({ ok: true })
  await nextTick()
  expect(at('provider-key-check').top).toBe(pressedAt)
  expect(await again).toEqual([false, false])
  expect(areBelow()).toEqual([true, true])
  expect(m.all('provider-key-wrong')).toHaveLength(0)
})

it('a removal that failed is said beside its button, and the key’s own buttons stay there', async () => {
  const { m } = theCard({
    apiKeyStatus: async () => ({ ...A_KEY }),
    removeApiKey: async () => {
      throw new Error('Fictional.')
    },
  })
  await settled()
  await open(m, 'API key')
  m.q('provider-key-remove').click()
  await settled()
  expect(text(m.q('provider-key-said'))).toBe("Couldn't remove the key. Try again.")
  const part = m.q('provider-key')
  for (const one of ['provider-key-said', 'provider-key-check', 'provider-key-replace'])
    expect(part.contains(m.q(one)), one).toBe(true)
  expect(m.all('provider-key-wrong')).toHaveLength(0)
})

// Another time of saving takes the rows, and the card with them, out until the list was read again.
it.each(['before', 'after'])(
  'replacing a refused key keeps the keyboard where the card is back only %s the answer',
  async (back) => {
    const answer = held<ApiKeyCheck>()
    const list = held<void>()
    let status: ApiKeyStatus = { ...A_KEY, rejected: true }
    const { m } = theCard({
      apiKeyStatus: async () => status,
      setApiKey: async () => (status = { ...A_KEY, setAt: NOW }),
      checkApiKey: () => answer.promise,
    })
    await settled()
    await open(m, 'API key')
    m.q('provider-key-replace').click()
    await settled()
    await typeKey(m, 'fictional')
    const { runtime } = window.api
    const listed = runtime.connectionViews
    runtime.connectionViews = async (provider) => {
      await list.promise
      return listed(provider)
    }
    saveButton(m).click()
    await expect.poll(() => m.all('provider-key-replace').length).toBe(0)
    const steps = [() => list.answer(), () => answer.answer({ ok: true })]
    for (const step of back === 'before' ? steps : steps.reverse()) {
      step()
      await settled()
    }
    await expect.poll(() => m.all('provider-key-replace').length).toBe(1)
    expect(m.all('provider-key-wrong')).toHaveLength(0)
    expect(document.activeElement).toBe(m.q('provider-key-replace'))
  },
)

it('a second check pressed while the first one’s key is still being read leaves nothing stuck', async () => {
  const answers: { ok: boolean }[] = []
  let read = async (): Promise<void> => undefined
  let refused = false
  const { m } = theCard({
    apiKeyStatus: async () => {
      await read()
      return { ...A_KEY, ...(refused ? { rejected: true } : {}) }
    },
    checkApiKey: async () => {
      answers.push({ ok: !refused })
      return refused ? { ok: false, rejected: true, reason: 'No.' } : { ok: true }
    },
  })
  await settled()
  await open(m, 'API key')
  const door = held<void>()
  read = () => door.promise
  refused = true
  m.q('provider-key-check').click()
  await expect.poll(() => (m.q('provider-key-check') as HTMLButtonElement).disabled).toBe(false)
  m.q('provider-key-check').click()
  await expect.poll(() => answers).toHaveLength(2)
  door.answer()
  await expect.poll(() => m.all('provider-key-wrong').length).toBe(1)
  expect(text(m.q('provider-key-said'))).toBe('Key refused. Replace the key or switch connection.')

  refused = false
  m.q('provider-key-check').click()
  await expect.poll(() => m.all('provider-key-wrong').length).toBe(0)
})

it('a refusal nobody asked about brings the ways out under the status and leaves the keyboard alone', async () => {
  let rejected = false
  const { m, moved } = theCard({
    apiKeyStatus: async () => ({ ...A_KEY, ...(rejected ? { rejected: true } : {}) }),
  })
  await settled()
  await open(m, 'API key')
  ;(document.activeElement as HTMLElement | null)?.blur()
  expect(m.all('provider-key-wrong')).toHaveLength(0)
  rejected = true
  moved.value += 1
  await expect.poll(() => m.all('provider-key-wrong').length).toBe(1)
  await settled()
  expect(document.activeElement).toBe(document.body)
})

it('a key known to be refused has its ways out under the status, before anything is asked', async () => {
  const { m } = theCard({ apiKeyStatus: async () => ({ ...A_KEY, rejected: true }) })
  await settled()
  await open(m, 'API key')
  expect(m.q('provider-key-wrong').contains(m.q('provider-key-replace'))).toBe(true)
  m.q('provider-key-replace').click()
  await nextTick()
  expect(m.all('connection-key-sheet')).toHaveLength(1)
})
