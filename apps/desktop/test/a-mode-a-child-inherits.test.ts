import { newConversationGive } from './lib/give-fixture'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { capabilitiesFor, SUPPORTED_PROVIDERS, type ApprovalMode } from '@brobot2/runtime'
import {
  admitGive,
  type GiveAdmission,
  type GivingConversation,
} from '../src/main/runtime/spawn-rails'
import type { CallerIdentity } from '../src/main/runtime/runtime-host'
import { agentCallerId } from '../src/main/runtime/agent-tools'
import { giveFactsForTest as factsWith } from './lib/give-facts-fixture'
import { YOLO_MEANS } from '../src/renderer/src/lib/approval-mode'

const HERE = fileURLToPath(new URL('.', import.meta.url))
const REPO = join(HERE, '../../..')
const RUNTIME = join(REPO, 'packages/runtime/src')
const CLAUDE_ADAPTER = [
  'claude/claude-runtime.ts',
  'claude/claude-session-handle.ts',
  'claude/claude-session-settings.ts',
  'claude/claude-requests.ts',
  'claude/permission-offers.ts',
  'claude/prompt-guard.ts',
  'claude/handed-files.ts',
]

const MODES: readonly ApprovalMode[] = ['ask', 'auto']

describe('the Claude adapters never bypass permissions or set a sandbox', () => {
  it('⛔ a NEGATIVE, and this is the search shape behind it', () => {
    const claude = CLAUDE_ADAPTER.map((file) => readFileSync(join(RUNTIME, file), 'utf8')).join(
      '\n',
    )
    const code = withoutProse(claude)

    expect(code).toContain("return planMode ? 'plan' : 'default'")
    expect(code).toContain('permissionMode: permissionModeFor(planMode === true)')
    const contaminated = `${claude}\n// permissionMode: 'bypassPermissions'\n/* allowDangerouslySkipPermissions: true; sandbox: {} */`
    expect(contaminated).toContain('bypassPermissions')
    expect(withoutProse(contaminated).trim()).toBe(code.trim())
    expect(withoutProse(`${claude}\noptions.permissionMode = 'bypassPermissions'`)).toContain(
      'bypassPermissions',
    )
    expect(withoutProse(`${claude}\noptions.allowDangerouslySkipPermissions = true`)).toContain(
      'allowDangerouslySkipPermissions',
    )
    expect(withoutProse(`${claude}\nconst sandbox = {}`)).toMatch(/sandbox\s*[:=]/i)
    expect(code).not.toContain('bypassPermissions')
    expect(code).not.toContain('allowDangerouslySkipPermissions')

    for (const file of [...CLAUDE_ADAPTER, 'claude/claude-child.ts']) {
      expect(withoutProse(readFileSync(join(RUNTIME, file), 'utf8')), file).not.toMatch(
        /sandbox\s*[:=]/i,
      )
    }
    expect(code).toContain(
      'if (isAutoApprove({ approvalMode: this.approvals.effective }) && !this.settings.planning) {',
    )
    expect(code).toContain('() => handle.approval.effective')
  })
})

describe('the approvals note each provider shows', () => {
  it('🔴 only the Codex note says the sandbox comes off', () => {
    const note = (provider: Provider): string => {
      const status = capabilitiesFor(provider).approvals
      expect(status.state, provider).toBe('available')
      return status.state === 'available' ? (status.note ?? '') : ''
    }
    expect(note('codex')).toContain('no sandbox at all')
    expect(note('claude')).toContain('nothing is sandboxed in either mode')
    expect(note('claude')).toContain('What this mode removes is the card')
  })
})

describe('the selected mode describes tool reach', () => {
  it('states the reach of the selected mode', () => {
    expect(YOLO_MEANS).toBe('Runs without asking. It can reach all your files.')
  })
})

const WORK = '/tmp/499-work'

function aParent(provider: Provider, approvalMode: ApprovalMode): GivingConversation {
  return { sessionId: 'sess_parent', profileId: 'pm', provider, cwd: WORK, approvalMode }
}

function asThe(giver: GivingConversation): CallerIdentity {
  return { ownerId: agentCallerId(giver.sessionId) }
}

const A_GIVE = newConversationGive('worker', 'x', 'x')

function startOf(out: GiveAdmission): { provider: Provider; approvalMode: ApprovalMode } | null {
  if (!out.ok) return null
  if (out.goes.to !== 'a-new-conversation') throw new Error('nothing was found, so it must start')
  return { provider: out.goes.start.provider, approvalMode: out.goes.start.approvalMode }
}

describe('A conversation started by a give inherits the giver’s approval mode', () => {
  it('works for every combination of giver provider, child provider and mode', () => {
    for (const parentProvider of SUPPORTED_PROVIDERS) {
      for (const mode of MODES) {
        for (const childProvider of SUPPORTED_PROVIDERS) {
          const parent = aParent(parentProvider, mode)
          const out = admitGive(
            {
              ...A_GIVE,
              connectionId: `${childProvider}:sign-in`,
              model: `fake-${childProvider}-a`,
            },
            asThe(parent),
            factsWith(parent, childProvider),
          )
          expect(startOf(out), `${parentProvider}/${mode} → ${childProvider}`).toEqual({
            provider: childProvider,
            approvalMode: mode,
          })
        }
      }
    }
  })

  it('publishes no spawn-policy rail for the inherited mode', () => {
    for (const tree of ['apps/desktop/src', 'packages/runtime/src', 'packages/shared/src']) {
      const found = filesUnder(join(REPO, tree)).filter((file) => {
        const code = withoutProse(readFileSync(file, 'utf8'))
        return code.includes('spawn-must-prompt') || code.includes('wider-than-its-parent')
      })
      expect(found, tree).toEqual([])
    }
  })
})

function withoutProse(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1')
}

function filesUnder(root: string): string[] {
  if (statSync(root).isFile()) return [root]
  return readdirSync(root, { recursive: true, encoding: 'utf8' })
    .map((name) => join(root, name))
    .filter((path) => {
      if (!statSync(path).isFile()) return false
      if (path.includes('node_modules') || path.includes('/dist/')) return false
      return /\.(ts|vue|mjs|js|md)$/.test(path)
    })
}
