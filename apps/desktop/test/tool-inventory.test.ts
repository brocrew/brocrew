import type { TranscriptEvent } from '../src/shared/conversation-events'
import { describe, expect, it } from 'vitest'
import {
  catalogue,
  inventorySummary,
  qualify,
  readInventory,
  splitQualified,
  statusWord,
  WHY_EVERY_CONVERSATION,
} from '../src/renderer/src/lib/tool-inventory'
import {
  boundInventory,
  qualifyWith as runtimeQualifyWith,
  splitQualified as runtimeSplitQualified,
} from '../../../packages/runtime/src/tool-inventory'
import { CLAUDE_TOOL_NAMING } from '../../../packages/runtime/src/claude/tool-naming'
import { publishedServerForDisplay } from '../../../packages/runtime/src/claude/inventory-display'
import { CODEX_TOOL_NAMING } from '../../../packages/runtime/src/codex/tool-naming'
import { applyEvent, createTranscript } from '../src/renderer/src/lib/transcript'
import { carryForward, foldWindow } from '../src/renderer/src/lib/transcript-window'
import type { RuntimeEventMessage } from '../src/shared/runtime-ipc'
import {
  CLAUDE_NAMING,
  DECLARED,
  EXTRA_TOOL,
  LEGACY_CODEX,
  PUBLISHED,
  registry,
} from './helpers/tool-inventory-fixture'

it('reads fictional naming from the runtime payload without merging colliding or malformed names', () => {
  const payload = boundInventory({
    naming: { prefix: 'wire:', separator: '/' },
    declared: {
      server: 'crew',
      tools: ['message_agent', 'a/b', 'missing'].map((name) => ({
        name,
        description: name,
        parameters: [],
      })),
    },
    published: {
      tools: [
        'wire:other/message_agent',
        'wire:crew/a/b',
        'wire:crew/message_agent',
        'wire:crew/unknown',
        'message_agent',
        'mcp__crew__message_agent',
        'wire:/message_agent',
        'wire:crew/',
      ],
      servers: [{ name: 'other', status: 'new-status' }],
    },
  })
  const state = createTranscript()
  applyEvent(state, { type: 'tool_inventory', ...payload, source: 'init' } as TranscriptEvent)
  const reading = readInventory(state.tools)
  expect(reading.own?.tools.map((tool) => [tool.name, tool.standing])).toEqual([
    ['message_agent', 'confirmed'],
    ['a/b', 'confirmed'],
    ['missing', 'offered'],
  ])
  expect(reading.unclaimed).toEqual(['wire:crew/unknown'])
  expect(reading.foreign).toEqual([
    { name: 'other', status: 'new-status', tools: ['wire:other/message_agent'] },
  ])
  expect(reading.builtins).toEqual([
    'message_agent',
    'mcp__crew__message_agent',
    'wire:/message_agent',
    'wire:crew/',
  ])
  expect(catalogue(reading).map((entry) => entry.name)).toEqual([
    'wire:crew/message_agent',
    'wire:crew/a/b',
    'wire:crew/missing',
    'wire:crew/unknown',
    'wire:other/message_agent',
    'message_agent',
    'mcp__crew__message_agent',
    'wire:/message_agent',
    'wire:crew/',
  ])
})

describe('what tools this conversation has (358)', () => {
  describe('the three states, and none of them may be drawn as another', () => {
    it('⛔ nobody has told us — and it does NOT read as a conversation with no tools', () => {
      const reading = readInventory(registry(null))
      expect(reading.kind).toBe('untold')
      expect(reading.own, 'there is nothing to list, because nothing was said').toBeNull()
      expect(reading.provenance).toContain('has not been told')
      // ⛔ **The pair.** "There is no list" must not be reachable by the sentence that means
      // "the list is empty" — `279` §2's rule, one state further on.
      expect(reading.provenance).not.toContain('no tool')
      expect(inventorySummary(reading)).toBe('not reported yet')
    })

    it('⛔ the provider publishes none — declared is shown, and confirmed by nothing', () => {
      const reading = readInventory(
        registry({ naming: LEGACY_CODEX, declared: DECLARED, published: null }),
      )
      expect(reading.kind).toBe('unpublished')
      expect(reading.own?.tools.map((tool) => tool.standing)).toEqual([
        'unconfirmable',
        'unconfirmable',
        'unconfirmable',
      ])
      // ⛔ **`null`, and it is not "disconnected".** Nothing reported, so there is no word to show.
      expect(reading.own?.status).toBeNull()
      expect(reading.provenance).toContain('publishes no tool inventory')
      expect(reading.provenance).toContain('nothing here is a confirmation')
      // ⚑ …and the built-in half is empty because nothing was published, not because the parse
      // failed: the declared half is fully populated in the same reading.
      expect(reading.builtins).toEqual([])
      expect(reading.own?.tools).toHaveLength(3)
      expect(inventorySummary(reading)).toBe(
        '3 declared by BroCrew, none confirmed by the provider',
      )
    })

    it('⚑ the provider published — the join is real, and it names the built-ins apart', () => {
      const reading = readInventory(
        registry({ naming: CLAUDE_NAMING, declared: DECLARED, published: PUBLISHED }),
      )
      expect(reading.kind).toBe('published')
      expect(reading.own?.status).toBe('connected')
      expect(reading.own?.tools.map((tool) => tool.standing)).toEqual([
        'confirmed',
        'confirmed',
        'confirmed',
      ])
      // ⛔ **The built-ins are the provider's own and are NOT counted as BroBot's** — the whole
      // reason the header button shows five and not thirty-seven.
      expect(reading.builtins).toEqual(['Bash', 'Read', 'Task'])
      expect(reading.foreign, 'our own server is not also a foreign one').toEqual([])
      expect(inventorySummary(reading)).toBe('3 of 3 BroCrew tools confirmed · 3 built-in')
    })
  })

  /**
   * 🔴 **The state this surface exists for**, and the one a fixture is most likely to pass over.
   */
  it('⛔ a tool BroBot declared that the agent did NOT list reads differently from one it did', () => {
    const partial = {
      tools: ['Bash', 'mcp__brobot__list_agents'],
      servers: [{ name: 'brobot', status: 'connected' }],
    }
    const reading = readInventory(
      registry({ naming: CLAUDE_NAMING, declared: DECLARED, published: partial }),
    )
    const standings = Object.fromEntries(
      (reading.own?.tools ?? []).map((tool) => [tool.name, tool.standing]),
    )
    // ⚠️ **Both halves in one assertion object**: the listed one is `confirmed` and the two the
    // child did not name are `offered`. A test that asserted only the second would be satisfied by
    // a reading that called EVERYTHING offered.
    expect(standings).toEqual({
      list_agents: 'confirmed',
      spawn_agent: 'offered',
      end_agent: 'offered',
    })
    expect(inventorySummary(reading)).toBe('1 of 3 BroCrew tools confirmed · 1 built-in')
  })

  it('names the server the agent connected to, and says so when the agent named none', () => {
    const noServerRow = readInventory(
      registry({
        naming: CLAUDE_NAMING,
        declared: DECLARED,
        published: { tools: PUBLISHED.tools, servers: [] },
      }),
    )
    // ⛔ The tools are still confirmed — they are in the list — but the CONNECTION is unreported,
    // and those are two different facts that a single "is it working" flag would have merged.
    expect(noServerRow.own?.status).toBeNull()
    expect(noServerRow.own?.tools.every((tool) => tool.standing === 'confirmed')).toBe(true)
    // …against the pair, where the row is there.
    expect(
      readInventory(registry({ naming: CLAUDE_NAMING, declared: DECLARED, published: PUBLISHED }))
        .own?.status,
    ).toBe('connected')
  })

  describe('other MCP servers the agent named', () => {
    it('lists a server BroBot did not declare, with its tools and its own word', () => {
      const reading = readInventory(
        registry({
          naming: CLAUDE_NAMING,
          declared: DECLARED,
          published: {
            tools: ['Bash', 'mcp__brobot__spawn_agent', 'mcp__github__create_issue'],
            servers: [
              { name: 'brobot', status: 'connected' },
              { name: 'github', status: 'needs-auth' },
            ],
          },
        }),
      )
      expect(reading.foreign).toEqual([
        { name: 'github', status: 'needs-auth', tools: ['mcp__github__create_issue'] },
      ])
      // ⚑ Ours is not among them, and its own tool did not leak into the foreign list.
      expect(reading.own?.name).toBe('brobot')
      expect(reading.builtins).toEqual(['Bash'])
    })

    it('⛔ a server with a status row and no tools, and one with tools and no status row', () => {
      // ⚠️ **Both, because deriving the list from either half alone would silently drop the other**
      // — `a-negative-is-only-as-strong-as-the-search-shape`.
      const reading = readInventory(
        registry({
          naming: CLAUDE_NAMING,
          declared: null,
          published: {
            tools: ['mcp__quiet__one'],
            servers: [{ name: 'silent', status: 'pending' }],
          },
        }),
      )
      expect(reading.foreign).toEqual([
        { name: 'quiet', status: '', tools: ['mcp__quiet__one'] },
        { name: 'silent', status: 'pending', tools: [] },
      ])
    })
  })

  describe('the connection word', () => {
    const claudeStatus = (status: string) =>
      statusWord(status, publishedServerForDisplay({ name: 'crew', status }).connectionKind)
    it('translates every word the pinned SDK declares', () => {
      expect(claudeStatus('connected')).toEqual({ label: 'connected', tone: 'ok', connected: true })
      expect(claudeStatus('failed').tone).toBe('bad')
      expect(claudeStatus('needs-auth').label).toBe('needs sign-in')
      expect(claudeStatus('pending').tone).toBe('wait')
      expect(claudeStatus('disabled').tone).toBe('off')
    })

    it('⛔ a word nobody enumerated is shown VERBATIM and is never counted as connected', () => {
      // `an-unenumerated-state-counts-as-success`, closed in the one place it could open here.
      expect(statusWord('quantum-entangled')).toEqual({
        label: 'quantum-entangled',
        tone: 'unknown',
        connected: false,
      })
      // ⚑ The pair: the function really does say `true` for something, so `false` above is a
      // ruling rather than a function that never says otherwise.
      expect(claudeStatus('connected').connected).toBe(true)
    })
  })

  describe('the spelling, which is data and never a provider', () => {
    it('⛔ a built-in is not a qualified name, on either convention', () => {
      expect(splitQualified(CLAUDE_NAMING, 'Bash')).toBeNull()
      expect(splitQualified(LEGACY_CODEX, 'shell')).toBeNull()
      // ⚠️ …and the pair, so "returns null" is not simply what this function always does.
      expect(splitQualified(CLAUDE_NAMING, 'mcp__x__y')).not.toBeNull()
    })

    it('⛔ the PREFIX is checked — a name that merely CONTAINS the separator is not a server', () => {
      // 🔴 **The state where the two readings diverge, and it is the only one.** Every ordinary
      // built-in — `Bash`, `Read`, `Task` — has no separator at all and answers `null` whether or
      // not the prefix is tested; a name with the separator and no prefix is what tells the two
      // apart. Without this case, dropping the prefix check is a mutation nothing can see.
      expect(splitQualified(CLAUDE_NAMING, 'some__builtin')).toBeNull()
      // …and one character apart, WITH the prefix, the very same shape is a server's tool.
      expect(splitQualified(CLAUDE_NAMING, 'mcp__some__builtin')).toEqual({
        server: 'some',
        tool: 'builtin',
      })
    })

    it('…and such a name is read as a built-in by the whole reading, not merely by the split', () => {
      // The same divergence, one level up: a published name with the separator and no prefix must
      // land in `builtins` rather than inventing a server called `some`.
      const reading = readInventory(
        registry({
          naming: CLAUDE_NAMING,
          declared: null,
          published: { tools: ['some__builtin', 'mcp__github__x'], servers: [] },
        }),
      )
      expect(reading.builtins).toEqual(['some__builtin'])
      expect(reading.foreign.map((one) => one.name)).toEqual(['github'])
    })

    it('keeps a tool name that contains the separator whole', () => {
      // The rule the docblock states: server is up to the FIRST separator, tool is the rest.
      expect(splitQualified(CLAUDE_NAMING, 'mcp__srv__a__b')).toEqual({
        server: 'srv',
        tool: 'a__b',
      })
    })

    it('round-trips: what `qualify` writes, `splitQualified` reads back', () => {
      for (const naming of [CLAUDE_NAMING, LEGACY_CODEX, CODEX_TOOL_NAMING]) {
        const written = qualify(naming, 'brobot', 'get_agent_status')
        expect(splitQualified(naming, written)).toEqual({
          server: 'brobot',
          tool: 'get_agent_status',
        })
      }
      expect(qualify(CLAUDE_NAMING, 'brobot', 'x')).not.toBe(qualify(LEGACY_CODEX, 'brobot', 'x'))
      expect(qualify(CLAUDE_NAMING, 'brobot', 'x')).toBe('mcp__brobot__x')
      expect(qualify(LEGACY_CODEX, 'brobot', 'x')).toBe('brobot__x')
    })

    it('a row carries the name the MODEL must say, not the bare one', () => {
      const claude = readInventory(
        registry({ naming: CLAUDE_NAMING, declared: DECLARED, published: PUBLISHED }),
      )
      const codex = readInventory(
        registry({ naming: LEGACY_CODEX, declared: DECLARED, published: null }),
      )
      expect(claude.own?.tools.map((tool) => tool.qualified)).toEqual([
        'mcp__brobot__list_agents',
        'mcp__brobot__spawn_agent',
        'mcp__brobot__end_agent',
      ])
      expect(codex.own?.tools.map((tool) => tool.qualified)).toEqual([
        'brobot__list_agents',
        'brobot__spawn_agent',
        'brobot__end_agent',
      ])
    })
  })

  it('⛔ …and it travels on the EVENT, not only in a hand-built registry', () => {
    // A cap that bit is carried from the adapter's frame, through the fold, to the reading.
    const state = createTranscript()
    applyEvent(state, {
      type: 'tool_inventory',
      naming: CLAUDE_NAMING,
      declared: null,
      published: { tools: ['Bash'], servers: [] },
      dropped: 7,
      source: 'init',
    } as TranscriptEvent)
    expect(state.tools.dropped).toBe(7)
    expect(readInventory(state.tools).dropped).toBe(7)
    // ⚑ The pair: a frame WITHOUT the field folds to 0 rather than to `undefined`, which is what
    // keeps the shortfall banner off an inventory that lost nothing.
    const clean = createTranscript()
    applyEvent(clean, {
      type: 'tool_inventory',
      naming: CLAUDE_NAMING,
      declared: null,
      published: { tools: ['Bash'], servers: [] },
      source: 'init',
    } as TranscriptEvent)
    expect(clean.tools.dropped).toBe(0)
  })

  it('runtime and renderer expose the same portable naming functions', () => {
    expect(splitQualified).toBe(runtimeSplitQualified)
    expect(qualify).toBe(runtimeQualifyWith)
    const CASES = [
      { naming: CLAUDE_NAMING, name: 'mcp__brobot__spawn_agent' },
      { naming: CLAUDE_NAMING, name: 'Bash' },
      { naming: CLAUDE_NAMING, name: 'some__builtin' },
      { naming: CLAUDE_NAMING, name: 'mcp__srv__a__b' },
      { naming: CLAUDE_NAMING, name: 'mcp__' },
      { naming: CLAUDE_NAMING, name: 'mcp____x' },
      { naming: LEGACY_CODEX, name: 'brobot__spawn_agent' },
      { naming: LEGACY_CODEX, name: 'shell' },
      { naming: LEGACY_CODEX, name: '__x' },
      { naming: CODEX_TOOL_NAMING, name: 'mcp__brobot__spawn_agent' },
      { naming: CODEX_TOOL_NAMING, name: 'brobot__spawn_agent' },
    ]
    for (const { naming, name } of CASES) {
      expect(splitQualified(naming, name), `split disagrees on ${name}`).toEqual(
        runtimeSplitQualified(naming, name),
      )
    }
    for (const naming of [CLAUDE_NAMING, LEGACY_CODEX, CODEX_TOOL_NAMING]) {
      expect(qualify(naming, 'brobot', 'spawn_agent')).toBe(
        runtimeQualifyWith(naming, 'brobot', 'spawn_agent'),
      )
    }
    // The samples cover a qualified tool, a built-in, and a name rejected by the prefix.
    expect(splitQualified(CLAUDE_NAMING, 'mcp__brobot__spawn_agent')).not.toBeNull()
    expect(splitQualified(CLAUDE_NAMING, 'some__builtin')).toBeNull()
    // …and the two CONSTANTS agree too, which is what the fixture values above stand in for.
    expect(CLAUDE_NAMING).toEqual(CLAUDE_TOOL_NAMING)
    expect(CODEX_TOOL_NAMING).toEqual(CLAUDE_NAMING)
  })

  it('⛔ the “why” sentence says what the code decides, not what the brief asked for', () => {
    expect(WHY_EVERY_CONVERSATION).toBe(
      'Every conversation gets the same tools. BroCrew still checks every call against its rules.',
    )
  })

  describe('the fold, and what survives a window release', () => {
    const event: TranscriptEvent = {
      type: 'tool_inventory',
      naming: CLAUDE_NAMING,
      declared: DECLARED as unknown as Extract<
        TranscriptEvent,
        { type: 'tool_inventory' }
      >['declared'],
      published: PUBLISHED,
      source: 'init',
    }

    it('a fresh transcript holds `null`, and the frame replaces it wholesale', () => {
      const state = createTranscript()
      expect(state.tools.set, 'nobody has told us, before any frame').toBeNull()
      applyEvent(state, event)
      expect(state.tools.set?.published?.tools).toEqual(PUBLISHED.tools)
      expect(state.tools.set?.declared?.tools).toHaveLength(3)
      // ⛔ REPLACE: a second, smaller frame does not leave the first one's rows behind.
      applyEvent(state, { ...event, published: { tools: ['Bash'], servers: [] } })
      expect(state.tools.set?.published?.tools).toEqual(['Bash'])
      expect(state.tools.set?.published?.servers).toEqual([])
    })

    it('⛔ `published: null` is COPIED, never normalized into an empty inventory', () => {
      const state = createTranscript()
      applyEvent(state, { ...event, naming: LEGACY_CODEX, published: null })
      expect(state.tools.set?.published).toBeNull()
      // ⚑ The pair, through the same fold: a real publication lands as itself.
      const other = createTranscript()
      applyEvent(other, event)
      expect(other.tools.set?.published).not.toBeNull()
    })

    /**
     * The hand-written carry must retain the registry when no later row restates it: adapters can
     * deduplicate unchanged inventory, so rebuilding from retained rows alone would lose the set.
     */
    it('⛔ survives a window release, which no compiler could have checked', () => {
      const state = createTranscript()
      applyEvent(state, event, 1_700_000_000_000)
      expect(state.tools.set?.declared?.tools).toHaveLength(3)

      // A retained run that restates nothing about tools — the release case.
      const retained: RuntimeEventMessage[] = [
        {
          sessionId: 'sess_1',
          ordinal: 900,
          at: 1,
          event: { type: 'status', state: 'idle' } as TranscriptEvent,
        },
      ]
      const carried = carryForward(state, retained)
      const rebuilt = foldWindow(retained, null, carried)
      expect(rebuilt.tools.set?.declared?.tools.map((tool) => tool.name)).toEqual([
        'list_agents',
        'spawn_agent',
        'end_agent',
      ])
      expect(rebuilt.tools.set?.published?.tools).toEqual(PUBLISHED.tools)
      expect(rebuilt.tools.set?.naming).toEqual(CLAUDE_NAMING)
      // The moment comes across with the set, not `retained`'s `at` of 1 nor a clock of its own.
      expect(rebuilt.tools.at, 'the carry dropped the moment').toBe(1_700_000_000_000)

      // ⛔ **The pair, and it is what makes the assertion above a carry rather than a re-fold.** A
      // state that never held an inventory rebuilds to `null` through the SAME two calls — so the
      // rows above came across the release rather than being produced by `retained`.
      const empty = createTranscript()
      const rebuiltEmpty = foldWindow(retained, null, carryForward(empty, retained))
      expect(rebuiltEmpty.tools.set).toBeNull()
      expect(rebuiltEmpty.tools.at).toBeNull()
    })

    /* ─────────────────────────── 444 relay 1 · the moment the count was true ────────────── */

    /** The envelope supplies the recorded moment; replay never substitutes a fold-time clock. */
    it('🔴 the fold keeps the envelope’s moment, and has none of its own', () => {
      const state = createTranscript()
      expect(state.tools.at, 'a fresh transcript has no moment either').toBeNull()
      applyEvent(state, event, 1_700_000_000_000)
      expect(state.tools.at).toBe(1_700_000_000_000)

      // ⛔ **The pair, and it is the arm two real callers take.** `ChildWorkViewer` folds bare
      // events with no envelope; a fold with no clock must land `null` rather than `0`, which
      // would draw as 1 January 1970 on any surface that formats it.
      const clockless = createTranscript()
      applyEvent(clockless, event)
      expect(clockless.tools.set, 'the frame still folded').not.toBeNull()
      expect(clockless.tools.at).toBeNull()
    })

    /**
     * A launch keeps its original set and moment; a reopened conversation takes the latest row.
     * Distinct timestamps make replacement observable rather than comparing a value with itself.
     */
    it('🔴 a conversation never reopened keeps its launch moment; a reopened one takes the new row’s', () => {
      const launched = createTranscript()
      applyEvent(launched, event, 1_700_000_000_000)
      const before = readInventory(launched.tools)

      // …the same conversation, reopened: `agentToolsFor` runs again at `reopenSession` and the
      // adapter re-states the inventory from the rebuilt set.
      const reopened = createTranscript()
      applyEvent(reopened, event, 1_700_000_000_000)
      applyEvent(
        reopened,
        { ...event, declared: { ...DECLARED, tools: [...DECLARED.tools, EXTRA_TOOL] } as never },
        1_700_000_600_000,
      )
      const after = readInventory(reopened.tools)

      expect(before.own?.tools.length, 'the launch reading').toBe(3)
      expect(after.own?.tools.length, 'the reopened reading').toBe(4)
      expect(before.at).toBe(1_700_000_000_000)
      expect(after.at).toBe(1_700_000_600_000)
      // ⛔ **No `not.toBe(before.at)` here.** It would be entailed by the two lines above and could
      // never fire while they pass — a decorative pair. ⚑ **The discrimination is the COUNT beside
      // the MOMENT**: a fold that took the new row's tools and kept the old row's stamp passes
      // either assertion alone and fails them together.
      expect(before.own?.tools.map((tool) => tool.name)).not.toContain(EXTRA_TOOL.name)
    })

    it('⛔ the carry is a COPY, not an alias — two folds cannot share one array', () => {
      const state = createTranscript()
      applyEvent(state, event)
      const rebuilt = foldWindow([], null, carryForward(state, []))
      // ⚠️ **Identity, not contents.** The outgoing state stays reachable for the length of the
      // call, and a shared array is a way for two folds to disagree later for no reason — the rule
      // `carryForward` states for the five registries above this one.
      expect(rebuilt.tools.set?.published?.tools).not.toBe(state.tools.set?.published?.tools)
      expect(rebuilt.tools.set?.published?.servers).not.toBe(state.tools.set?.published?.servers)
      expect(rebuilt.tools.set?.declared?.tools).not.toBe(state.tools.set?.declared?.tools)
      // …and the copy really is equal, so `not.toBe` above is about identity rather than about a
      // carry that dropped the rows altogether.
      expect(rebuilt.tools.set?.published?.tools).toEqual(PUBLISHED.tools)
    })
  })
})

/* ═════════════════════════════════════════════════════════════════════════════════════════════
   392 · the catalogue the workbench browses, and the vocabularies it may not cross
   ═════════════════════════════════════════════════════════════════════════════════════════════ */
