/**
 * What a UI live smoke run is asked for: its port, its run folders, its selection and its tiers.
 */

import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beginSmokeRun, smokeTmpRoot } from '../lib/smoke-run.mjs'
import { constantFrom } from '../lib/app-source.mjs'
import { writableUnasked } from '../lib/unasked-roots.mjs'
import { freePort } from './waits.mjs'

const REPO_ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const OWNED_LAUNCHER = join(REPO_ROOT, 'scripts/lib/owned-launcher.mjs')
const OWNED_LAUNCHER_CLAIM = 'brobot2-owned-launcher-claimed'

/** Attach to an app the developer is already running (still guarded), instead of launching one. */
const ATTACH_MODE = Boolean(process.env.BROBOT_CDP_PORT)
/** With an attach, step 82 alone: the open lane app's data folder, which it reads its database from. */
const ATTACH_USER_DATA = process.env.BROBOT_ATTACH_USER_DATA ?? ''
/** The one folder a test app on the old Mac lives in; step 82 attaches to nothing outside it. */
const LANE_TEST_ROOT = join(homedir(), 'BroCrewTest-OldMac')
const PORT = ATTACH_MODE ? Number(process.env.BROBOT_CDP_PORT) : await freePort()
/**
 * One directory per run plus a lock so only one run is live: a fixed, wiped root deleted the previous
 * run's evidence and let a concurrent run wipe a live tree. `latest` is a symlink to the current run,
 * so `/tmp/brobot2-ui-smoke/latest/smoke.log` stays one stable path. Foreign Codex processes have
 * been seen on this machine, so two concurrent runs cannot be ruled out.
 */
const {
  runId: RUN_ID,
  evidence: EVIDENCE,
  scratch: SCRATCH,
} = beginSmokeRun({
  // `smokeTmpRoot`, not `os.tmpdir()`: the long `/var/folders/…/T` puts the gate socket at 120 bytes
  // against macOS's 104-byte `sun_path`, so the one-host gate could never be alive.
  evidenceRoot: smokeTmpRoot('brobot2-ui-smoke'),
  scratchRoot: join(homedir(), 'brobot2-scratch', 'ui-smoke'),
  // The longest `--user-data-dir` this file hands an app, declared so a run whose gate socket could not
  // fit refuses to start. It leaves 5 bytes spare; `smokeUserDataDir` catches a longer one at the
  // launch that introduces it.
  longestUserData: 'user-data-sole-instance',
})
/**
 * A folder a Codex write step expects a card for. `ask` on Codex is the CLI's default preset
 * (`workspace-write` + `on-request`), which writes the conversation's own folder and temp folders with
 * no card, so a step about Codex asking aims its write at this run-owned sibling and refuses to start
 * if it is not outside them.
 */
function outsideWhatAskWrites(cwd, name) {
  const dir = join(SCRATCH, name)
  mkdirSync(dir, { recursive: true })
  const unasked = writableUnasked(dir, cwd)
  if (unasked !== null) {
    throw new Error(`${dir} is inside ${unasked}, which Codex's ask writes without a card (R96)`)
  }
  return dir
}
/**
 * Pin Claude to Haiku for smoke turns that still exercise tools, native agents and streaming. Leave
 * Codex on the provider default unless a particular step requires another model. Do not turn an
 * omitted effort into an implicit low or medium setting: omit the wire field when no effort was
 * chosen. Deliberate step-level overrides exercise the model and effort controls. Real turns
 * consume the configured account's usage.
 */
const CHEAP_CLAUDE = 'claude-haiku-4-5-20251001'

/**
 * The cheap model as listed on each provider's connection. Claude lists the `haiku` alias,
 * which resolves to `claude-haiku-4-5`. Codex lists `gpt-5.6-luna` by its model id.
 */
const THE_CHEAP_ONE_LISTED = { claude: 'haiku', codex: 'gpt-5.6-luna' }

/**
 * The canvas step `76` draws its token on, declared once because the chip quotes these numbers back
 * and the step asserts they match. The chip's size comes from the PNG's own header, so it cannot be
 * half of what was drawn (as a DIP-based `getSize()` would be).
 */
const PASTED_CANVAS = { width: 1200, height: 300 }
/**
 * The one step that buys a bigger model: the plan-mode step needs the model to reach `ExitPlanMode`
 * inside one turn, and Haiku did so only 1 time in 3 (it answers in prose otherwise). A model too small
 * to drive a path produces reds that say nothing about the app. The value is the provider's alias
 * (`supportedModels()` returns `'sonnet'` as `value`), which is what this app sends and persists.
 */
const PLAN_MODE_CLAUDE = 'sonnet'
/**
 * A bigger model buys nothing for the Workflow step: `Workflow` returns at once and the provider kills
 * the run the moment the turn ends, so the model must hold its turn open. Sonnet was killed after 1.2 s
 * on one prompt, faster than Haiku, so this is not a model-size effect and `CHEAP_CLAUDE` stays.
 */
/** A turn may raise several approvals: a denied model often retries by another route. */
const TURN_BUDGET_MS = 180_000
/**
 * A cap loose enough to pass the pathology it detects is not a check: at 8, a session where every
 * action re-prompted passed because no single turn reached eight cards. Four leaves room for a
 * genuine retry-after-deny while a turn that keeps asking fails.
 */
const MAX_APPROVALS_PER_TURN = 4
/**
 * The provider-silence window the app under test runs with. The real one is two minutes, which no
 * smoke can sit through.
 */
const SILENCE_WINDOW_MS = 2_000
/**
 * An unbreakable token sent in a prompt so the transcript always contains one. Agent output is full
 * of these (paths, URLs, hashes) and `pre-wrap` only breaks at spaces, so one can push the whole chat
 * sideways.
 */
const LONG_TOKEN =
  '/Users/dev/src/brobot2/apps/desktop/src/renderer/src/components/an-unbreakable-path-segment-that-must-wrap-inside-the-chat-pane/file-with-a-deliberately-long-name.tsx'
/**
 * Typed into the empty new-conversation surface and sent with ⌘-Enter; it must arrive as the user
 * message of the session that press creates. Multi-line on purpose: Enter is content, not a send.
 */
const TYPED_FIRST_MESSAGE = 'Reply with exactly the single word: HATCHED.\nDo not use any tools.'
/**
 * Fallback provider for a conversation nobody configured. BroBot's identity row is seeded `claude`
 * and wins when it names a provider, so that row is read first. Read from `RuntimeScreen.vue` via
 * `lib/app-source.mjs`, so a hand copy cannot go stale.
 */
const DEFAULT_PROVIDER = constantFrom('DEFAULT_PROVIDER')
/**
 * The profile a front-door conversation runs as, read from the app, never restated. BroBot's slug is
 * `brobot`, not `'default'`.
 */
const BROBOT_PROFILE_ID = constantFrom('DEFAULT_PROFILE_ID')

/**
 * Where a front-door conversation's provider home lives, read from the app:
 * `<userData>/<PROVIDER_HOMES_DIRNAME>/<HOME_FOLDER>/<profile>/<provider>` (`deriveProviderHome`),
 * with a front-door conversation running as {@link BROBOT_PROFILE_ID}.
 */
const PROVIDER_HOMES_DIRNAME = constantFrom('PROVIDER_HOMES_DIRNAME')
const HOME_FOLDER = constantFrom('HOME_FOLDER')

/**
 * Run a subset of the steps, selected by the number each starts with:
 *
 *   BROBOT_SMOKE_ONLY=1b,22 pnpm run smoke:ui
 *
 * A selected step does not pull in its dependencies (`1b` turns debug on, which `SNAPSHOT` needs).
 * Setup before the first step always runs.
 */
const ONLY = (() => {
  // An empty list must be `null`, not `[]`: `BROBOT_SMOKE_ONLY=` (or only commas and spaces) gives a
  // zero-length array, which is truthy, so every step would be filtered out and the run would exit 0
  // with `0/0 passed`. Empty means "no filter".
  const named = (process.env.BROBOT_SMOKE_ONLY ?? '')
    .split(',')
    .map((token) => token.trim())
    .filter(Boolean)
  return named.length > 0 ? named : null
})()

const LAUNCH_CDP_WAIT_MS = 120_000
const LAUNCH_MOUNT_WAIT_MS = 120_000
const PERMISSION_MATRIX_STEP =
  '82 both-provider permission answers and the repaired refusal/cancel branches cross real IPC (495)'
const PERMISSION_MATRIX_UNITS = { rows: 2 * 5, criterion17: 1, criterion20: 2 }
// Keep the existing step and launch-to-result timeouts when running the matrix alone.
const PERMISSION_MATRIX_STEP_BUDGET_MS = 52_791_000
const PERMISSION_MATRIX_RUN_BUDGET_MS = 53_678_400
// Codex owns the foreground while it drives this instrument, so macOS can mark the owned Electron
// window occluded between tool calls. Keep Chromium's timers eligible in this one isolated launch;
// the permission matrix step still requires the page to be reported visible before a DOM row.
const PERMISSION_MATRIX_ELECTRON_ARGS = [
  '--disable-background-timer-throttling',
  '--disable-backgrounding-occluded-windows',
  '--disable-renderer-backgrounding',
]
/**
 * The steps that launch, kill or measure an app instance of their own: each starts a second
 * Electron, does something violent to it (quits it, kills its provider, watches its memory, closes
 * its last window) and waits. Measured, the own-app tier takes 119s against the fast tier's 768s, so
 * these are the machine load, not most of the wall clock. Step `82` is here too despite sharing the
 * primary Electron, because its one controller and eleven measured children make it more expensive
 * than any cadence step. The set name is historical; the tier's contract is the machine-load split.
 */
const OWN_APP_STEPS = new Set([
  '20',
  '24',
  '25',
  '26',
  '33',
  '38',
  '38b',
  '39',
  '42',
  '44',
  '44b',
  '54',
  '82',
])

/**
 * Two tiers, so a 3–4-task cadence stays affordable:
 *
 *   BROBOT_SMOKE_TIER=fast     everything EXCEPT the owned-app set above
 *   BROBOT_SMOKE_TIER=own-app  only the owned-app set
 *
 * Like {@link ONLY}, this filters without computing a dependency closure, so steps are not
 * independent; a step that turns out to need an owned step fails, which is how to find out. Composes
 * with `BROBOT_SMOKE_ONLY`: both filters apply, and naming a step in one tier while asking for the
 * other selects nothing, which the unmatched-selector check reports.
 */
const TIER = (() => {
  const asked = (process.env.BROBOT_SMOKE_TIER ?? '').trim()
  if (asked === '') return null
  if (asked !== 'fast' && asked !== 'own-app') {
    // Named and refused rather than obeyed: an unrecognised tier that filtered everything out would
    // be a silent no-op wearing a green tick, which is what the empty-`ONLY` guard above exists for.
    console.warn(
      `smoke: ignoring BROBOT_SMOKE_TIER=${JSON.stringify(asked)} — expected "fast" or "own-app". Running every step.`,
    )
    return null
  }
  return asked
})()

/** Whether this tier wants a step. No tier wants all of them. */
/**
 * Steps that belong to every tier: the window a run launches is nobody's in both, and the run-long
 * watch closes in both. A tier that skipped them would be a run nobody measured.
 */
const EVERY_TIER = new Set(['1w', 'zw'])

function inTier(token) {
  if (TIER === null) return true
  if (EVERY_TIER.has(token)) return true
  return TIER === 'own-app' ? OWN_APP_STEPS.has(token) : !OWN_APP_STEPS.has(token)
}

export {
  ATTACH_MODE,
  ATTACH_USER_DATA,
  LANE_TEST_ROOT,
  ONLY,
  PERMISSION_MATRIX_RUN_BUDGET_MS,
  RUN_ID,
  EVIDENCE,
  SCRATCH,
  PORT,
  PERMISSION_MATRIX_ELECTRON_ARGS,
  BROBOT_PROFILE_ID,
  REPO_ROOT,
  TURN_BUDGET_MS,
  MAX_APPROVALS_PER_TURN,
  PERMISSION_MATRIX_STEP,
  PERMISSION_MATRIX_STEP_BUDGET_MS,
  PERMISSION_MATRIX_UNITS,
  outsideWhatAskWrites,
  THE_CHEAP_ONE_LISTED,
  TIER,
  inTier,
  OWNED_LAUNCHER_CLAIM,
  OWNED_LAUNCHER,
  SILENCE_WINDOW_MS,
  LAUNCH_CDP_WAIT_MS,
  LAUNCH_MOUNT_WAIT_MS,
  CHEAP_CLAUDE,
  LONG_TOKEN,
  DEFAULT_PROVIDER,
  TYPED_FIRST_MESSAGE,
  PLAN_MODE_CLAUDE,
  PROVIDER_HOMES_DIRNAME,
  HOME_FOLDER,
  PASTED_CANVAS,
}
