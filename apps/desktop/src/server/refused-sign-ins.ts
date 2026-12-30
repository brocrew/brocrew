import type { RuntimeEvent } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'

/**
 * The saved sign-in a provider refused here; a program's own check may read only that one is saved.
 * It is held while this program runs, until another is saved in its place or a turn works on it.
 */
export function refusedSignIns(savedOf: (provider: Provider) => string | null) {
  const refused = new Map<Provider, string>()
  return {
    /**
     * Follows one conversation, on the sign-in saved at its launch. Once another is saved it says
     * nothing of that one, even where its program only renewed its own.
     */
    follow(provider: Provider): (event: RuntimeEvent) => void {
      const launchedOn = savedOf(provider)
      return (event) => {
        if (event.type !== 'turn' && event.type !== 'status') return
        if (launchedOn === null || launchedOn !== savedOf(provider)) return
        if (event.loginRefused) refused.set(provider, launchedOn)
        else if (event.type === 'turn' && event.state === 'completed') refused.delete(provider)
      }
    },
    holds: (provider: Provider): boolean =>
      refused.has(provider) && refused.get(provider) === savedOf(provider),
  }
}
