import { describe, expect, it } from 'vitest'
import {
  catalogue,
  filterCatalogue,
  inventoryAsOf,
  inventorySummary,
  readInventory,
  standingChoices,
  TOOLS_ARE_AS_OF_A_STATEMENT,
  type CatalogEntry,
  type InventoryReading,
  type ToolStanding,
} from '../src/renderer/src/lib/tool-inventory'
import {
  CLAUDE_NAMING,
  DECLARED,
  LEGACY_CODEX,
  PUBLISHED,
  registry,
} from './helpers/tool-inventory-fixture'

/**
 * The tool catalogue and the moment an inventory reading is as of. Split from
 * `tool-inventory.test.ts` with every test name unchanged.
 */

describe('392 · the catalogue', () => {
  const claude = registry({ naming: CLAUDE_NAMING, declared: DECLARED, published: PUBLISHED })
  const codex = registry({ naming: LEGACY_CODEX, declared: DECLARED, published: null })

  it('⛔ every row BroBot did not declare has NO standing — an absent answer, not a fourth word', () => {
    const rows = catalogue(
      readInventory(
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
      ),
    )
    const by = (source: string): CatalogEntry[] => rows.filter((row) => row.source === source)

    // ⚑ The pair: our own rows DO carry one, so "null" below is about the source and not about a
    // catalogue that forgot to compute standing at all.
    expect(by('brobot').map((row) => row.standing)).toEqual(['offered', 'confirmed', 'offered'])
    expect(by('server').map((row) => row.standing)).toEqual([null])
    expect(by('builtin').map((row) => row.standing)).toEqual([null])

    // ⛔ **And `null` is the only absent field they share.** A foreign row still knows its server and
    // that server's own word — losing those would make it indistinguishable from a built-in.
    const foreign = by('server')[0]!
    expect(foreign.server).toBe('github')
    expect(foreign.serverStatus).toBe('needs-auth')
    expect(by('builtin')[0]!.server).toBeNull()
  })

  it('🔴 `[]` and `null` parameters are different absences, and one of them is BroBot’s own answer', () => {
    const rows = catalogue(readInventory(claude))
    const endAgent = rows.find((row) => row.bare === 'end_agent')!
    const builtin = rows.find((row) => row.source === 'builtin')!
    expect(endAgent.parameters, 'BroBot declared it and it takes nothing').toEqual([])
    expect(builtin.parameters, 'nobody publishes an argument list for a built-in').toBeNull()
    // ⛔ The same split on the sentence half: a description we hold, and one nobody holds.
    expect(rows.find((row) => row.bare === 'spawn_agent')!.description).toBe(
      'Create another agent.',
    )
    expect(builtin.description).toBeNull()
  })

  it('⛔ a server the child named with no status row is `null`, not an empty string', () => {
    const rows = catalogue(
      readInventory(
        registry({
          naming: CLAUDE_NAMING,
          declared: null,
          // A published tool under a server that has no status row at all — `readInventory` carries
          // it as `''`, and a template printing that would draw a chip with nothing in it.
          published: { tools: ['mcp__github__create_issue'], servers: [] },
        }),
      ),
    )
    expect(rows).toHaveLength(1)
    expect(rows[0]!.serverStatus).toBeNull()
  })

  /**
   * Catalogue conservation: every published name and every declared name appears exactly once.
   * This includes undeclared tools under our own server, which fit none of the other categories.
   */
  it('🔴 every published name reaches the catalogue exactly once, and so does every declared one', () => {
    const set = {
      naming: CLAUDE_NAMING,
      declared: DECLARED,
      published: {
        // `get_agent_status` is under OUR server and is NOT in `DECLARED` — the shape that vanished.
        tools: [
          'Bash',
          'mcp__brobot__spawn_agent',
          'mcp__brobot__get_agent_status',
          'mcp__github__create_issue',
        ],
        servers: [{ name: 'brobot', status: 'connected' }],
      },
    }
    const reading = readInventory(registry(set))
    const rows = catalogue(reading)

    expect(reading.unclaimed).toEqual(['mcp__brobot__get_agent_status'])
    const keys = rows.map((row) => row.key)
    expect(new Set(keys).size, 'a name is in the catalogue twice').toBe(keys.length)
    for (const name of set.published.tools)
      expect(keys, `${name} was published and is in no list`).toContain(name)
    for (const tool of DECLARED.tools)
      expect(keys, `${tool.name} was declared and is in no list`).toContain(
        `mcp__brobot__${tool.name}`,
      )
    // ⛔ …and nothing was invented: the catalogue is exactly the union of the two lists.
    expect(keys.length).toBe(
      new Set([
        ...set.published.tools,
        ...DECLARED.tools.map((tool) => `mcp__brobot__${tool.name}`),
      ]).size,
    )

    // ⛔ **It carries no standing**, because there is no declaration of ours to join to a listing.
    expect(rows.find((row) => row.key === 'mcp__brobot__get_agent_status')!.standing).toBeNull()
    // ⛔ **Its OWN source, not `brobot`.** Filed as `brobot` the surface put it under a heading
    // reading *"declared by BroBot"* beside a detail cell reading *"BroBot's own toolset"*, next to
    // a sentence saying BroBot never declared it — one row saying both. Found in review.
    expect(rows.find((row) => row.key === 'mcp__brobot__get_agent_status')!.source).toBe(
      'unclaimed',
    )
    // ⚑ The pair: a row BroBot really did declare, in the same reading, is `brobot`.
    expect(rows.find((row) => row.key === 'mcp__brobot__spawn_agent')!.source).toBe('brobot')
  })

  it('⛔ the summary says so out loud, and is silent when there is nothing to say', () => {
    const withUnclaimed = readInventory(
      registry({
        naming: CLAUDE_NAMING,
        declared: DECLARED,
        published: {
          tools: ['mcp__brobot__spawn_agent', 'mcp__brobot__get_agent_status'],
          servers: [{ name: 'brobot', status: 'connected' }],
        },
      }),
    )
    expect(withUnclaimed.unclaimed).toHaveLength(1)
    // ⚠️ **`the declaration does not carry` rather than `BroBot did not declare`**, because
    // `MAX_DECLARED_TOOLS` can truncate the declaration on the wire and the stronger sentence would
    // then be a false accusation. Found in review; the shortfall row tells the two apart.
    expect(inventorySummary(withUnclaimed)).toContain(
      '1 the agent named that BroCrew\u2019s declaration does not carry',
    )
    expect(inventorySummary(withUnclaimed)).not.toContain('did not declare')
    // ⚑ The pair, and it is the PRODUCTION reading: the two lists agree, so the clause is absent
    // rather than reading `0 the agent named…`.
    const ordinary = readInventory(claude)
    expect(ordinary.unclaimed).toEqual([])
    expect(inventorySummary(ordinary)).not.toContain('does not carry')
  })

  it('⛔ a name the provider published twice is ONE row — the key is documented unique', () => {
    // ⚠️ Nothing upstream deduplicates: the wire types the list `z.array(z.string())`, the bound
    // filters and slices, and the fold copies. Two rows under one `:key` is a render fault rather
    // than information. Found in review.
    const rows = catalogue(
      readInventory(
        registry({
          naming: CLAUDE_NAMING,
          declared: null,
          published: {
            tools: ['Bash', 'Bash', 'mcp__github__create_issue', 'mcp__github__create_issue'],
            servers: [{ name: 'github', status: 'connected' }],
          },
        }),
      ),
    )
    expect(rows.map((row) => row.key)).toEqual(['mcp__github__create_issue', 'Bash'])
    // ⚑ The pair: two DIFFERENT names are two rows, so this is identity and not a cap.
    const two = catalogue(
      readInventory(
        registry({
          naming: CLAUDE_NAMING,
          declared: null,
          published: { tools: ['Bash', 'Read'], servers: [] },
        }),
      ),
    )
    expect(two.map((row) => row.key)).toEqual(['Bash', 'Read'])
  })

  it('⛔ an empty status word is `null` on OUR server too, not only on a foreign one', () => {
    // ⚠️ `''` is legal on the wire — the schema clips a status word and does not require one — and
    // the first cut normalised it in the foreign branch and let BroBot's own through, which is
    // `an-exception-made-at-one-depth-of-a-walk`. Found in review.
    const empty = catalogue(
      readInventory(
        registry({
          naming: CLAUDE_NAMING,
          declared: DECLARED,
          published: {
            tools: ['mcp__brobot__spawn_agent'],
            servers: [{ name: 'brobot', status: '' }],
          },
        }),
      ),
    )
    expect(empty.map((row) => row.serverStatus)).toEqual([null, null, null])
    // ⚑ The pair: a real word survives, so this is about `''` and not about every status.
    const named = catalogue(
      readInventory(
        registry({
          naming: CLAUDE_NAMING,
          declared: DECLARED,
          published: {
            tools: ['mcp__brobot__spawn_agent'],
            servers: [{ name: 'brobot', status: 'connected' }],
          },
        }),
      ),
    )
    expect(named[0]!.serverStatus).toBe('connected')
  })

  it('the order is BroBot, then its strangers, then every other server, then the built-ins', () => {
    const rows = catalogue(
      readInventory(
        registry({
          naming: CLAUDE_NAMING,
          declared: DECLARED,
          published: {
            tools: [
              'Bash',
              'mcp__github__create_issue',
              'mcp__brobot__spawn_agent',
              'mcp__brobot__get_agent_status',
            ],
            servers: [{ name: 'github', status: 'connected' }],
          },
        }),
      ),
    )
    // ⛔ **All four sources**, in the order the sheet stacks them — a fixture that reached three of
    // them would have measured the order of three.
    expect(rows.map((row) => row.source)).toEqual([
      'brobot',
      'brobot',
      'brobot',
      'unclaimed',
      'server',
      'builtin',
    ])
  })

  describe('the filter, which is where a search can quietly reach a field we do not have', () => {
    const rows = catalogue(readInventory(claude))
    const names = (query: string, standing: 'all' | ToolStanding = 'all'): string[] =>
      filterCatalogue(rows, { query, standing }).map((row) => row.bare)

    it('searches names and descriptions, and the empty query is not a filter', () => {
      expect(names('')).toHaveLength(rows.length)
      expect(names('   '), 'whitespace is not a search').toHaveLength(rows.length)
      expect(names('spawn')).toEqual(['spawn_agent'])
      // ⚑ Matched on the DESCRIPTION alone — no row is named "another agent".
      expect(names('another agent')).toEqual(['spawn_agent'])
      expect(names('SPAWN'), 'case does not decide a match').toEqual(['spawn_agent'])
      // The qualified name is what is searched, so the server inside it is reachable without a
      // second field that could later disagree with the first.
      expect(names('mcp__brobot__')).toEqual(['list_agents', 'spawn_agent', 'end_agent'])
    })

    /**
     * ⛔ **TWO fields, and the negative names the shape it looked for.** A search that also swept a
     * row's `source` would return every built-in for the word `builtin` — a word that is in no name
     * and no description, so the query is only satisfiable by a field the search may not read.
     */
    it('⛔ searches the two fields and no third', () => {
      expect(names('builtin'), 'the search reached a row’s source').toEqual([])
      expect(names('brobot'), 'the search reached a row’s source').toEqual([
        'list_agents',
        'spawn_agent',
        'end_agent',
      ])
      // ⚑ The control: `brobot` above is matched by the qualified NAME, not by the source — so the
      // assertion is about which field answered, and `builtin` is the query where the two differ.
      expect(rows.filter((row) => row.source === 'builtin')).toHaveLength(3)
    })

    /**
     * 🔴 **The negative, with its search shape named** (standing rule 4).
     *
     * ⛔ **`382` measured `origin` as a field that never crosses into this app**, and v2.5.1 renders,
     * searches AND filters on it. The shape of answer this could have found is a `CatalogEntry` with
     * an origin-shaped field, or a `filterCatalogue` that reads one: so the assertion enumerates
     * every key a row HAS, rather than asking whether one key is missing.
     */
    it('⛔ every row has exactly nine fields and none of them is an origin', () => {
      const FIELDS = [
        'bare',
        'description',
        'key',
        'name',
        'parameters',
        'server',
        'serverStatus',
        'source',
        'standing',
      ].sort()
      // ⛔ **Every row, not `rows[0]`.** `catalogue` builds FOUR separate object literals and the
      // first is always a BroBot-declared one, so a field added to any of the other three — which
      // is exactly where an origin would live — was unmeasured. Found in review.
      const mixed = catalogue(
        readInventory(
          registry({
            naming: CLAUDE_NAMING,
            declared: DECLARED,
            published: {
              tools: [
                'Bash',
                'mcp__brobot__spawn_agent',
                'mcp__brobot__get_agent_status',
                'mcp__github__create_issue',
              ],
              servers: [{ name: 'brobot', status: 'connected' }],
            },
          }),
        ),
      )
      expect(
        [...new Set(mixed.map((row) => row.source))].sort(),
        'the fixture does not reach all four literals',
      ).toEqual(['brobot', 'builtin', 'server', 'unclaimed'])
      for (const row of mixed) expect(Object.keys(row).sort(), row.key).toEqual(FIELDS)
    })

    it('⛔ the standing filter hides the rows that have no standing, and the count says so', () => {
      const confirmed = filterCatalogue(rows, { query: '', standing: 'confirmed' })
      expect(confirmed.map((row) => row.bare)).toEqual(['list_agents', 'spawn_agent', 'end_agent'])
      // ⛔ Three of the six rows are gone and NOT because they failed a standing test — they have
      // none. The workbench's own count line is what keeps that from reading as "the agent has 3".
      expect(rows).toHaveLength(6)
      expect(confirmed.every((row) => row.standing === 'confirmed')).toBe(true)
    })

    it('the two controls compose rather than replace one another', () => {
      expect(names('agent', 'confirmed')).toEqual(['list_agents', 'spawn_agent', 'end_agent'])
      expect(names('bash', 'confirmed'), 'a built-in has no standing to match').toEqual([])
      expect(names('bash')).toEqual(['Bash'])
    })
  })

  describe('the six states, counted from the code rather than from a list', () => {
    /**
     * ⛔ **The compiler asks for every member, so a fourth cannot slip through** (392 §6). These two
     * records do not exist to be read — they exist so that adding a member to either union stops the
     * build here, at the file that enumerates them, rather than silently widening every loop below.
     */
    const READINGS: Record<InventoryReading['kind'], true> = {
      untold: true,
      unpublished: true,
      published: true,
    }
    const STANDINGS: Record<ToolStanding, true> = {
      confirmed: true,
      offered: true,
      unconfirmable: true,
    }

    it('⚑ three readings and three standings, and every standing belongs to exactly one reading', () => {
      // ⛔ Every standing this app can MINT appears under exactly one reading, and every choice a
      // reading offers is a standing that reading can really produce. Both directions, because one
      // of them alone is satisfied by a `standingChoices` that returns everything.
      const offered = new Set<string>()
      for (const kind of Object.keys(READINGS) as (keyof typeof READINGS)[]) {
        for (const choice of standingChoices(kind)) {
          expect(offered.has(choice), `${choice} is offered under two readings`).toBe(false)
          offered.add(choice)
        }
      }
      expect([...offered].sort()).toEqual(Object.keys(STANDINGS).sort())
      expect(standingChoices('untold'), 'untold has no list, so it has no standings').toEqual([])
    })

    /**
     * 🔴 **The census: what `readInventory` really mints under each reading.**
     *
     * ⛔ **Measured off the function, not off the table above.** `standingChoices` is a claim about
     * `readInventory`; this is the pair that checks the claim, so the two cannot drift apart into a
     * filter offering a standing the reading can never carry.
     */
    const minted = (reading: InventoryReading): string[] => [
      ...new Set(
        catalogue(reading).flatMap((row) => (row.standing === null ? [] : [row.standing])),
      ),
    ]

    it('⛔ every reading mints only the standings it offers', () => {
      const cases: [InventoryReading, string[]][] = [
        [readInventory(registry(null)), []],
        [readInventory(codex), ['unconfirmable']],
        [readInventory(claude), ['confirmed']],
        [
          readInventory(
            registry({
              naming: CLAUDE_NAMING,
              declared: DECLARED,
              published: { tools: [], servers: [] },
            }),
          ),
          ['offered'],
        ],
      ]
      for (const [reading, expected] of cases) {
        expect(minted(reading).sort(), `${reading.kind} minted the wrong standings`).toEqual(
          expected.sort(),
        )
        for (const standing of minted(reading))
          expect(
            standingChoices(reading.kind) as readonly string[],
            `${reading.kind} minted ${standing} and does not offer it`,
          ).toContain(standing)
      }
    })
  })

  /**
   * 🔴 **The safety sentence, asserted BY NAME** (standing rule 5, HO-013 §5).
   *
   * ⛔ **`the agent can call them` stood in this sentence until `392` and was two promises at once**:
   * that the declaration ARRIVED — the one thing an unpublished reading cannot know, and the
   * question `353` needed an investigation to answer for one run — and that a call would be
   * ADMITTED, which is a capability's answer and is not readable from this window.
   */
  describe('the unpublished sentence, which is the one a person could act on', () => {
    const sentence = readInventory(codex).provenance

    it('⛔ says it is not a confirmation, not complete, and not a list of what can be called', () => {
      expect(sentence).toContain('nothing here is a confirmation')
      expect(sentence).toContain('Not a complete account')
      expect(sentence).toContain('not a list of what it can call')
    })

    /**
     * 🔴 **The fourth clause, which was FALSE and which nothing pinned** (444 relay 1).
     *
     * ⛔ **It said the tools were declared *"when it started"*.** `agentToolsFor` runs at
     * `startSessionInProfile` AND at `reopenSession`, so a conversation opened out of the library
     * is handed TODAY's declaration — which is exactly the 15 → 16 a person saw and could not
     * explain. ⚠️ Its three neighbours above were asserted by name and this one was not, so
     * correcting it would otherwise have passed every existing test and been revertible in
     * silence.
     */
    it('🔴 …and it says WHICH launch, because a reopened conversation is handed today’s set', () => {
      expect(sentence).toContain('at its most recent launch')
      expect(sentence, 'the sentence a reopened conversation makes false').not.toContain(
        'when it started',
      )
      // ⚑ The pair, one fact over: the PUBLISHED sentence never made this claim, so the absence
      // above is about this reading rather than about a phrase no reading ever had.
      expect(readInventory(claude).provenance).not.toContain('most recent launch')
    })

    it('⛔ and makes neither of the two promises it used to', () => {
      expect(sentence, 'the delivery promise is back').not.toContain('can call them')
      // ⚑ The pair: the PUBLISHED sentence is a different sentence, so the three clauses above are
      // about this reading rather than about prose every reading happens to share.
      const published = readInventory(claude).provenance
      expect(published).not.toContain('Not a complete account')
      expect(published).toContain('Not from a config file')
    })
  })
})

describe('444 relay 1 · the inventory says as-of-when', () => {
  const WHEN = Date.UTC(2023, 4, 17, 9, 41, 7)

  describe('the moment, and the silence when there is none', () => {
    it('⛔ a reading with no moment draws NO line — never a zero and never 1970', () => {
      const nothing = readInventory(registry(null, 0, null))
      expect(nothing.at).toBeNull()
      expect(inventoryAsOf(nothing), 'an absent moment must be silence').toBeNull()
      // ⚑ **The pair, one fact over**: the SAME reading with a moment does produce a line, so the
      // `null` above is the absent-moment arm rather than a function that never answers.
      expect(inventoryAsOf(readInventory(registry(null, 0, WHEN)))).not.toBeNull()
    })

    /**
     * ⛔ **A moment the FORMATTER refuses draws nothing either** (444, found reviewing this diff).
     *
     * ⚑ **`at === null` is not the only absence.** `fullTime` answers the empty string for a NaN,
     * for `undefined`, and for anything past `Intl`'s TimeClip bound — and a guard on `null`
     * alone let those through as the dangling fragment `'Stated '`, which is non-null, so the
     * surface drew it. ⚠️ **It was rendering on screen in `overlays-on-paper.dom.test.ts`** the
     * whole time, through a `ToolRegistry` literal `vue-tsc` could not see.
     */
    it('⛔ …and a moment the formatter refuses is an absence, not a dangling `Stated `', () => {
      // ⚑ The three shapes `fullTime` refuses, from its own guard rather than from a guess.
      for (const refused of [Number.NaN, 8.64e15 + 1, -8.64e15 - 1]) {
        const reading = readInventory(registry(null, 0, refused))
        expect(reading.at, 'the reading dropped the value before the formatter saw it').toBe(
          refused,
        )
        expect(inventoryAsOf(reading), `${String(refused)} produced a line`).toBeNull()
      }
      // ⛔ **The pair, one fact over**: a good instant through the SAME call still produces one,
      // so the three nulls above are the refusal arm and not a function that stopped answering.
      const good = inventoryAsOf(readInventory(registry(null, 0, WHEN)))
      expect(good).not.toBeNull()
      expect(good, 'the guard swallowed the text as well as the time').toContain('Stated ')
    })

    it('🔴 …and the line carries the whole date, not a bare wall clock', () => {
      const line = inventoryAsOf(readInventory(registry(null, 0, WHEN)))
      expect(line).not.toBeNull()
      // ⛔ **Derived from the instant this test states**, never typed beside it: a conversation
      // launched yesterday and read today would show a bare `09:41` that a person reads as this
      // morning, and a locale-formatted date is the only thing that cannot be misread that way.
      expect(line, 'the year is missing, so the moment is ambiguous across days').toContain(
        String(new Date(WHEN).getFullYear()),
      )
      expect(line).toContain('Stated')
    })

    it('⛔ the moment reaches the reading from the registry, on every arm', () => {
      // ⚠️ Both return arms of `readInventory`, because a field copied into one of two branches is
      // the defect this file has caught twice (`one-failure-is-not-the-failure-shape`).
      expect(readInventory(registry(null, 0, WHEN)).kind).toBe('untold')
      expect(readInventory(registry(null, 0, WHEN)).at).toBe(WHEN)
      const told = registry(
        { naming: CLAUDE_NAMING, declared: DECLARED, published: PUBLISHED },
        0,
        WHEN,
      )
      expect(readInventory(told).kind).toBe('published')
      expect(readInventory(told).at).toBe(WHEN)
      const unpublished = registry(
        { naming: LEGACY_CODEX, declared: DECLARED, published: null },
        0,
        WHEN,
      )
      expect(readInventory(unpublished).kind).toBe('unpublished')
      expect(readInventory(unpublished).at).toBe(WHEN)
    })
  })

  describe('the sentence, whose load-bearing clauses are asserted by name', () => {
    it('🔴 it names the act that updates the count', () => {
      expect(TOOLS_ARE_AS_OF_A_STATEMENT).toContain('reopening it is what makes this current')
    })

    /**
     * ⛔ **And it names the act that does NOT** — measured, not assumed. A window reload
     * re-ATTACHES a held session (`handover: 'attached'`), which launches nothing and emits no
     * new inventory, so *"reopen"* meaning *"reload"* would be a remedy that does not work.
     * `425`'s rule applies to copy as much as to rails: tell them the act, or tell them nothing.
     */
    it('🔴 …and the act that does not', () => {
      expect(TOOLS_ARE_AS_OF_A_STATEMENT).toContain('Reloading the window does not')
    })

    /**
     * 🔴 **It may NOT say the provider published this.** Every count a person reads is the
     * DECLARED half — what BroBot handed over — and Codex's `published` is hard-coded `null` for
     * ever, so *"the provider published"* is false on one of the two engines. ⚑ The register is
     * still `observed`: the engine watched this conversation STATE its inventory.
     */
    it('⛔ it claims no provider publication, in any of the spellings that would', () => {
      const said = TOOLS_ARE_AS_OF_A_STATEMENT.toLowerCase()
      for (const spelling of [
        'provider published',
        'published by',
        'confirmed by',
        'the provider',
      ]) {
        expect(said, `the sentence claims ${spelling}`).not.toContain(spelling)
      }
    })
  })
})
