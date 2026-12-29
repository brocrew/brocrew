import type { engineProgram } from './program.js'
import { EngineFailed } from './program.js'
import { pieces, wav, withRoom } from './pieces.js'
import { sound } from './recording.js'

/** fihrIA names the language it heard, then this mark, then the text, and closes with a mark of its own. */
const TEXT_BEGINS = '<asr_text>'
const MARKS = /<\|[a-z_]+\|>/g

function textOf(answer: unknown): string {
  const text = (answer as { choices?: Array<{ message?: { content?: unknown } }> } | null)
    ?.choices?.[0]?.message?.content
  if (typeof text !== 'string') throw new EngineFailed('answered without text')
  // Nothing but marks: it heard no words in this piece.
  if (!text.replace(MARKS, '').trim()) return ''
  if (!text.includes(TEXT_BEGINS)) throw new EngineFailed('answered without its mark')
  return text
    .slice(text.indexOf(TEXT_BEGINS) + TEXT_BEGINS.length)
    .replace(MARKS, '')
    .trim()
}

/** Turns recordings into text with the engine on this computer. */
export function transcriber(program: ReturnType<typeof engineProgram>, scratch: string) {
  // The engine hears one piece at a time. Recordings take turns piece by piece, so an agent's long
  // one never holds up what a person has just dictated.
  let turn: Promise<unknown> = Promise.resolve()
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = turn.then(work)
    turn = mine.catch(() => undefined)
    return mine
  }
  async function listen(piece: Float32Array, signal: AbortSignal) {
    signal.throwIfAborted()
    const data = wav(withRoom(piece)).toString('base64')
    // Its makers ask for the sound alone, without an instruction beside it.
    const answer = await program.ask(
      '/v1/chat/completions',
      {
        messages: [
          { role: 'system', content: '' },
          {
            role: 'user',
            content: [{ type: 'input_audio', input_audio: { data, format: 'wav' } }],
          },
        ],
        temperature: 0,
        max_tokens: 1024,
      },
      signal,
      (response) => response.json(),
    )
    return textOf(answer)
  }
  return async function transcribe(file: string, signal: AbortSignal): Promise<string> {
    const texts: string[] = []
    for await (const piece of pieces(sound(file, scratch, signal)))
      texts.push(await inTurn(() => listen(piece, signal)))
    return texts.filter(Boolean).join(' ')
  }
}
