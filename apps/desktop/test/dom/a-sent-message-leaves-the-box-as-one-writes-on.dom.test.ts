import { afterEach, expect, it } from 'vitest'
import { userEvent } from 'vitest/browser'
import { defineComponent, h, nextTick, type Component } from 'vue'
import PromptComposer from '../../src/renderer/src/components/PromptComposer.vue'
import { createDraftBook } from '../../src/renderer/src/lib/drafts'
import type { SendIntent } from '../../src/renderer/src/lib/session-store'
import { appendDictation } from '../../src/shared/voice'
import { mount, unmountAll } from './harness'

afterEach(unmountAll)

const SENT = 'Bake rye'
const FILE = { path: '/fictional/order.md', kind: 'file' as const, outsideCwd: false }
const SEND = '{Control>}{Enter}{/Control}'

/** A message box whose sends are answered only when the test says so. */
function box(state = 'idle') {
  const book = createDraftBook()
  const key = 'fictional'
  const asked: string[] = []
  const answers: ((accepted: boolean) => void)[] = []
  let settled: Promise<void> | undefined
  const Host = defineComponent({
    setup: () => () =>
      h(PromptComposer as Component, {
        state,
        draft: book.read(key),
        awaitingSend: book.awaitingSend(key),
        handing: book.paths.handing(key),
        'onUpdate:draft': (text: string) => book.write(key, text),
        submit: (text: string, intent: SendIntent) =>
          (settled = book.send(
            key,
            () => {
              asked.push(text)
              return new Promise<boolean>((resolve) => answers.push(resolve))
            },
            intent === 'queue',
          )),
      }),
  })
  const m = mount(Host, {})
  const area = () => m.q('prompt-input') as HTMLTextAreaElement
  return {
    m,
    book,
    key,
    asked,
    area,
    async sends(words = SENT) {
      area().focus()
      await userEvent.keyboard(words + SEND)
      expect(asked.at(-1)).toBe(words)
    },
    async answer(accepted: boolean) {
      answers.shift()!(accepted)
      await settled
      await new Promise((resolve) => setTimeout(resolve, 0))
    },
  }
}

const NEXT = [
  ['a letter', 'And spelt', 'And spelt'],
  ['a space', ' and spelt', 'and spelt'],
  ['a comma', ', and spelt', ', and spelt'],
  ['a new line', '{Enter}and spelt', 'and spelt'],
] as const

for (const accepted of [true, false])
  it.each(NEXT)(
    `writing on with %s: the sent words are gone, then the message is ${accepted ? 'taken' : 'refused'}`,
    async (_what, keys, words) => {
      const b = box()
      await b.sends()
      expect(b.area().value).toBe(SENT)
      expect(b.m.q('composer-hint').textContent).toContain('Sending…')
      await userEvent.keyboard(keys)
      expect(b.area().value).toBe(words)
      expect(b.m.q('composer-hint').textContent).toContain('Sending…')
      expect(b.book.saved()[0]?.text).toBe(`${SENT}\n\n${words}`)
      await b.answer(accepted)
      expect(b.area().value).toBe(accepted ? words : `${SENT}\n\n${words}`)
      if (!accepted) return
      await userEvent.keyboard(SEND)
      expect(b.asked).toEqual([SENT, words])
    },
  )

it.each([0, 4])(
  'written with the caret at %i, the new words are whole and in order',
  async (at) => {
    const b = box()
    await b.sends()
    b.area().setSelectionRange(at, at)
    await userEvent.keyboard('Also spelt')
    expect(b.area().value).toBe('Also spelt')
    await b.answer(true)
    expect(b.area().value).toBe('Also spelt')
  },
)

it.each([true, false])(
  'its file leaves with it, a newer one stays (taken: %s)',
  async (accepted) => {
    const b = box()
    b.book.paths.write(b.key, [FILE])
    await b.sends()
    expect(b.m.all('attached-file')).toHaveLength(1)
    const handing = b.book.paths.handing(b.key)
    handing.stage([...handing.staged, { ...FILE, path: '/fictional/newer.md' }])
    await userEvent.keyboard('And spelt')
    const files = () => b.m.all('attached-file').map((one) => one.textContent?.trim())
    expect(files()).toEqual(['newer.md'])
    await b.answer(accepted)
    expect(files()).toEqual(accepted ? ['newer.md'] : ['order.md', 'newer.md'])
  },
)

it('dictation that ends after the send leaves only its own words', async () => {
  const b = box()
  await b.sends()
  b.book.write(b.key, appendDictation(b.book.read(b.key), 'and spelt'))
  await nextTick()
  expect(b.area().value).toBe('and spelt')
  await b.answer(true)
  expect(b.area().value).toBe('and spelt')
})

it.each([true, false])(
  'a queued message leaves at once, as before (taken: %s)',
  async (accepted) => {
    const b = box('busy')
    await b.sends()
    expect(b.area().value).toBe('')
    await userEvent.keyboard('And spelt')
    await b.answer(accepted)
    expect(b.area().value).toBe(accepted ? 'And spelt' : `${SENT}\n\nAnd spelt`)
  },
)

const OVER = [
  ['deleted', '{Backspace}', ''],
  ['typed over', 'Spelt', 'Spelt'],
  ['typed over with the same first letter', 'Biscuits', 'Biscuits'],
] as const

for (const accepted of [true, false])
  it.each(OVER)(
    `%s while it is out, a message ${accepted ? 'that is taken stays away' : 'that is refused comes back'}`,
    async (_what, keys, words) => {
      const b = box()
      await b.sends()
      b.area().select()
      await userEvent.keyboard(keys)
      expect(b.area().value).toBe(words)
      const both = words === '' ? SENT : `${SENT}\n\n${words}`
      expect(b.book.saved()[0]?.text).toBe(both)
      await b.answer(accepted)
      expect(b.area().value).toBe(accepted ? words : both)
    },
  )

it.each([true, false])(
  'a message corrected after the send stays as corrected (taken: %s)',
  async (accepted) => {
    const b = box()
    await b.sends()
    await userEvent.keyboard('{Backspace}')
    await b.answer(accepted)
    expect(b.area().value).toBe('Bake ry')
  },
)
