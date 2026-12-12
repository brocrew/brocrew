import { mkdirSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { claudeAutoMemoryIndex } from '@brobot2/runtime/claude'
import { codexMemorySummary } from '@brobot2/runtime/codex'
import { SUPPORTED_PROVIDERS } from '@brobot2/runtime'
import type { Provider } from '@brobot2/shared'
import { describe, expect, it } from 'vitest'
import {
  AGENT_MEMORY_NOTES_SHOWN,
  AGENT_MEMORY_TOTAL_CAP,
  composeSystemHint,
  INSTRUCTION_FILE_CAP,
  readSessionInstructions,
} from '../src/main/runtime/instructions'
import {
  installInstructionsFixture,
  cwd,
  home,
  providerHome,
  read,
  readLaunch,
  root,
  write,
} from './helpers/instructions-fixture'

/**
 * The memory files a session is launched with: who is told a recall or a memory write will show up,
 * a Claude profile's topic files, and the row the memory in the prompt earns. Split from
 * `instructions.test.ts` with every test name unchanged.
 */

installInstructionsFixture()

/**
 * 🔴 **319 §2.1 · whether the panel may point at a recall is decided per provider, and MEASURED.**
 *
 * ⛔ **A flag rather than a provider check on the panel**, which is `308`'s remedy: 318 shipped a
 * line under the memory rows saying *"Nothing here says which of these the agent has actually
 * looked up"*, and 319 made that a half-truth by putting the recall in the conversation — for the
 * one provider that publishes a citation. A panel that pointed unconditionally would promise the
 * OTHER provider's user a row that will never appear, which is `308`'s defect on `308`'s surface.
 *
 * ⚠️ **`false` is not "we do not know".** 318 measured both sides on a real child: the app-server
 * parses the model's own citation block into `agentMessage.memoryCitation` for one provider, and the
 * other preloads its memory index into its own system prompt with no tool and no citation at all.
 */
describe('who may be told a recall will show up (319)', () => {
  const RECALLS_REPORTED: Record<Provider, boolean> = {
    claude: false,
    codex: true,
    opencode: false,
  }

  for (const provider of SUPPORTED_PROVIDERS) {
    it(`${provider}: recallsReported is ${RECALLS_REPORTED[provider]}`, () => {
      const home = join(root, 'provider-homes', 'default', 'default', provider)
      mkdirSync(home, { recursive: true })
      expect(read({ provider, providerHome: home }).recallsReported).toBe(
        RECALLS_REPORTED[provider],
      )
    })
  }
})

/**
 * 🔴 **…and who may be told the WRITE will show up** (330 §4) — the same question, the other half of
 * the store, and the answers come out the other way round.
 *
 * The providers expose different evidence: one publishes a citation without a write item,
 * while the other publishes an ordinary write tool call without a citation. One flag cannot
 * represent both; memory actions need a second roster rather than a widened citation roster.
 */
describe('who may be told a memory write will show up (330)', () => {
  const WRITES_REPORTED: Record<Provider, boolean> = { claude: true, codex: false, opencode: true }

  for (const provider of SUPPORTED_PROVIDERS) {
    it(`${provider}: writesReported is ${WRITES_REPORTED[provider]}`, () => {
      const home = join(root, 'provider-homes', 'default', 'default', provider)
      mkdirSync(home, { recursive: true })
      expect(read({ provider, providerHome: home }).writesReported).toBe(WRITES_REPORTED[provider])
    })
  }
})

/* ------------- the half of Claude's memory nobody listed (322, friction log F8) */

/**
 * 🔴 **The panel named `MEMORY.md` and nothing else, and a real profile held three files** (322).
 *
 * ```text
 * 205 B    MEMORY.md                        ← the only one the panel listed
 * 1691 B   brobot-home-is-provider-home.md  ⛔ invisible
 * 263 B    user_reviewer_handle.md          ⛔ invisible
 * ```
 *
 * ⛔ **Two of three files and 1,954 of 2,159 bytes were in the store and off the screen.** 317 built
 * the panel and ruled which Codex files belong on it; the same ruling had never been applied to the
 * other provider, whose store is the same shape — an index the provider injects, and the memories it
 * points at, which the agent opens only if it chooses to.
 *
 * ⚑ **The boundary is measured, not assumed** (§3.1, and `probe:claude-memory-topics` is the
 * measurement). Three arms against a real 2.1.218 child in one session:
 *
 * ```text
 * CONTROL     a token that exists only in MEMORY.md         → answered, no tool at all
 * UNASKED     a token that exists only in a topic file      → "the actual codename value isn't
 *                                                              shown in the memory index provided
 *                                                              to me"   ⛔ not in the prompt
 * ON REQUEST  the same token, told it may look              → Read(<…>/release_codename.md), then
 *                                                              answered   ⚑ an ordinary file tool
 * ```
 */
describe('a Claude profile’s topic files (322)', () => {
  const memoryDir = (): string => join(claudeAutoMemoryIndex(providerHome), '..')
  const topic = (name: string): string => join(memoryDir(), name)
  const index = (): string => claudeAutoMemoryIndex(providerHome)
  const memory = () => read().agentMemory

  it('🔴 lists the index AND every memory beside it — the whole store, not one file', () => {
    write(index(), '- [Reviewer handle](user_reviewer_handle.md) — BROBOT-INDEX')
    write(topic('brobot-home-is-provider-home.md'), 'BROBOT-TOPIC-A')
    write(topic('user_reviewer_handle.md'), 'BROBOT-TOPIC-B')

    const rows = memory()

    expect(rows.map((r) => r.path)).toEqual([
      index(),
      topic('brobot-home-is-provider-home.md'),
      topic('user_reviewer_handle.md'),
    ])
    // …and the positive that stops this passing over an empty list (193): the bytes are really here.
    expect(rows.map((r) => r.text)).toEqual([
      '- [Reviewer handle](user_reviewer_handle.md) — BROBOT-INDEX',
      'BROBOT-TOPIC-A',
      'BROBOT-TOPIC-B',
    ])
  })

  it('⛔ the index is in the PROMPT and a topic file is not — the probe’s own finding', () => {
    write(index(), 'the index')
    write(topic('user_role.md'), 'a memory')

    expect(memory().map((r) => r.reach)).toEqual(['prompt', 'on-request'])
  })

  it('⚑ …and they are different KINDS, because they came through different doors', () => {
    write(index(), 'the index')
    write(topic('user_role.md'), 'a memory')

    // ⛔ Never `agent-memory-note`: that label says *"a note the agent was asked to write"*, which
    // is Codex's `memories__add_ad_hoc_note` and is false of a file the provider tells the model to
    // write unprompted.
    expect(memory().map((r) => r.kind)).toEqual(['agent-memory', 'agent-memory-topic'])
  })

  it('⚠️ by NAME, ascending — the only order these files have', () => {
    write(index(), 'the index')
    for (const name of ['zulu.md', 'alpha.md', 'mike.md']) write(topic(name), name)

    expect(
      memory()
        .slice(1)
        .map((r) => r.path),
    ).toEqual([topic('alpha.md'), topic('mike.md'), topic('zulu.md')])
  })

  it('⚠️ only `.md`, and never a subdirectory — the provider dictates the format', () => {
    write(index(), 'the index')
    write(topic('notes.txt'), 'not a memory')
    write(topic('user_role.md'), 'a memory')
    mkdirSync(topic('skills.md'), { recursive: true })

    expect(memory().map((r) => r.path)).toEqual([index(), topic('user_role.md')])
  })

  it('🔴 a profile with NO topic files renders exactly as it did before — §4’s rule', () => {
    write(index(), 'remembered: BROBOT-CANARY')

    const result = read()

    expect(result.agentMemory).toHaveLength(1)
    expect(result.agentMemory[0]?.kind).toBe('agent-memory')
    // ⛔ …and the note says nothing about a store this profile has not built. A sentence about an
    // index that points at nothing is 086 in the other direction — 317 M25's own defect class.
    expect(result.note).not.toContain('index')
    expect(result.refused).toEqual([])
  })

  it('⚑ a profile with topic files and NO index says so rather than naming a file it lacks', () => {
    write(topic('user_role.md'), 'a memory written before any index')

    const result = read()

    expect(result.agentMemory.map((r) => r.kind)).toEqual(['agent-memory-topic'])
    expect(result.note).toContain('is the only file the provider puts in front of it')
    expect(result.note).not.toContain('is an index the provider puts in front of the model')
  })

  it('⛔ …and a BLANK index is not "this profile has none" — it is standing on the file', () => {
    // ⚠️ **Found reviewing this diff.** `readMemoryStore` skips an empty file, so `injects` is
    // false for a `MEMORY.md` that exists and says nothing — and the first wording of this sentence
    // told the reader the file was not there. The provider's own prompt in that state is *"Your
    // MEMORY.md is currently empty"*, so the true statement is about its CONTENT.
    write(index(), '   \n\n')
    write(topic('user_role.md'), 'a memory')

    const result = read()

    expect(result.note).toContain('there is nothing in this profile’s')
    expect(result.note).not.toContain('has none')
    // …and the paired positive: the topic file really is listed under that sentence.
    expect(result.agentMemory.map((r) => r.kind)).toEqual(['agent-memory-topic'])
  })

  it('⚠️ …and the sentence names the index’s JOB when there is one', () => {
    write(index(), 'the index')
    write(topic('user_role.md'), 'a memory')

    // ⛔ §3.2: what the index IS, never what it points at. The pairing is prose the model wrote and
    // nothing here parses it.
    expect(read().note).toContain('MEMORY.md in')
    expect(read().note).toContain('is an index the provider puts in front of the model')
    expect(read().note).not.toContain('user_role.md')
  })

  it('⛔ the cap bites at 20 and the count is SAID, never dropped in silence', () => {
    write(index(), 'the index')
    for (let n = 0; n < AGENT_MEMORY_NOTES_SHOWN + 6; n++) {
      write(topic(`memory-${String(n).padStart(3, '0')}.md`), `memory ${n}`)
    }

    const result = read()

    expect(result.agentMemory.filter((r) => r.kind === 'agent-memory-topic')).toHaveLength(
      AGENT_MEMORY_NOTES_SHOWN,
    )
    expect(result.note).toContain(`${AGENT_MEMORY_NOTES_SHOWN} of ${AGENT_MEMORY_NOTES_SHOWN + 6}`)
  })

  it('🔴 a store of large memories can never evict the file the model was actually given', () => {
    // ⛔ **The budget ruling, asserted rather than described** (§3.3): `readMemoryStore` spends
    // `AGENT_MEMORY_TOTAL_CAP` in candidate order and the index is first, so twenty topic files at
    // the per-file cap cannot push the one file that is in the prompt off the panel.
    write(index(), 'INDEX-SURVIVES')
    for (let n = 0; n < AGENT_MEMORY_NOTES_SHOWN; n++) {
      write(topic(`big-${String(n).padStart(2, '0')}.md`), 'x'.repeat(INSTRUCTION_FILE_CAP))
    }

    const result = read()

    expect(result.agentMemory[0]?.text).toBe('INDEX-SURVIVES')
    expect(result.agentMemory[0]?.reach).toBe('prompt')
    // …and the paired positive: the budget really did bite, so this is not a test about a store
    // that happened to fit. 20 × 64 KiB is over the 256 KiB store cap.
    expect(AGENT_MEMORY_NOTES_SHOWN * INSTRUCTION_FILE_CAP).toBeGreaterThan(AGENT_MEMORY_TOTAL_CAP)
    expect(result.agentMemory.length).toBeLessThan(AGENT_MEMORY_NOTES_SHOWN + 1)
  })

  it('⛔ this store never spends the APPEND budget — none of it is appended', () => {
    write(index(), 'the index')
    write(topic('user_role.md'), 'x'.repeat(60 * 1024))
    write(join(cwd, 'CLAUDE.md'), 'be terse in this repo')

    const result = read()

    expect(composeSystemHint(result.injected)).toContain('be terse in this repo')
    expect(composeSystemHint(result.injected) ?? '').not.toContain('user_role.md')
  })

  it('⚑ a topic file that is a LINK is followed and disclosed, exactly like the index (170 §2)', () => {
    const target = join(root, 'memory-elsewhere.md')
    write(target, 'BROBOT-ELSEWHERE')
    write(index(), 'the index')
    symlinkSync(target, topic('user_role.md'))

    const rows = memory()

    expect(rows[1]?.text).toBe('BROBOT-ELSEWHERE')
    expect(rows[1]?.link).toBe(realpathSync(target))
    expect(read().refused).toEqual([])
  })

  it('🔴 a WORKING `memory/` link is still enumerated — 314 §3 is not regressed', () => {
    // ⛔ **§3.4.** Somebody may point the whole store at another disk on purpose. 314 removed the
    // row that told them their memory was gone; refusing to LIST here would put it back, on a
    // directory this app itself named to the provider as the memory store.
    const elsewhere = join(root, 'memory-on-another-disk')
    mkdirSync(elsewhere, { recursive: true })
    writeFileSync(join(elsewhere, 'MEMORY.md'), 'the index')
    writeFileSync(join(elsewhere, 'user_role.md'), 'BROBOT-BEHIND-THE-LINK')
    mkdirSync(join(memoryDir(), '..'), { recursive: true })
    symlinkSync(elsewhere, memoryDir())

    const result = read()

    expect(result.agentMemory.map((r) => r.kind)).toEqual(['agent-memory', 'agent-memory-topic'])
    expect(result.agentMemory[1]?.text).toBe('BROBOT-BEHIND-THE-LINK')
    // …and every row says where it really came from, which is what makes following it honest.
    expect(result.agentMemory[1]?.link).toBe(join(realpathSync(elsewhere), 'user_role.md'))
    expect(result.refused).toEqual([])
  })

  it('⛔ a DANGLING `memory/` link is ONE row, not two — the listing must not repeat the leaf', () => {
    // ⚠️ **Found writing this.** `readMemoryStore` already walks up to the directory when the index
    // read comes back `absent`; the listing sees the same broken directory. Without the de-dupe the
    // one panel whose job is to be readable carries the same fact twice.
    const gone = join(root, 'no-such-dir')
    mkdirSync(join(memoryDir(), '..'), { recursive: true })
    symlinkSync(gone, memoryDir())

    expect(read().refused).toEqual([{ path: memoryDir(), reason: 'dangling-link', link: gone }])
  })

  it('⚠️ a `memory` that is a regular FILE is refused, and named as the directory', () => {
    write(memoryDir(), 'not a directory')

    // ⚑ **Two rows, and they say different things.** The first is the leaf read this reader has
    // always done — `ENOTDIR` on the way to the index — and on its own it names a file that does
    // not exist and cannot. The second is the listing's, and it is the one that says WHAT was
    // wrong. Pinned as an exact list so a future change cannot quietly add a third.
    expect(read().refused).toEqual([
      // Windows reports a child of a regular file as absent; POSIX reports ENOTDIR.
      ...(process.platform === 'win32'
        ? []
        : [{ path: claudeAutoMemoryIndex(providerHome), reason: 'unreadable' }]),
      { path: memoryDir(), reason: 'not-a-regular-file' },
    ])
  })

  it('⚑ nothing at all where nothing was written — no rows, no refusals, no sentence', () => {
    const result = read()

    expect(result.agentMemory).toEqual([])
    expect(result.refused).toEqual([])
    expect(result.note).not.toContain('memory')
  })
})

/**
 * 🔴 **The launch fact — what a conversation may say about how it opened** (332 §1, §2).
 *
 * A name already in the memory index can answer “what is my name?” directly from the system
 * prompt, before any file read. Show memory’s presence at launch rather than imply it was
 * unused because no recall tool call occurred.
 *
 * ⚠️ **These assertions are about the READER's answer, not the row.** The row is
 * `the-memory-that-is-in-the-prompt.dom.test.ts`; the wiring is `memory-loaded-host.test.ts`.
 */
describe('the memory that is in the prompt, and the row it earns (332)', () => {
  const memoryDir = (): string => join(claudeAutoMemoryIndex(providerHome), '..')
  const topic = (name: string): string => join(memoryDir(), name)
  const index = (): string => claudeAutoMemoryIndex(providerHome)

  it('🔴 names the index that is in the prompt, and counts the memories beside it', () => {
    write(index(), '- [Reviewer handle](user_reviewer_handle.md) — who reviews this work')
    write(topic('user_reviewer_handle.md'), 'The reviewer goes by alex-acme.')
    write(topic('brobot-home-is-provider-home.md'), "BroBot's home is the provider home.")

    const before = Date.now()
    const row = readLaunch().memoryLoaded
    const after = Date.now()

    // ⚑ **604 · the row gained a third field and the equality still holds all three.** The look
    // time is bracketed rather than named, because it is a real clock — and it is asserted HERE
    // rather than relaxed into `toMatchObject`, which would stop this test noticing a fourth field
    // arriving unannounced. See `when-we-looked-is-not-when-it-was-loaded.test.ts` for which END of
    // the look it is taken at.
    expect(row).toEqual({
      type: 'memory_loaded',
      index: index(),
      beside: 2,
      lookedAt: expect.any(Number),
    })
    expect(row?.lookedAt).toBeGreaterThanOrEqual(before)
    expect(row?.lookedAt).toBeLessThanOrEqual(after)
  })

  it('⛔ …and the file it names is the one the PANEL says is in front of the model', () => {
    // ⚑ One derivation, asserted rather than claimed: `claudeMemoryLoaded` finds the item whose
    // `reach` is `prompt`, which is the same item the drawer draws that word on. If the two ever
    // came apart, a person could read one sentence in the conversation and a different one in the
    // panel about the same file.
    write(index(), 'BROBOT-INDEX')
    write(topic('user_role.md'), 'BROBOT-TOPIC')

    const launch = readLaunch()
    const inPrompt = launch.instructions.agentMemory.filter((item) => item.reach === 'prompt')

    expect(inPrompt.map((item) => item.path)).toEqual([launch.memoryLoaded?.index])
    expect(inPrompt).toHaveLength(1)
  })

  it('⛔ counts what is ON DISK, not what the panel listed — a cap here would go silent (092 §4)', () => {
    // ⚠️ **The literal, not `AGENT_MEMORY_NOTES_SHOWN + 5`.** A bound written as the constant moves
    // with the constant and pins nothing (330's own M18 was defeated exactly that way), so the count
    // is spelled out and the relationship is asserted beside it.
    expect(AGENT_MEMORY_NOTES_SHOWN).toBe(20)
    write(index(), 'BROBOT-INDEX')
    for (let n = 0; n < 25; n++) write(topic(`topic_${String(n).padStart(2, '0')}.md`), `t${n}`)

    const launch = readLaunch()
    const listed = launch.instructions.agentMemory.filter(
      (item) => item.kind === 'agent-memory-topic',
    )

    // The panel's list is capped…
    expect(listed).toHaveLength(20)
    // …and the row's number is the store's.
    expect(launch.memoryLoaded?.beside).toBe(25)
  })

  it('⛔ a profile with no index draws NO row, even with memories sitting beside it', () => {
    // 322 §4's rule, and 317 M25's lesson: nothing of this store reaches the model on its own, so
    // there is no launch fact to state. ⚑ The paired positive is one line down — the same store with
    // an index does produce one, so this null is a decision rather than a reader that found nothing.
    write(topic('user_role.md'), 'BROBOT-TOPIC')

    expect(readLaunch().memoryLoaded).toBeNull()
    expect(readLaunch().instructions.agentMemory).not.toHaveLength(0)

    write(index(), 'BROBOT-INDEX')
    expect(readLaunch().memoryLoaded?.index).toBe(index())
  })

  it('⚠️ an index that exists and is EMPTY draws no row either — the provider is given nothing', () => {
    // ⛔ The reader drops an empty file ("it exists, it says nothing"), so `reach: 'prompt'` is
    // absent and so is the row. ⚑ The panel already has a sentence for this exact profile — *"there
    // is nothing in this profile's"* — and a conversation claiming an index in the prompt while the
    // provider's own prompt says `Your MEMORY.md is currently empty` would contradict it.
    write(index(), '   \n\n')
    write(topic('user_role.md'), 'BROBOT-TOPIC')

    expect(readLaunch().memoryLoaded).toBeNull()

    // The control, in the same store, one write later.
    write(index(), 'BROBOT-INDEX')
    expect(readLaunch().memoryLoaded).not.toBeNull()
  })

  it('⛔ a fresh profile — no store at all — draws no row', () => {
    expect(readLaunch().memoryLoaded).toBeNull()
  })

  it('⛔ Codex draws no row, and it is a SCOPE ruling rather than a store with nothing in it', () => {
    // 332 §2.5. ⚠️ **The positive is what makes this an assertion**: Codex's own store DOES put a
    // file in front of the model — `reach: 'prompt'` on the summary — so `null` here is this app
    // declining to state a fact it can see, for the reason `310` gives, and not a reader coming
    // back empty. ⚑ If someone ever flips it on, this test goes red rather than silently agreeing.
    const codexHome = join(root, 'provider-homes', 'default', 'default', 'codex')
    write(codexMemorySummary(codexHome), 'The user prefers terse answers.')

    const launch = readSessionInstructions({
      provider: 'codex',
      cwd,
      providerHome: codexHome,
      home,
    })

    expect(launch.instructions.agentMemory.some((item) => item.reach === 'prompt')).toBe(true)
    expect(launch.memoryLoaded).toBeNull()
  })
})
