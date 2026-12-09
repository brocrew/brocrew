import type { RuntimeEventSink, RuntimeHost } from '../helpers/test-host'
import { waitFor } from './host-fixture'

export async function claimAndAllowNewestCard(
  host: Pick<RuntimeHost, 'claimSession' | 'respondPermission'>,
  window: RuntimeEventSink,
  sessionId: string,
  cards: () => readonly string[],
): Promise<void> {
  await waitFor(() => cards().length > 0, 'a card to answer')
  host.claimSession(sessionId, window)
  await host.respondPermission(sessionId, cards().at(-1)!, { outcome: 'allow' }, window)
}
