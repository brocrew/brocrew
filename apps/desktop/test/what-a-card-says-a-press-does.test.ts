import { describe, expect, it } from 'vitest'
import { ALWAYS_HONOURED, PLAN_CONSENTS, permissionOutcomeSchema } from '@brobot2/runtime'
import { holdTheCatalogue } from './lib/answered-catalogue'
import { permissionOffer } from '../src/renderer/src/lib/permission-offer'
import { answerLabel, whatAPressDoes } from '../src/renderer/src/lib/permission-words'
import type {
  PermissionRequestEvent,
  UserInputRequestEvent,
} from '../src/renderer/src/lib/transcript'
import {
  ANSWER_SENDS_THE_FORM,
  userInputOffer,
  whatThisAnswerDoes,
  type AttentionDecision,
  type ConsentAsked,
} from '../src/renderer/src/lib/user-input-offer'

const asking = (over: Partial<UserInputRequestEvent> = {}): UserInputRequestEvent => ({
  type: 'user_input_request',
  id: 'req_1',
  prompt: 'the agent asks',
  questions: [],
  ...over,
})

/** Keyed by the type, so a new consent does not compile until it is listed here. */
const EVERY_CONSENT: Record<ConsentAsked, true> = {
  'access-for-this-turn': true,
  'start-planning': true,
  'stop-planning': true,
  'a-consent-this-window-cannot-name': true,
}
const CONSENTS = Object.keys(EVERY_CONSENT) as ConsentAsked[]

const REQUEST_FOR: Readonly<Record<ConsentAsked, UserInputRequestEvent>> = {
  'access-for-this-turn': asking({ permission: { paths: [], network: false } }),
  'start-planning': asking({ consent: 'start-planning' }),
  'stop-planning': asking({ consent: 'stop-planning' }),
  'a-consent-this-window-cannot-name': asking(),
}

describe('the sentence a card draws is the sentence the queue draws', () => {
  it('`positiveDoes` is `whatThisAnswerDoes` of the decision the overview is handed', () => {
    expect(CONSENTS).toHaveLength(PLAN_CONSENTS.length + 2)
    for (const consent of CONSENTS) {
      const offer = userInputOffer(REQUEST_FOR[consent])
      const approve = offer.decisions[0]
      expect(approve).toMatchObject({ kind: 'approve', consent })
      expect(offer.positive).toBe('Approve')
      expect(offer.positiveDoes).toBe(whatThisAnswerDoes(approve as AttentionDecision))
    }
  })

  it('the four consents say four different things', () => {
    const said = CONSENTS.map((consent) => userInputOffer(REQUEST_FOR[consent]).positiveDoes)
    expect(new Set(said).size).toBe(CONSENTS.length)
  })

  it('`rejectDoes` is the reject arm, on every shape of request', () => {
    const rejectSays = whatThisAnswerDoes({ kind: 'reject', label: 'Reject' })
    for (const request of [
      asking(),
      asking({ questions: [{ id: 'q', prompt: 'pick', options: [{ label: 'Yes' }] }] }),
      asking({ questions: [{ id: 'q', prompt: 'type', options: [] }] }),
    ]) {
      expect(userInputOffer(request).rejectDoes).toBe(rejectSays)
    }
  })

  it('a request with questions says what the form sends, not what one option does', () => {
    const offer = userInputOffer(
      asking({ questions: [{ id: 'q', prompt: 'pick', options: [{ label: 'Yes' }] }] }),
    )
    expect(offer.positive).toBe('Answer')
    expect(offer.positiveDoes).toBe(ANSWER_SENDS_THE_FORM)
    expect(offer.decisions.map(whatThisAnswerDoes)).not.toContain(offer.positiveDoes)
  })
})

describe('the line under a permission’s answer', () => {
  const request = (over: Partial<PermissionRequestEvent> = {}): PermissionRequestEvent => ({
    type: 'permission_request',
    id: 'req_1',
    kind: 'command',
    action: 'Bash',
    detail: 'git commit',
    ...over,
    scope: {
      cwd: '/work',
      paths: [],
      networkHosts: [],
      persistence: 'always',
      amendments: [],
      availableDecisions: permissionOutcomeSchema.options,
      underDisclosed: false,
      ...over.scope,
    },
  })
  const granting = (grants: PermissionRequestEvent['scope']['grants']) =>
    request({ scope: { ...request().scope, grants } })

  it('says something else for each answer; stopping says it all in its label', () => {
    const said = permissionOutcomeSchema.options.map((outcome) =>
      whatAPressDoes(outcome, request()),
    )
    expect(new Set(said).size).toBe(said.length)
    expect(said.filter((says) => says === null)).toHaveLength(1)
    expect(whatAPressDoes('cancel', request())).toBeNull()
    expect(answerLabel('cancel', request())).toBe('Stop the agent')
  })

  it('never says the agent stops where it goes on', () => {
    const goesOn = request({ cancelStopsNothing: true })
    expect(answerLabel('cancel', goesOn)).toBe('Cancel request')
    expect(whatAPressDoes('cancel', goesOn)).toBe('The agent goes on.')
    expect(whatAPressDoes('deny', goesOn)).toBe('Not this time.')
  })

  it('says of an answer for the conversation that it ends with a pause, where the provider says so', () => {
    holdTheCatalogue()
    const here = request({
      scope: { grants: { allow_for_session: [{ kind: 'directory', path: '/b' }] } } as never,
    })
    const says = (provider: 'claude' | 'codex' | null) =>
      whatAPressDoes('allow_for_session', here, null, provider)
    for (const provider of ['claude', 'codex'] as const)
      expect(says(provider)).toBe(
        'In this conversation: working in /b. After a longer pause it asks again.',
      )
    expect(says(null)).toBe('In this conversation: working in /b.')
  })

  it.each([
    ['one file', ['/a'], undefined, 'changing and deleting this file'],
    ['several', ['/a', '/b'], undefined, 'changing and deleting these files'],
    ['files nobody named', [], undefined, 'changing and deleting the same files'],
    ['a whole folder besides', ['/a'], '/w', 'what the provider’s rule covers'],
  ])(
    'says that Codex’s answer for the conversation covers the same files: %s',
    (_, paths, grantRoot, covers) => {
      holdTheCatalogue()
      const asked = request({ kind: 'file', scope: { paths, grantRoot } as never })
      expect(whatAPressDoes('allow_for_session', asked, null, 'codex')).toContain(
        `In this conversation: ${covers}.`,
      )
    },
  )

  it('says that the agent stops at Deny where its provider ends the turn', () => {
    expect(whatAPressDoes('deny', request({ denyEndsTheTurn: true }))).toBe(
      'Not this time, and the agent stops.',
    )
  })

  it.each([
    [
      'a command by its start, without the folders of its program',
      {
        allow_always: [{ kind: 'command-prefix', prefix: ['C:\\Git\\bin\\git.exe', 'commit'] }],
        alwaysFor: 'this-agent',
      },
      'From now on for Ada, commands starting with git.exe commit.',
    ],
    [
      'a long start in full',
      { allow_always: [{ kind: 'command-prefix', prefix: ['git', 'push', 'x'.repeat(80)] }] },
      `From now on, commands starting with git push ${'x'.repeat(80)}.`,
    ],
    [
      'the command above it, where the rule is all of it',
      { allow_always: [{ kind: 'command-prefix', prefix: ['/bin/bash', '-lc', 'git commit'] }] },
      'From now on, this command, and any that starts with the whole of it.',
      `/bin/bash -lc "git commit"`,
    ],
    [
      'a rule for this folder, and what else it opens in this conversation',
      {
        allow_always: [{ kind: 'tool', tool: 'Bash', content: 'npm run test:*' }],
        allow_for_session: [
          { kind: 'mode', mode: 'acceptEdits' },
          { kind: 'directory', path: '/work' },
        ],
        alwaysFor: 'this-folder',
      },
      'From now on in this folder: commands starting with npm run test. In this conversation also: changing and deleting any file in its folders.',
    ],
    [
      'nothing more where only its own folder is added',
      {
        allow_always: [{ kind: 'tool', tool: 'Bash', content: 'ls -la' }],
        allow_for_session: [{ kind: 'directory', path: '/work/' }],
        alwaysFor: 'this-folder',
      },
      'From now on in this folder: the command ls -la.',
    ],
    [
      'a tool, for the agent by name',
      {
        allow_always: [{ kind: 'tool', server: 'mail', tool: 'send' }],
        alwaysFor: 'this-agent',
      },
      'From now on for Ada: every send call on mail.',
    ],
    [
      'the pages of one site',
      {
        allow_always: [{ kind: 'tool', tool: 'WebFetch', content: 'domain:example.com' }],
        alwaysFor: 'this-folder',
      },
      'From now on in this folder: reading web pages on example.com.',
    ],
    ['a rule nobody named', undefined, 'From now on: what the provider’s rule covers.'],
  ] as const)('Always allow says %s', (_, grants, says, detail: string = 'git commit') => {
    const asked = {
      ...granting(grants as PermissionRequestEvent['scope']['grants']),
      detail,
    }
    expect(whatAPressDoes('allow_always', asked, 'Ada')).toBe(says)
  })
})

describe('the Codex agent-tool card offers Cancel', () => {
  const AGENT_TOOL_OFFER = ['allow', ...ALWAYS_HONOURED] as const

  it('Cancel is in the row a surface draws for that card, and no session-wide grant', () => {
    const { row } = permissionOffer(AGENT_TOOL_OFFER)
    expect(row).toContain('cancel')
    expect(row).toContain('deny')
    expect(row).toContain('allow')
    expect(row).not.toContain('allow_for_session')
    expect(row).not.toContain('allow_all_for_session')
  })

  it('a set without cancel draws no Cancel', () => {
    expect(permissionOffer(['allow', 'deny']).row).not.toContain('cancel')
  })
})
