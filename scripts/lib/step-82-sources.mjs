import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { providerRosterFrom } from './app-source.mjs'

/**
 * What the permission matrix (step 82) reads off the app's source instead of restating it: the
 * providers it runs, the sentence a card with no describable grant says, and the result Codex is
 * given for a declined agent tool. Each is a stop, never a default, when its source has moved.
 */
export function derivedFromSource(repoRoot) {
  const read = (path, what) => {
    try {
      return readFileSync(join(repoRoot, path), 'utf8')
    } catch (error) {
      throw new Error(`${what} could not be derived: ${path} cannot be read`, { cause: error })
    }
  }
  const providers = providerRosterFrom(
    read('packages/shared/src/providers.ts', 'the provider roster'),
  ).map((entry) => entry.provider)

  const cannotDescribeGrant = read(
    'apps/desktop/src/renderer/src/lib/permission-offer.ts',
    'the could-not-describe-the-grant sentence',
  ).match(/'could-not-describe-the-grant':\s*'([^']*)'/)?.[1]
  if (typeof cannotDescribeGrant !== 'string') {
    throw new Error(
      'the could-not-describe-the-grant sentence could not be derived from permission-offer.ts',
    )
  }

  const declined = read(
    'packages/runtime/src/codex/runtime-parts/server-requests.ts',
    'the Codex declined-agent-tool result',
  ).match(/function declinedToolCall\(tool: string\)[\s\S]*?text:\s*`([^`]*)\$\{tool\}([^`]*)`/)
  if (declined === null) {
    throw new Error('the Codex declined-agent-tool result could not be derived from source')
  }
  const declinedAgentToolOutput = (tool) => `${declined[1]}${tool}${declined[2]}`

  return { providers, cannotDescribeGrant, declinedAgentToolOutput }
}
