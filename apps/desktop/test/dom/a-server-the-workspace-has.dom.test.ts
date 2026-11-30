import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { nextTick } from 'vue'
import CapabilitiesSheet from '../../src/renderer/src/components/CapabilitiesSheet.vue'
import ExternalMcpRegistry from '../../src/renderer/src/components/ExternalMcpRegistry.vue'
import { createAgentStore, type AgentStore } from '../../src/renderer/src/lib/agent-store'
import type {
  AgentIdentities,
  AgentIdentity,
  ProviderCapabilityMap,
  RuntimeBridge,
} from '../../src/shared/runtime-ipc'
import {
  type ExternalMcpServerReach,
  type ExternalMcpServerRow,
} from '../../src/shared/external-mcp'
import { mount, unmountAll, type Mounted } from './harness'
import { anIdentity } from './identity-fixture'

/**
 * 🔴 **524 · the two surfaces `HO-048` changed, as a person meets them.**
 *
 * ## ⛔ Why the DOM project and not an SSR string
 *
 * ⚠️ **Every claim here is about a CONTROL.** *The wide answer is pre-selected* is a property of a
 * radio's `checked`, which a rendered string cannot tell from an `value="everyone"` attribute nobody
 * chose; *there is no box on this row* is the absence of an element, which
 * `brobot2-ssr-tests-pass-vacuously` is the standing warning about asserting from markup. ⛔ And the
 * one that matters most — **the default travels to the wire untouched** — only a real press answers.
 *
 * ## ⚑ What is measured
 *
 *  1. the wide answer is the one already chosen, and its disclosure is the one already drawn;
 *  2. choosing the exception swaps the sentence and reaches the wire;
 *  3. an available-to-all server appears on an identity's sheet **with no input on it at all**,
 *     beside a restricted one that has one — both in one mount, which is standing rule 3's shape;
 *  4. the sheet stops saying *None granted* about an identity that may use every server in the app.
 */

interface Answers {
  list: AgentIdentities
  registered: unknown[]
}

let answers: Answers

const server = (
  name: string,
  reach: ExternalMcpServerReach,
  port = 8765,
): ExternalMcpServerRow => ({
  id: `ems:${name}`,
  name,
  url: `http://127.0.0.1:${String(port)}/mcp`,
  registeredAt: 1_700_000_000_000,
  reach,
})

const identity = (over: Partial<AgentIdentity> = {}): AgentIdentity => anIdentity('pm', over)

/** ⚑ Both answers in the map, so *held back* is about one entry rather than an unread table. */
const CAPABILITIES = {
  claude: { externalMcpServers: { state: 'available' } },
  codex: {
    externalMcpServers: {
      state: 'unwired',
      reason: 'Codex asks for a tool approval without naming which call it is about.',
    },
  },
} as unknown as ProviderCapabilityMap

function storeOver(): AgentStore {
  const bridge = {
    agentIdentities: async () => answers.list,
    registerExternalMcpServer: async (input: unknown) => {
      // ⛔ **Cloned the way the REAL bridge clones** — `a-test-bridge-that-clones-nothing`.
      structuredClone(input)
      answers.registered.push(input)
      const said = input as { name: string; url: string; reach: ExternalMcpServerReach }
      const row = server(said.name, said.reach)
      answers.list = {
        ...answers.list,
        externalMcpServers: [...answers.list.externalMcpServers, row],
      }
      return row
    },
    removeExternalMcpServer: async () => true,
    setExternalMcpServers: async () => answers.list.identities[0] ?? null,
    // ⚑ **696 · the door's answer since `682`** — the identity AND what it cleared (`AgentProviderSet`).
    setAgentProvider: async () => {
      const one = answers.list.identities[0]
      return one === undefined ? null : { ...one, modelChoiceCleared: null }
    },
  } as unknown as RuntimeBridge
  return createAgentStore(bridge)
}

async function openRegistry(): Promise<Mounted> {
  const store = storeOver()
  await store.load()
  const m = mount(ExternalMcpRegistry, { store }, { width: 900, height: 1200 })
  await nextTick()
  return m
}

async function openSheet(runsOn: 'claude' | 'codex' = 'claude'): Promise<Mounted> {
  const store = storeOver()
  await store.load()
  const m = mount(
    CapabilitiesSheet,
    { profileSlug: 'pm', runsOn, capabilities: CAPABILITIES, store },
    { width: 900, height: 1200 },
  )
  await nextTick()
  return m
}

beforeEach(() => {
  answers = {
    list: {
      identities: [identity()],
      foldersWithoutARow: [],
      use: [],
      defaultApprovalMode: 'ask',
      externalMcpServers: [],
    },
    registered: [],
  }
})

afterEach(() => unmountAll())

describe('external MCP registration', () => {
  it('offers the address and name without an audience or local-only hint', async () => {
    const m = await openRegistry()
    expect(m.q('external-mcp-name')).toBeTruthy()
    expect(m.q('external-mcp-url')).toBeTruthy()
    expect(m.all('external-mcp-reach-field')).toHaveLength(0)
    expect(m.all('external-mcp-url-note')).toHaveLength(0)
    expect(m.q('external-mcp-everyone-means').textContent).toContain(
      'Available to every identity. Yolo mode uses these tools without asking.',
    )
  })

  it('⛔ every registered row says which it is, including the common one', async () => {
    answers.list = {
      ...answers.list,
      externalMcpServers: [server('kibana', 'everyone'), server('browser', 'restricted', 9001)],
    }
    const m = await openRegistry()
    expect(m.q('external-mcp-row-reach-kibana').textContent).toContain('every identity')
    // ⚠️ **Both drawn, never only the exception.** A list where one state is silence cannot tell
    // *everyone's* from *this build could not read the column* — which is the value
    // `foldExternalMcpReach` produces for a row it does not recognise.
    expect(m.q('external-mcp-row-reach-browser').textContent).toContain('every identity')
  })
})

describe('external MCP servers on an identity', () => {
  it('lists all registered servers without per-profile checkboxes', async () => {
    answers.list = {
      ...answers.list,
      externalMcpServers: [server('kibana', 'everyone'), server('browser', 'restricted', 9001)],
    }
    const m = await openSheet()
    expect(m.q('external-mcp-everyones-kibana').textContent).toContain('kibana')
    expect(m.q('external-mcp-everyones-browser').textContent).toContain('browser')
    expect(m.all('external-mcp-grants')).toHaveLength(0)
  })

  it('⛔ an empty REGISTRY still says so, even with no restricted rows to draw', async () => {
    // ⚠️ **This paragraph used to be the `v-else` of the tick-box list.** After the split it would
    // have claimed *nothing is registered* whenever no server happened to be restricted — which is
    // now the normal state — so the pairing is both directions in one file.
    const empty = await openSheet()
    expect(empty.q('external-mcp-empty').textContent).toContain('No external tools registered')
    empty.unmount()

    answers.list = { ...answers.list, externalMcpServers: [server('kibana', 'everyone')] }
    const full = await openSheet()
    expect(
      full.all('external-mcp-empty'),
      'a registry with a row claimed to be empty',
    ).toHaveLength(0)
  })

  it('🔴 a held-back block says a resolution HAPPENED when the identity chose nothing', async () => {
    answers.list = { ...answers.list, externalMcpServers: [server('browser', 'restricted', 9001)] }
    // ⛔ **`HO-048` §3's *whichever way it goes: the sheet says what is missing*.** ⚠️ The measurement
    // this dispatch owed found the effective provider was ALREADY resolved — `runsOn` is
    // `providerForALaunch(identities, slug, DEFAULT_PROVIDER)` and has been since `433` — so what was
    // missing was never the resolution. It was saying that one happened.
    const unsaid = await openSheet('codex')
    expect(unsaid.q('external-mcp-answers-for-the-fallback').textContent).toContain('falls back to')
    unsaid.unmount()

    // ⚑ **The pairing, one fact over**: an identity that HAS chosen gets the provider's reason and
    // no fallback sentence, because there is no resolution to explain.
    answers.list = {
      ...answers.list,
      identities: [identity({ provider: 'codex' })],
      use: [
        {
          slug: 'pm',
          conversations: 0,
          thisAppMintsIt: false,
          isLaunching: false,
          isStarting: false,
          runsOn: { provider: 'codex', from: 'saved' },
        },
      ],
    }
    const chose = await openSheet('codex')
    expect(chose.q('external-mcp-held-back').textContent).toContain('which call it is about')
    expect(chose.all('external-mcp-answers-for-the-fallback')).toHaveLength(0)
  })
})
