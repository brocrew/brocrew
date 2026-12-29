import { expect, it } from 'vitest'
import { sendShaped } from '../src/main/runtime/ipc-input'
import { asManyAsFit } from '../src/renderer/src/lib/as-many-as-fit'

it('tells a long page in whole lines, and main takes it', () => {
  const lines = Array.from(
    { length: 90 },
    (_, at) => `${at + 1}. ${'words '.repeat(25)}(request r)`,
  )
  const onScreen = asManyAsFit(lines)
  const told = onScreen.split('\n')
  expect(told.length).toBeGreaterThan(20)
  expect(told.slice(0, -1)).toEqual(lines.slice(0, told.length - 1))
  expect(told.at(-1)).toBe('More stands there than fits here.')
  expect(asManyAsFit(lines.slice(0, 3))).toBe(lines.slice(0, 3).join('\n'))
  const command = sendShaped('send').safeParse({
    kind: 'send',
    sessionId: 'fictional-desk',
    text: 'The second one',
    onScreen,
  })
  expect(command.success).toBe(true)
})
