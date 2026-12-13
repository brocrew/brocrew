import type { RuntimeHost } from './test-host'

/**
 * Holds the queue's turn gate for one message's words, so a test can act while those words are
 * being admitted and before they are held. `parked()` says the words reached the gate; `admit()`
 * lets them through.
 */
export function parkTheQueueGateFor(
  host: RuntimeHost,
  text: string,
): { parked: () => boolean; admit: () => void } {
  const gated = host['turnGate']
  const gate = gated.assertCanTakeTurn.bind(gated)
  let parked = false
  let admit: () => void = () => {}
  const admitted = new Promise<void>((resolve) => {
    admit = resolve
  })
  gated.assertCanTakeTurn = async (...args) => {
    const [, verb, content] = args
    if (verb === 'queue' && content.text === text && !parked) {
      parked = true
      await admitted
    }
    return gate(...args)
  }
  return { parked: () => parked, admit: () => admit() }
}
