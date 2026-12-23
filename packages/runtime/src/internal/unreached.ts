import { networkInterfaces } from 'node:os'
import type { RuntimeEvent } from '../events'

/**
 * Whether this machine has no network at all: no address but its own and the ones a system gives
 * itself without one. False proves nothing, since a network can lead nowhere.
 */
export function hasNoNetwork(interfaces = networkInterfaces()): boolean {
  return !Object.values(interfaces)
    .flat()
    .some((one) => one && !one.internal && !/^(fe[89ab]|169\.254\.)/i.test(one.address))
}

/** The fact an adapter puts on the error of a provider it couldn't reach and tries again. */
export function unreached(
  attempt?: number,
  of?: number,
): Required<Pick<Extract<RuntimeEvent, { type: 'error' }>, 'unreached'>> {
  return {
    unreached: {
      ...(attempt === undefined ? {} : { attempt }),
      ...(of === undefined ? {} : { of }),
      ...(hasNoNetwork() ? { noNetwork: true } : {}),
    },
  }
}
