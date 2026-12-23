import { publishedServerForDisplay } from '../../../../packages/runtime/src/claude/inventory-display'
import { page } from 'vitest/browser'
import { defineComponent, h, nextTick, type PropType } from 'vue'
import OverlayHost from '../../src/renderer/src/components/OverlayHost.vue'
import AgentInputPopup from '../../src/renderer/src/components/AgentInputPopup.vue'
import { createTranscript, type ToolRegistry } from '../../src/renderer/src/lib/transcript'
import { mount, unmountAll } from './harness'

/**
 * The tools workbench inside "Instructions, memory and tools", where the app draws it, the
 * registries it is shown, and the helpers that open and measure it.
 */

const ORIGINAL = { width: window.innerWidth, height: window.innerHeight }

export async function cleanUp(): Promise<void> {
  unmountAll()
  delete (window as { api?: unknown }).api
  await page.viewport(ORIGINAL.width, ORIGINAL.height)
}

/** The popup while what the agent was given is still being read, which already shows the tools. */
const Popup = defineComponent({
  name: 'ToolsInTheirPopup',
  props: { tools: { type: Object as PropType<ToolRegistry>, required: true } },
  setup: (props) => () =>
    h(
      OverlayHost,
      { label: 'A sheet' },
      {
        default: () => [
          h(AgentInputPopup, {
            sessionId: 'sess_1',
            provider: 'claude',
            who: 'Ada',
            profile: null,
            state: { ...createTranscript(), tools: props.tools },
            startLoaded: true,
          }),
        ],
      },
    ),
})

export const CLAUDE_NAMING = { prefix: 'mcp__', separator: '__' }
export const CODEX_NAMING = { prefix: '', separator: '__' }

/**
 * THREE of the app's declared tools, verbatim — `spawn_agent` keeps all seven arguments, which is
 * the row the parameter table is measured on.
 *
 * 🔴 **Leaving two out is NOT free, and the first version of this comment said it was.** Against
 * {@link PUBLISHED_37}, which carries five `mcp__brobot__` names, a three-tool declaration puts
 * every fixture in this file permanently into the `unclaimed` state — the child naming tools under
 * BroBot's own server that BroBot's declaration does not carry. ⚠️ That is not a side effect: it is
 * why `entries.length` is 37 rather than 35, and it is asserted by name in §5. Found in review,
 * which read the comment against the arithmetic.
 */
export const DECLARED = {
  server: 'brobot',
  instructions: 'These tools reach the app you are running inside.',
  tools: [
    {
      name: 'list_agents',
      // ⚑ **Copied from the shipped tool, verbatim** (433) — this fixture is what a PROVIDER
      // declares, so it is an input rather than an assertion, and a stale copy of a retired
      // sentence is a fixture describing an app that no longer exists.
      description:
        'List the agents you can see: every conversation this app will let you name, including your own. This is what the app is running now, so a conversation that has ended is not here, and one from an earlier run is here only if it has been reopened. An id this list omits cannot be reached — every tool whose agent id comes from this list answers no-such-agent for it. The agents themselves outlive their conversations — list_profiles names the ones you may start, and starting one opens a new conversation rather than waking the old one. Seeing one is not permission to send to it — message_agent answers that separately. Reports who each one is — the name a person gave that agent, and the profile slug you would spawn it under — with its id, project, state and where it came from. A conversation this app cannot attribute is still listed, and says so rather than being given a name.',
      parameters: [
        {
          name: 'project',
          type: 'string',
          required: false,
          description: 'Only agents in this project. Omit for every agent you can see.',
        },
      ],
    },
    {
      name: 'spawn_agent',
      description:
        'Start a conversation running as an agent that already exists, so there is somebody to give work to. It brings no new agent into existence — create_agent is the verb for that — so the name must be one this app holds, and list_profiles names every one. The conversation begins idle and is sent nothing; message_agent is a separate act. Returns the new agent id, or a refusal naming the rule that stopped it.',
      parameters: [
        {
          name: 'profile_slug',
          type: 'string',
          required: true,
          description: 'Which agent identity to run as. It must already exist.',
        },
        {
          name: 'purpose',
          type: 'string',
          required: true,
          description: 'Why you are creating it. Recorded with the agent, forever.',
        },
        {
          name: 'project',
          type: 'string',
          required: false,
          description: 'Which project it belongs to.',
        },
        { name: 'provider', type: 'string', required: false },
        { name: 'model', type: 'string', required: false },
        {
          name: 'cwd',
          type: 'string',
          required: false,
          description: 'Working directory. Defaults to your own.',
        },
        {
          name: 'approval_mode',
          type: 'string',
          required: false,
          description: "'ask' or 'auto'. You may not give a child a laxer mode than your own.",
        },
      ],
    },
    {
      name: 'end_agent',
      description:
        'End an agent below you: one you created, or one those agents created in turn. Its transcript is kept.',
      parameters: [],
    },
  ],
}

/**
 * ⚑ **The real 37-name reading**, verbatim from a live Claude session — the
 * longest published list this app has ever seen, which is what makes the wrap assertion mean
 * something.
 */
export const PUBLISHED_37 = [
  'Task',
  'AskUserQuestion',
  'Bash',
  'CronCreate',
  'CronDelete',
  'CronList',
  'DesignSync',
  'Edit',
  'EnterPlanMode',
  'EnterWorktree',
  'ExitPlanMode',
  'ExitWorktree',
  'Monitor',
  'NotebookEdit',
  'PushNotification',
  'Read',
  'RemoteTrigger',
  'ReportFindings',
  'ScheduleWakeup',
  'SendMessage',
  'Skill',
  'TaskCreate',
  'TaskGet',
  'TaskList',
  'TaskOutput',
  'TaskStop',
  'TaskUpdate',
  'ToolSearch',
  'WebFetch',
  'WebSearch',
  'Workflow',
  'Write',
  'mcp__brobot__end_agent',
  'mcp__brobot__get_agent_status',
  'mcp__brobot__list_agents',
  'mcp__brobot__message_agent',
  'mcp__brobot__spawn_agent',
]

/**
 * A fixed 2023 statement instant makes the as-of assertion distinguish recorded time from now.
 * The earlier 2026 fixture accidentally let Date.now() satisfy its year assertion in 2026.
 */
export const STATED_AT = Date.UTC(2023, 4, 17, 9, 41, 7)

export const CLAUDE: ToolRegistry = {
  set: {
    naming: CLAUDE_NAMING,
    declared: DECLARED,
    published: {
      tools: PUBLISHED_37,
      servers: [publishedServerForDisplay({ name: 'brobot', status: 'connected' })],
    },
  },
  dropped: 0,
  at: STATED_AT,
}

export const CODEX: ToolRegistry = {
  set: { naming: CODEX_NAMING, declared: DECLARED, published: null },
  dropped: 0,
  at: STATED_AT,
}

// ⛔ Nothing reported ⇒ no set AND no moment; the two are one fact (444 relay 1).
export const UNTOLD: ToolRegistry = { set: null, dropped: 0, at: null }

/** ⛔ The child answered and named nothing — a report, and NOT the provider that never reports. */
export const EMPTY_REPORT: ToolRegistry = {
  set: { naming: CLAUDE_NAMING, declared: null, published: { tools: [], servers: [] } },
  dropped: 0,
  at: STATED_AT,
}

/** A published reading with another MCP server in it, which is the only source of standing-less rows. */
export const WITH_FOREIGN: ToolRegistry = {
  set: {
    naming: CLAUDE_NAMING,
    declared: DECLARED,
    published: {
      tools: ['Bash', 'mcp__brobot__spawn_agent', 'mcp__github__create_issue'],
      servers: [
        publishedServerForDisplay({ name: 'brobot', status: 'connected' }),
        publishedServerForDisplay({ name: 'github', status: 'needs-auth' }),
      ],
    },
  },
  dropped: 0,
  at: STATED_AT,
}

/**
 * 🔴 **A server the child NAMED and listed no tool under** — `readInventory` keeps it deliberately
 * (*"a status row with no tools … both real and both must appear"*) and `358`'s sheet drew it with
 * a `0` tally. The catalogue has a row per TOOL, so this reading produces none for it.
 */
export const SILENT_SERVER: ToolRegistry = {
  set: {
    naming: CLAUDE_NAMING,
    declared: DECLARED,
    published: {
      tools: ['Bash', 'mcp__brobot__spawn_agent'],
      servers: [
        publishedServerForDisplay({ name: 'brobot', status: 'connected' }),
        publishedServerForDisplay({ name: 'github', status: 'needs-auth' }),
      ],
    },
  },
  dropped: 0,
  at: STATED_AT,
}

/** The row selector: a catalogue row is keyed by the QUALIFIED name, which is what a provider lists. */
export const row = (qualified: string): string => `tool-${qualified}`
export const ours = (bare: string): string => row(`mcp__brobot__${bare}`)

export async function open(tools: ToolRegistry, width = 1200, height = 808) {
  await page.viewport(width, height)
  ;(window as { api?: unknown }).api = {
    runtime: { whatThisAgentWasGiven: () => new Promise(() => {}) },
  }
  // ⚠️ The box is 10px because the sheet must never be measured against it: `OverlayHost` is
  // `position: fixed`, so a wide host div would silently supply the width the viewport should.
  const m = mount(Popup, { tools }, { width: 10, height: 10 })
  await nextTick()
  return { m, sheet: m.q('session-tools'), popup: m.q('input-popup') }
}

export async function type(input: HTMLElement, text: string): Promise<void> {
  const field = input as HTMLInputElement
  field.value = text
  field.dispatchEvent(new Event('input', { bubbles: true }))
  await nextTick()
}

/** Every element inside the sheet whose content is wider than the box it is drawn in. */
export function overflowing(root: HTMLElement): string[] {
  const named = (el: Element): string => {
    const cy = el.getAttribute('data-cy')
    if (cy) return `[data-cy=${cy}]`
    const cls = typeof el.className === 'string' ? el.className.split(' ')[0] : ''
    return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ''}`
  }
  const contained = (el: Element): boolean => {
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return true
    const overflowX = getComputedStyle(el).overflowX
    return overflowX === 'hidden' || overflowX === 'clip'
  }
  return [root, ...root.querySelectorAll('*')]
    .filter((el) => el.scrollWidth > el.clientWidth + 1 && !contained(el))
    .map((el) => `${named(el)} — ${el.scrollWidth}px of content in ${el.clientWidth}px`)
}

/* ───────────────────────────────────────────────── §1 · the geometry the app really opens at ── */
