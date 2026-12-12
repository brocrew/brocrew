import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { providerSchema, type Provider, providerDescriptor } from '@brobot2/shared'
import {
  composeProfileBundle,
  MAY_NOT_SAVE_MEMORY,
  MAY_SAVE_MEMORY,
  thisConversationSpans,
  type InstructionContext,
} from '../src/main/runtime/factory-text'
import { publishProfileBundle } from '../src/main/runtime/profile-bundle'
import { readSessionInstructions } from '../src/main/runtime/instructions'

/**
 * Every launch says, under "What you may do", whether the conversation may save to its profile's
 * memory and saved methods: one with a profile may, and one this app cannot place under a profile,
 * which runs in another profile's home, may not.
 */

const EXPECTED_RULE_POLICY =
  'Only the person or the profile that created an agent may change its standing rules; any conversation of the creator profile counts. If no creator is recorded, only the person may change them. Sharing the target’s profile grants no right to change its rules. Agents may keep their own notes and propose rule changes for the person to decide.'

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

function context(over: Partial<InstructionContext> = {}): InstructionContext {
  return {
    profileSlug: 'fictional-writer',
    cwd: '/tmp/work',
    startedBy: null,
    root: 'not-yet-numbered',
    ...over,
  }
}
const withAProfile = context()
const withNone = context({ profileSlug: null })

/** The "What you may do" section of a launch's own text. */
function whatYouMayDo(launch: InstructionContext): string {
  const { text, spans } = thisConversationSpans(launch)
  const section = spans.find((one) => one.heading === 'What you may do')
  if (section === undefined) throw new Error('no "What you may do" section')
  return text.slice(section.start, section.end)
}

/** What the provider is handed for this conversation: Claude's system prompt, or the Codex lead. */
function handed(provider: Provider, launch: InstructionContext): string {
  const root = mkdtempSync(join(realpathSync(tmpdir()), `may-save-${provider}-`))
  folders.push(root)
  const home = join(root, 'home')
  const cwd = join(root, 'work')
  const userHome = join(root, 'user-home')
  for (const one of [home, cwd, userHome]) mkdirSync(one)
  const at = { ...launch, cwd }
  const bundle = publishProfileBundle(provider, home, composeProfileBundle(at))
  const read = readSessionInstructions({
    provider,
    cwd,
    providerHome: home,
    home: userHome,
    bundle,
    thisConversation: thisConversationSpans(at),
  })
  return (
    (providerDescriptor(provider).contextPlacement === 'system-prompt'
      ? read.systemHint
      : read.firstTurnLead) ?? ''
  )
}

describe('"What you may do" says whether this conversation may save memory', () => {
  it('with a profile: it may, as the line after the rule-writing policy', () => {
    const said = whatYouMayDo(withAProfile)
    expect(said).toContain(`- ${EXPECTED_RULE_POLICY}\n- ${MAY_SAVE_MEMORY}`)
    expect(said).not.toContain(MAY_NOT_SAVE_MEMORY)
  })

  it('without one: it may not, as the line after the rule-writing policy', () => {
    const said = whatYouMayDo(withNone)
    expect(said).toContain(`- ${EXPECTED_RULE_POLICY}\n- ${MAY_NOT_SAVE_MEMORY}`)
    expect(said).not.toContain(MAY_SAVE_MEMORY)
  })

  for (const provider of providerSchema.options) {
    it(`${provider}: each line reaches the model where this conversation's text goes`, () => {
      const launch = handed(provider, withAProfile)
      expect(launch).toContain(EXPECTED_RULE_POLICY)
      expect(launch).toContain('You may save memory and methods for this profile.')
      expect(launch).toContain('- Ask when something is destructive or ambiguous.')
      expect(handed(provider, withNone)).toContain(MAY_NOT_SAVE_MEMORY)
      expect(handed(provider, withNone)).not.toContain(MAY_SAVE_MEMORY)
    })
  }

  it('is never in the profile’s own file, which is shared by all its conversations', () => {
    expect(composeProfileBundle(withAProfile)).not.toContain(MAY_SAVE_MEMORY)
    expect(composeProfileBundle(withNone)).not.toContain(MAY_NOT_SAVE_MEMORY)
  })
})
