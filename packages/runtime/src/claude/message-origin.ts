import type { SDKMessageOrigin } from '@anthropic-ai/claude-agent-sdk'
import type { TurnProvenance } from '../runtime'

/** Who a message is from, in the words Claude's own program knows. */
export function claudeOriginOf(origin: TurnProvenance | undefined): SDKMessageOrigin | undefined {
  if (origin === undefined) return undefined
  switch (origin.kind) {
    case 'person':
      return { kind: 'human' }
    case 'peer':
      return {
        kind: 'peer',
        from: origin.from,
        ...(origin.name === undefined ? {} : { name: origin.name }),
      }
  }
}
