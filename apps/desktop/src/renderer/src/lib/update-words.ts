import type { UpdateState, WhatARestartWouldStopIn } from '../../../shared/updates'

export const NO_UPDATES_HERE: Readonly<
  Record<Extract<UpdateState, { kind: 'not-here' }>['why'], string>
> = {
  'a-development-build': 'Updates aren’t available in this build.',
  'no-release-feed': 'Download BroCrew to get updates.',
}

/** One conversation a restart waits on, in words: *Ada: a turn is running, 2 held messages*. */
export function stopsSays(one: WhatARestartWouldStopIn): string {
  const parts = [
    ...(one.turnRunning ? ['a turn is running'] : []),
    ...(one.waitingOnAPerson ? ['waiting on a person'] : []),
    ...(one.heldMessages > 0
      ? [`${one.heldMessages} held ${one.heldMessages === 1 ? 'message' : 'messages'}`]
      : []),
    ...(one.inTheBackground > 0 ? [`${one.inTheBackground} running in the background`] : []),
  ]
  return parts.length === 0 ? one.name : `${one.name}: ${parts.join(', ')}`
}
