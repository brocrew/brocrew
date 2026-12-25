import { describe, expect, it } from 'vitest'
import { asItIsSent, nothingUnseen } from '../src/renderer/src/lib/text-as-it-is-sent'

describe('nothing a person approves goes unseen', () => {
  it.each([
    ['a second line', 'echo ok # note\nrm -rf x', 'echo ok # note\nrm -rf x'],
    ['a tab', 'a\tb', 'a\tb'],
    ['a line break of Windows', 'a\r\nb', 'a\nb'],
    ['a return that would write over the line', 'echo ok\rrm -rf x', 'echo ok⟨U+000D⟩rm -rf x'],
    ['a sign that turns the text around', 'a \u202Eb', 'a ⟨U+202E⟩b'],
    ['one that draws nothing', 'rm\u200B -rf', 'rm⟨U+200B⟩ -rf'],
    ['a whole hidden sentence', `ok${String.fromCodePoint(0xe0061)}`, 'ok⟨U+E0061⟩'],
    ['letters and signs people see', 'Größe 🥐 — 日本', 'Größe 🥐 — 日本'],
  ])('%s', (_, sent, drawn) => {
    expect(nothingUnseen(sent)).toBe(drawn)
    expect(asItIsSent(sent)).toBe(drawn)
  })

  it('a call breaks its lines where its text does, and shows the sign as it is sent', () => {
    const call = JSON.stringify({ script: 'echo ok # note\nrm -rf x', path: 'C:\\new' })
    expect(asItIsSent(call)).toBe('{"script":"echo ok # note\\n\nrm -rf x","path":"C:\\\\new"}')
  })

  it('the same after the name of its tool', () => {
    expect(asItIsSent('run {"a":"b\\nc"}', 'run')).toBe('run {"a":"b\\n\nc"}')
    expect(asItIsSent('run {"a":"b\\nc"}')).toBe('run {"a":"b\\nc"}')
  })

  it('leaves a command that only looks like one as it is', () => {
    expect(asItIsSent('{ echo "a\\nb"; }')).toBe('{ echo "a\\nb"; }')
  })
})
