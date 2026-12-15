import { providerSchema } from '@brobot2/shared'
import type { Provider } from '@brobot2/shared'

export function parseProvider(stored: string | null): Provider | null {
  return providerSchema.safeParse(stored).data ?? null
}
