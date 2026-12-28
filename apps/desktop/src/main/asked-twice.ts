import { setTimeout as after } from 'node:timers/promises'

/** How long a file that is written anew may be away. */
const A_MOMENT_MS = 500

export const aMoment = (): Promise<void> => after(A_MOMENT_MS)

/** Asks once more, after a moment, for a file that was not there. One that is there waits for nothing. */
export async function askedTwice<Said extends { readonly ok: boolean; readonly reason?: string }>(
  ask: () => Promise<Said>,
): Promise<Said> {
  const said = await ask()
  if (said.ok || said.reason !== 'gone') return said
  await aMoment()
  return ask()
}
