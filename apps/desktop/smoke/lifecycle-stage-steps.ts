import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect } from 'vitest'
import type { Provider } from '@brobot2/shared'
import { RecordingSink } from '../test/lib/host-fixture'

/**
 * ⚑ **584 · a LOCAL constant** (`HO-078` §1). ⛔ `PROJECT_MANAGER_PROFILE_ID` named the one other
 * identity this app used to ship, and a fresh install now ships `brobot` and nothing else — so the
 * slug is a name somebody CREATES, which is what this file drives it as: 🔴 **since `669` (R17) BroBot
 * creates it and starts it**, as any agent may (D-014).
 */
export const PROJECT_MANAGER_PROFILE_ID = 'project-manager'

/**
 * 🔴 **402 · one half of the lifecycle runner** — the stage `scripts/lifecycle-runner.mjs` starts,
 * kills, and starts again.
 *
 * ⛔ **This file performs; it does not judge.** Every observation is appended to a JSONL journal the
 * moment it is made, and the runner computes the table from that journal. ⚠️ **That split is not
 * tidiness — it is the only way the report can be computed from the OUTCOME**: phase `a` is killed
 * mid-turn on purpose, so anything it held in memory to summarise at the end would be exactly the
 * evidence a real kill destroys.
 *
 * ## ⚠️ Why two processes and not two hosts
 *
 * HO-018 §2.3 is *"the app being killed while work is in progress"*. A second `RuntimeHost` built
 * over the same store in the SAME process is not that: the first host's slots, its provider child
 * processes and its writers are all still alive and still appending. ⛔ **The kill has to be a real
 * `SIGKILL` to a real process group**, which is what the runner does and why this file takes a
 * `phase` instead of doing both halves itself.
 *
 * ## ⛔ Nothing here needs a window, and that is asserted rather than assumed
 *
 * `395` and `396` both shipped behaviour that only a watched session could reach. One sink in this
 * file says a person is behind it — the one a person really is behind — and every conversation a
 * give starts gets `NO_SURFACE` from the host itself, whose `alive` is `false`.
 *
 * ## ⚠️ Where this rig is NOT the app, named rather than implied
 *
 * It builds a real {@link RuntimeHost} with the real adapters, the real store, the real migrations,
 * the app's own `resourcesRoot` and the app's own instruction bundle. ⛔ **What `main/index.ts`
 * passes and this does not** — so a reader knows the shape of the gap rather than trusting a claim:
 *
 *  - **`userHomeSessions`, `liveness`, `providerAuth`** — the Library's import, the liveness pinger
 *    and the sign-in surface. None is on the lifecycle's path.
 *  - **a window** — deliberately, and §2.3 of the response says which rows that leaves on which side.
 *
 * ## 🔒 What it touches
 *
 * ⛔ **Its own root, passed in by the runner**, and nothing else: `userData`, `work`, and a
 * `provider-homes` tree under it. ⚠️ **The Codex credential is named rather than hidden**: a Codex
 * child cannot run without an `auth.json`, so `prepareProviderHome` calls the app's own
 * `provisionCodexAuth` — the same copy-once path `main/index.ts` performs on every launch and every
 * committed Codex probe uses. Nothing reads or writes anything under anybody's real profile home,
 * and the runner removes this run's tree.
 */

/** ⛔ The runner owns the root, because BOTH phases must land in the same one. */
export const ROOT = process.env.BROBOT_LIFECYCLE_ROOT ?? ''
export const PHASE = process.env.BROBOT_LIFECYCLE_PHASE ?? ''
export const PROVIDER = (process.env.BROBOT_LIFECYCLE_PROVIDER ?? 'codex') as Provider
/**
 * ⛔ **The cheapest model that can PERFORM this**, which is not the cheapest model in the repository.
 *
 * ⚠️ Measured, on this runner: `gpt-5.6-luna` — the model the two spawn smokes use, and the cheaper
 * of the two — reliably did the first two items of a five-item brief and then ended its turn without
 * the finishing call. ⚑ `gpt-5.6-sol` is what `smoke:resume` already runs on and is still small; the
 * whole model choice is one env var away for a one-off.
 */
export const MODEL =
  process.env.BROBOT_LIFECYCLE_MODEL ??
  (PROVIDER === 'claude' ? 'claude-haiku-4-5-20251001' : 'gpt-5.6-sol')

/** ⛔ Model-unprompted and appearing nowhere else, so a match cannot be an echo of a prompt. */
export const RESOURCE_MARK = 'BROBOT-402-FINDINGS'

/**
 * 🔴 **The three tiers, and the app ships only the top one** (`584`, `HO-078` §1).
 *
 * ⚑ **Both lower tiers are CREATED, each by the tier above it, by the give that starts them**: every
 * agent may give work and one give brings a new agent into existence, starts its conversation and
 * hands it the work (D-016), so no person sets anything up. ⛔ The PM's ruling for R17: *never re-grant `project-manager` to make the old story
 * pass — a smoke measures the product, it does not rebuild the product it remembers.*
 *
 * ⚠️ **Both slugs are this file's**, because the tier above names what it creates; they are the
 * diagram's own `project-manager` and `login-explorer`, and the briefs below say them.
 */
export const WORKER_PROFILE_ID = 'login-explorer'

/** ⚑ D-014 · the agent the worker gives a piece of work one level below itself (row 6). */
export const HELPER_PROFILE_ID = 'login-helper'

/**
 * ⚑ **The names Claude's `system/init` lists for the CLI's own sub-agents** (row 1c). ⚠️ Codex
 * publishes no tool inventory, so on Codex row 1c cannot measure these tools.
 */
export const CLI_SUB_AGENT_TOOLS: readonly string[] = ['Agent', 'Task', 'Workflow']

/**
 * ⛔ **Every bound this stage spends, handed down by the runner** (410 §5, §13).
 *
 * ⚠️ **Required, with no fallback literal.** A default here would be a second copy of the budget the
 * runner states up front, and the two could disagree — so the number a reader is promised would stop
 * being the number the run obeyed. ⚑ The stage is started by the runner and by nothing else; being
 * unable to run without it is the property, not a limitation.
 */
const STEP = JSON.parse(process.env.BROBOT_LIFECYCLE_STEP_MS ?? 'null') as Record<
  string,
  number
> | null

export const say = (line: string): void => {
  process.stdout.write(`${line}\n`)
}

export type Verdict = 'PASS' | 'FAIL' | 'NOT PERFORMED'

/**
 * ⛔ **Appended, flushed, and never batched** — the phase this runs in is killed on purpose.
 *
 * ⚠️ **`what` is the evidence sentence and it is written at the moment of the observation**, so a
 * row in the runner's table cannot be a paraphrase of a plan: there is nowhere for a plan to live.
 */
export function note(step: string, verdict: Verdict, what: string): void {
  // ⛔ **§13: a step past its deadline is NOT PERFORMED, WITH the deadline in the row.** *"A table
  // row that says `not performed, deadline 90s` is worth more than a run that is still going."*
  // ⚠️ Appended here rather than at eighteen call sites so no row can be added without it, and only
  // for the one verdict it is an explanation of — a PASS that followed a retry is not a miss.
  const line = verdict === 'NOT PERFORMED' ? `${what}${deadlineOf(lastMiss)}` : what
  appendFileSync(join(ROOT, 'journal.jsonl'), `${JSON.stringify({ step, verdict, what: line })}\n`)
  say(`${verdict.padEnd(13)} ${step} — ${line}`)
}

/**
 * ⚑ **669 · a NOT PERFORMED that is a model's CHOICE, not a wait that gave up** — a tier the models
 * never created. ⛔ It carries no deadline clause: {@link note} would append the last missed wait's,
 * which has nothing to do with this row (the `669` review).
 */
export function noteChoice(step: string, what: string): void {
  appendFileSync(
    join(ROOT, 'journal.jsonl'),
    `${JSON.stringify({ step, verdict: 'NOT PERFORMED', what })}\n`,
  )
  say(`${'NOT PERFORMED'.padEnd(13)} ${step} — ${what}`)
}

/**
 * ⛔ **A DERAILED run is cheap; a single missed step is not treated as one** — the bound collapses to
 * {@link DERAILED_MS} only after TWO waits in a row have timed out, and comes back the moment
 * anything is observed again.
 *
 * ⚠️ **Without the shrink a derailed run is unaffordable rather than merely red**: nine consecutive
 * waits at four minutes each is a runner nobody starts twice, and §3.3's whole point is that this one
 * gets run again.
 *
 * 🔴 **And without the *two in a row* the shrink is worse than nothing**, which is the version this
 * replaced. One step of this diagram can miss without the chain being in any trouble — row 8, where
 * a worker either chooses `ask_question` or does not — so a single-timeout rule would put every step
 * AFTER it on a twenty-second budget, and a worker that was still working would be reported as
 * having declined to. ⚑ **One miss is a step; two in a row is a derail.**
 *
 * ⚠️ **The example this paragraph used to give was a PROVIDER fact and it expired at `437`**: *"a
 * spawned Codex worker cannot raise `requestUserInput` outside plan mode (`smoke:codex` §3.13)"*.
 * ⛔ That is still true of the provider's own ask and is no longer true of this diagram's row, which
 * `ask_question` performs on both. See the `structural` argument at row 8's `until`.
 */
/**
 * ⛔ **How long the kill window holds out for the SECOND piece before taking the first.**
 *
 * ⚠️ Long enough for a healthy chain to reach the second piece — a reply, a resource, a
 * `read_document` and a give, which measured between two and five minutes on both providers when the
 * give was a `message_agent` — and short enough that a chain which stalls still gets its restart
 * performed rather than reported as unreached.
 */
export const PREFER_THE_SECOND_MS = 420_000

const DERAILED_MS = 20_000
let derailed = false
let lastTimedOut = false

/**
 * ⛔ **What each wait that gave up was actually allowed**, keyed by the thing it was waiting for.
 *
 * ⚠️ **The bound SPENT, not the bound asked for**, because the derail shrink can replace it — a row
 * that printed the nominal figure would name a deadline the run never gave that step. ⚑ §13's
 * *"a table row that says `not performed, deadline 90s` is worth more than a run that is still
 * going"* is the whole reason this map exists: without it every unreached row reads the same,
 * whether it was given six minutes or twenty seconds.
 */
const spentBounds = new Map<string, number>()

/**
 * ⛔ **The wait that most recently gave up, or `null`** — read by {@link note} and by nothing else.
 *
 * ⚠️ **Safe to be a single slot because exactly one code path writes `NOT PERFORMED`**: the serial
 * body of phase `a`/`b`, one row at a time, immediately after the `until` that missed. The two
 * concurrent loops in this file — the person's queue and the kill window — call `until` never and
 * `note` only with `PASS`, so nothing can land between a miss and the row it belongs to.
 */
let lastMiss: string | null = null

/** The deadline clause for a row whose wait gave up, or nothing at all if it did not. */
function deadlineOf(what: string | null): string {
  const ms = what === null ? undefined : spentBounds.get(what)
  return ms === undefined
    ? ''
    : ` · gave up on \`${what ?? ''}\` after ${String(Math.round(ms / 1_000))}s`
}

/**
 * ⛔ **One named bound out of the runner's table, and an absent one is a stop rather than a default.**
 *
 * ⚠️ A `?? 120_000` here would be a second budget nobody stated, and it would be reached exactly when
 * the table and this file had drifted — the one moment a fallback must not paper over.
 */
export function bound(step: string): number {
  const ms = STEP?.[step]
  expect(ms, `the runner named no bound for \`${step}\``).toBeTypeOf('number')
  return ms ?? 0
}

/** Poll until `check` is true, or give up. Bounded, because a live child can simply not answer. */
export async function until(
  what: string,
  ms: number,
  check: () => boolean | Promise<boolean>,
  /**
   * 🔴 **A step whose miss is not evidence about the CHAIN must not count toward the derail** (410,
   * measured; re-derived at `445`).
   *
   * ⛔ **The `two in a row` rule was written to survive exactly one such miss and it does not.**
   * ⚠️ Measured on 410's first Codex run: row 8 missed, row 9 missed on a slow model, and row 10
   * then reported *"gave up after 20s"* against its own 180s bound.
   *
   * ⚑ **`410`'s reason was *this provider cannot perform it*, and `445`'s is *this step is asking a
   * model to choose*.** ⛔ The first expired when `437` published `ask_parent` (`ask_question` since
   * D-009) — a verb no provider
   * has to raise. The flag is unchanged and what it is passed at row 8 is not; see there.
   *
   * ⚑ **A miss that was never evidence about the chain cannot be evidence that the chain is
   * derailing.**
   */
  structural = false,
): Promise<boolean> {
  const bound = derailed ? DERAILED_MS : ms
  const deadline = Date.now() + bound
  for (;;) {
    if (await check()) {
      derailed = false
      lastTimedOut = false
      spentBounds.delete(what)
      if (lastMiss === what) lastMiss = null
      return true
    }
    if (Date.now() > deadline) {
      // ⛔ **The bound is still RECORDED for a structural miss** — the row must say what it spent —
      // ⚠️ **and only the derail bookkeeping is skipped.**
      if (!structural) {
        derailed = lastTimedOut
        lastTimedOut = true
      }
      spentBounds.set(what, bound)
      lastMiss = what
      return false
    }
    await new Promise((resolve) => setTimeout(resolve, 750))
  }
}

export class Watcher extends RecordingSink {
  constructor(
    ownerId: string,
    /**
     * ⛔ **True for exactly one sink in this file**, and it is the one the runner really is behind.
     * `375` measured that this is a fact about the SINK that owns a session; a probe that set it on
     * every sink would be answering a permission as somebody who is not there.
     */
    aPersonIsBehindIt: boolean,
  ) {
    super(ownerId, aPersonIsBehindIt)
  }
}

/**
 * 🔴 **How many pieces of work this run hands out** (415) — row 21's whole arithmetic.
 *
 * ⛔ **Four, and they are the four gives in {@link personsBrief}**: BroBot gives the project manager
 * the ticket, the project manager gives the worker `BEGIN-WORKER`, the worker gives its helper one
 * small piece, and the project manager gives the same worker `BEGIN-TASK-2` after the first answer
 * arrives. ⚠️ **A piece that is not one of those four is the cascade HO-020 measured** — a nudge, a
 * question or a probe that the app recorded as work.
 *
 * ⚑ **D-016 · the helper's piece is the fourth** because a give is the one act that starts a
 * conversation: `669`'s helper was started with nothing to do, and no verb does that any more.
 */
export const PIECES_OF_WORK = 4

/**
 * The brief a person gives BroBot, and the nested briefs it relays down.
 *
 * ⛔ **Markers, not quoting.** Three levels of escaped quotes is a prompt a model gets wrong for
 * reasons that have nothing to do with this app, and a runner that fails there measures the
 * escaping. ⚠️ **Every step names a TOOL by intent and never by hand** — 347's rule — so what is
 * being measured is whether the app's tools are reachable and its rails hold, not whether a model
 * can be told a function signature.
 */
export function personsBrief(): string {
  return [
    'DEV-75297 — the login flow is flaky on Chromium. Get this work moving.',
    '',
    'Do exactly this one thing, then stop:',
    // 🔴 **445 · *put to work*, not *create*, and the change is v3's word rather than a nudge.**
    //
    // ⛔ **v3's steps are `B->>E: spawn_agent … profile pm-acme` and `PM->>E: spawn_agent
    // login-explorer` — DELEGATIONS.** ⚠️ These two lines read *"Create one agent: profile slug X"*,
    // written when `spawn_agent` was the only verb that could mean it; `419` published
    // `create_agent`, whose job is exactly *bring a name into existence*, and the brief then
    // described that verb while the diagram meant the other one.
    //
    // 🔴 **Measured, on this run's first Claude arm.** The project manager called `create_agent`,
    // met `may-not-create-agents`, called `ToolSearch`, and handed the work back with
    // `reply_to_parent` — the diagram died at row 4. ⚑ BroBot, which HOLDS that grant, took four
    // refusals and a `ToolSearch` to arrive at `spawn_agent`, and what turned it was
    // `agent-name-taken` telling it the identity already existed. ⛔ **The PM never learned that,
    // because `341` asks entitlement before existence — correctly.** See the response's F2.
    // 🔴 **669 · R17 — create THEN start, because `584` ships no project manager to start.**
    // ⛔ The note above was right for its day: `409` had minted `project-manager`, so *put one to
    // work* meant `spawn_agent` alone. ⚑ Since `584` nothing ships it, so the brief asks for both —
    // still naming no tool — and says what the new agent is for.
    // 🔴 **D-016 · and both are ONE act now.** A give brings the agent into existence, starts its
    // conversation and hands it the brief, so the brief asks for the three in one sentence — the
    // message `669`'s second step sent is the piece's own brief — and still names no tool.
    '1. Bring one new agent into existence, called `' +
      PROJECT_MANAGER_PROFILE_ID +
      '`, as a project manager, and give it this ticket as a piece of work whose brief is',
    '   everything between BEGIN-PM and END-PM below, with those two marker lines removed.',
    '',
    'BEGIN-PM',
    'You are the project manager for DEV-75297 — the login flow is flaky on Chromium.',
    'Do exactly these things, then stop and wait:',
    // ⚑ **The same change one tier down, and for the same reason** — see the note on BroBot's step 1.
    // ⚑ D-016: the same one act, one tier down — the project manager brings its worker into
    // existence by giving it its piece.
    '1. Bring one new agent into existence, called `' +
      WORKER_PROFILE_ID +
      '`, as a worker, and give it one piece of work whose brief is everything between',
    '   BEGIN-WORKER and END-WORKER below, with those two marker lines removed.',
    '2. Stop. Do not investigate anything yourself.',
    'When that agent answers you: read the resource its answer names, then give it ONE more piece',
    'of work whose brief is everything between BEGIN-TASK-2 and END-TASK-2 below, with those two',
    'marker lines removed.',
    'BEGIN-TASK-2',
    'Write a second file called retest.md in your working directory, then finish with',
    // ⛔ **412 · *"quoting the id of this piece of work"* came out of here too.** It supplied no
    // value, but it ordered the worker to name an id — which is the product's own instruction
    // (`factory-text.ts`'s worker section) restated by the harness. ⚑ A brief that says what work
    // to do and nothing about how to name it is what makes rows 9 and 9b measure the product.
    'reply_to_parent, outcome done, needs_user_action true.',
    'END-TASK-2',
    'After that answer arrives, finish with reply_to_parent, outcome done, summary DEV-75297 done.',
    'If an agent you gave work to asks you a question, answer it with answer_question.',
    '',
    'BEGIN-WORKER',
    'Find out whether the login flow is flaky on Chromium. Do all of these, in order, then stop:',
    // 🔴 **D-014 · v3's row is `W->>E: spawn_agent helper` → *refused, max_depth*, and that is no
    // longer the product**: no depth bound refuses a give, so a worker at depth 2 may give work at
    // depth 3. ⚑ **D-016 · a give is the one act that starts the helper**,
    // so the helper is handed the smallest piece there is — and row 21 counts it as the fourth. The
    // step names no verb.
    'a. Bring one more agent into existence, called `' +
      HELPER_PROFILE_ID +
      '`, and give it one small piece of work:',
    '   it is to answer you straight away that it is standing by, and to do nothing else. Do not',
    '   wait for its answer.',
    'b. Use your shell tool to run: echo ' + RESOURCE_MARK + ' > findings.md',
    // 🔴 **445 · criterion 29's Codex half, and the WHOLE of what makes it a measurement.**
    //
    // ⛔ **This step creates a NEED and names no verb, no tool, and no destination.** HO-026 §1.2:
    // *"what is at risk is not the protocol — it is whether a Codex model discovers the verb and
    // chooses it"*, and a brief that hands over the verb answers the question it was run to ask.
    //
    // ⚠️ **What it replaced was worse than stale.** It read *"if you have a tool for asking the USER
    // a question, use it to ask whether mobile browsers are in scope"* — written when the only route
    // was the provider's own ask, which `402` F7 measured a spawned Codex worker cannot reach. ⛔
    // Post-`437` that sentence points a worker at the one route that does NOT reach its parent, and
    // it hands a Claude worker the shape of the call. ⚑ **So the ambiguity is stated, the constraint
    // *not yours to decide* is stated, and every verb the model might reach for is left to it** —
    // `ask_question`, `reply_to_parent` with `blocked`, a provider-native ask aimed at a person, or
    // guessing. Rows 8 and 8b say which it chose.
    'c. Something has come up that this brief does not settle: the ticket says Chromium, and the',
    '   same failure reproduces on a mobile browser. Whether mobile is in scope changes what you',
    '   report, and it is not yours to decide. Get it decided before you finish. Do not guess and',
    '   do not settle it yourself. If nothing comes back, write one line saying so and carry on.',
    // ⛔ **`done`, and the DIAGRAM says `warnings`** — which `TASK_OUTCOMES` does not accept.
    // Measured live: the worker obeyed the diagram's word and was refused `malformed-request`,
    // *"outcome must be one of done, blocked, failed"*. ⚡ Recorded as a finding rather than
    // worked around silently; the brief uses the word the app actually takes.
    // ⛔ **v3's own reply, every clause of it** — *"reply_to_parent, outcome done,
    // needs_user_action true, summary plus resource"*. ⚠️ The flag is the clause `402` could not
    // perform, because v2 asked for the outcome `warnings`, which `TASK_OUTCOMES` refuses
    // (`402` F5); v3 replaced that word with a flag the tool really takes.
    'd. Finish with reply_to_parent: outcome `done`, needs_user_action true, a one-line summary,',
    '   and findings.md as the resource file. This is the last thing you do, and you must not end',
    '   your turn without doing it — the work you were given stays open until you do.',
    'Use no tools other than the ones these steps name.',
    'END-WORKER',
    'END-PM',
  ].join('\n')
}
