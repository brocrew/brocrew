import { AuthUnavailableError } from '../internal/auth'

export function claudeChildEnv(
  providerHome: string,
  auth: { key: string | null; login?: string | null } | undefined,
  whyNoLogin: () => string,
  configuration: 'profile' | 'default',
): { additions: Record<string, string>; onAKey: boolean } {
  if (configuration === 'default') return { additions: {}, onAKey: false }
  if (!providerHome) {
    throw new Error(
      'refusing to launch Claude without an app-owned provider home: an empty CLAUDE_CONFIG_DIR ' +
        'would fall back to the personal ~/.claude',
    )
  }
  const additions: Record<string, string> = {
    CLAUDE_CONFIG_DIR: providerHome,
    ENABLE_CLAUDEAI_MCP_SERVERS: 'false',
  }
  const apiKey = auth?.key ?? null
  if (apiKey !== null && apiKey !== '') {
    additions.ANTHROPIC_API_KEY = apiKey
    return { additions, onAKey: true }
  }
  const token = auth?.login
  if (token !== undefined) {
    if (!token) throw new AuthUnavailableError('claude', whyNoLogin())
    additions.CLAUDE_CODE_OAUTH_TOKEN = token
  }
  return { additions, onAKey: false }
}
