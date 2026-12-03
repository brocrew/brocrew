import type { RuntimeHost } from '../../src/main/runtime/runtime-host'

/**
 * Holds the queue's turn gate for one message's words, so a test can act while those words are
 * being admitted and before they are held. `parked()` says the words reached the gate; `admit()`
 * lets them through.
 */
export function parkTheQueueGateFor(
  host: RuntimeHost,
  text: string,
): { parked: () => boolean; admit: () => void } {
  const gated = host as unknown as {
    assertCanTakeTurn: (...args: unknown[]) => Promise<unknown>
  }
  const gate = gated.assertCanTakeTurn.bind(host)
  let parked = false
  let admit: () => void = () => {}
  const admitted = new Promise<void>((resolve) => {
    admit = resolve
  })
  gated.assertCanTakeTurn = async (...args: unknown[]) => {
    const [, verb, content] = args as [unknown, string, { text: string }]
    if (verb === 'queue' && content.text === text && !parked) {
      parked = true
      await admitted
    }
    return gate(...args)
  }
  return { parked: () => parked, admit: () => admit() }
}
