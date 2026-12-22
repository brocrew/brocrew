import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Card 1516: who asked for each listing, routes and incidents answer, and how it was answered, for
 * the ten-minute health line. Nothing reads these counts to decide anything. The window reader
 * reads only whether a person's window or phone is the one asking, to read for it first.
 */
const asking = new AsyncLocalStorage<{ readonly asker: string; forThePerson: boolean }>()
type Answered = 'read' | 'joined' | 'kept'
let counts = new Map<string, Record<Answered, number>>()

/**
 * Runs `run` with `asker` named as the one asking, through every await inside it. `forThePerson`
 * when a person's window or phone asked, until `run` has answered: work it starts that goes on
 * after that, such as a conversation's event pump, is nobody's wait.
 */
export function askingAs<T>(asker: string, run: () => T, forThePerson = false): T {
  const store = { asker, forThePerson }
  const answer = asking.run(store, run)
  if (forThePerson)
    void Promise.resolve(answer)
      .finally(() => {
        store.forThePerson = false
      })
      .catch(() => {})
  return answer
}

/** Whether what runs now was asked for by a person's window or phone. */
export function aPersonIsAsking(): boolean {
  return asking.getStore()?.forThePerson ?? false
}

/**
 * One ask of `kind`: `read` started a worker read, `joined` shared one already out, `kept` was
 * answered from the answer main holds.
 */
export function noteWindowAsk(kind: string, answered: Answered): void {
  const key = `${kind} by ${asking.getStore()?.asker ?? 'other'}`
  const one = counts.get(key) ?? { read: 0, joined: 0, kept: 0 }
  one[answered]++
  counts.set(key, one)
}

/** What was asked since the last call, most worker reads first; null when nothing was. */
export function windowAsksSays(): string | null {
  const taken = counts
  counts = new Map()
  if (taken.size === 0) return null
  const said = [...taken]
    .sort(([a, one], [b, other]) => other.read - one.read || a.localeCompare(b))
    .map(([key, { read, joined, kept }]) => `${key}: read ${read}, joined ${joined}, kept ${kept}`)
  return `window answers by asker: ${said.join('; ')}`
}
