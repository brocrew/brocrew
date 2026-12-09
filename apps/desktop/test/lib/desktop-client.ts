import type { ClientApi } from '../../src/shared/client-api'
import type { ClientProviderApi } from '../../src/shared/client-provider-api'
import { createDesktopProviderApi } from '../../src/renderer/src/client-provider/desktop'
import {
  inertComposer,
  inertDesktop,
  inertRuntime,
  inertSetup,
  withInert,
} from './inert-window-api'

type Parts = Parameters<typeof createDesktopProviderApi>
/** Each part as a test may hand it over: present, or `undefined` for a part this test leaves out. */
type Loose<T extends unknown[]> = {
  [K in keyof T]: T[K] extends () => infer R ? () => R | undefined : T[K]
}

/**
 * The desktop client. A part a test does not hand over is left out, except provider setup and the
 * sessions, composer, desktop and screen members every mount reads, which answer nothing; a plain
 * part handed over inherits them.
 */
export function desktopClient(
  ...given: Partial<Loose<Parts>>
): ReturnType<typeof createDesktopProviderApi> {
  const absent = (): never => undefined as never
  const inert: Partial<Record<number, object>> = {
    1: inertSetup,
    3: inertRuntime,
    4: inertComposer,
    12: inertDesktop,
    13: inertRuntime,
  }
  const parts = Array.from({ length: 14 }, (_, at) => {
    const part = given[at] as (() => unknown) | undefined
    const fallback = inert[at]
    if (fallback === undefined) return part ?? absent
    return part === undefined ? () => fallback : () => withInert(part(), fallback) ?? fallback
  }) as Parts
  return createDesktopProviderApi(...parts)
}

/** A provider-only double, for surfaces that read nothing but provider calls. */
export function asClient(provider: ClientProviderApi): ClientApi {
  return provider as ClientApi
}
