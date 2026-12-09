import type { ClientApi } from '../../src/shared/client-api'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import { createDesktopProviderApi } from '../../src/renderer/src/client-provider/desktop'

type Parts = Parameters<typeof createDesktopProviderApi>
/** Each part as a test may hand it over: present, or `undefined` for a part this test leaves out. */
type Loose<T extends unknown[]> = {
  [K in keyof T]: T[K] extends () => infer R ? () => R | undefined : T[K]
}

/** The desktop client; a part a test does not hand over is left out, as a test window has none. */
export function desktopClient(
  ...given: Partial<Loose<Parts>>
): ReturnType<typeof createDesktopProviderApi> {
  const absent = (): never => undefined as never
  const parts = Array.from({ length: 14 }, (_, at) => given[at] ?? absent) as Parts
  return createDesktopProviderApi(...parts)
}

/** A provider-only double, for surfaces that read nothing but provider calls. */
export function asClient(provider: ClientProviderApi): ClientApi {
  return provider as ClientApi
}
