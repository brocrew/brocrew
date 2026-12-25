import { localFields } from '../../../shared/local-time'
import { OPEN_IN_0_2_18_FIRST, type StartupVerdict } from '../../../shared/recovery'

export type RecoveryAction =
  | { readonly kind: 'restore'; readonly label: string; readonly checkpointId: string }
  | { readonly kind: 'return'; readonly label: string }
  | { readonly kind: 'retry'; readonly label: string }
  | { readonly kind: 'close'; readonly label: string }

export interface RecoveryWords {
  readonly heading: string
  /** Paragraphs, in reading order. */
  readonly body: readonly string[]
  /** Diagnostic detail, available on demand. */
  readonly detail?: string
  /** A page that helps, opened in the person's browser. */
  readonly link?: { readonly label: string; readonly href: string }
  readonly actions: readonly RecoveryAction[]
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

export function copyDate(iso: string, now: number = Date.now()): string {
  return dateWords(Date.parse(iso), now)
}

/** {@link copyDate} for an instant in ms. */
export function dateWords(at: number, now: number = Date.now()): string {
  if (!Number.isFinite(at)) return 'an unknown date'
  const when = localFields(at)
  const year = when.year === localFields(now).year ? '' : ` ${when.year}`
  const hh = String(when.hours).padStart(2, '0')
  const mm = String(when.minutes).padStart(2, '0')
  return `${when.date} ${MONTHS[when.month]}${year}, ${hh}:${mm}`
}

const CLOSE: RecoveryAction = { kind: 'close', label: 'Close' }
const TRY_AGAIN: RecoveryAction = { kind: 'retry', label: 'Try again' }

/** "the newer BroBot", or "BroBot 0.2.0 or later" when a copy names the build that wrote it. */
function theNewerBroBot(madeBy: { readonly appVersion: string } | null | undefined): string {
  return madeBy ? `BroCrew ${madeBy.appVersion} or later` : 'the newer version of BroCrew'
}

/** A newer BroBot changed the data. Offers the copy only when there is one this build can read. */
export function newerWords(
  verdict: Extract<StartupVerdict, { kind: 'newer' }>,
  now?: number,
): RecoveryWords {
  const openWith = theNewerBroBot(verdict.newer.madeBy)
  const heading = 'This workspace needs a newer BroCrew.'
  if (verdict.offers === null) {
    return {
      heading,
      body: [`Open it with ${openWith}.`],
      actions: [CLOSE],
    }
  }
  const date = copyDate(verdict.offers.createdAt, now)
  return {
    heading,
    body: [`Open it with ${openWith}.`],
    detail:
      'Agents stay stopped and nothing after that date appears. The newer data is kept. Project files and provider sign-ins are not changed.',
    actions: [
      {
        kind: 'restore',
        label: `Read the copy from ${date}`,
        checkpointId: verdict.offers.id,
      },
      CLOSE,
    ],
  }
}

/** The banner over the read-only history. */
function historyOnlyWords(
  verdict: Extract<StartupVerdict, { kind: 'history-only' }>,
  now?: number,
): RecoveryWords {
  return {
    heading: 'Read-only copy.',
    body: [
      `You're reading a recovery copy from ${copyDate(verdict.gate.checkpointCreatedAt, now)}.`,
    ],
    actions: [{ kind: 'return', label: 'Return to the newer data' }, CLOSE],
  }
}

/** Where to turn when nothing in the window can help, pointing at the detail when there is one. */
function askForHelp(detail: string | undefined): string {
  return detail
    ? 'Leave data unchanged. Ask for help with these details.'
    : 'Leave the data folder alone and ask for help.'
}

/** The short problem and next step for each startup failure, with facts kept for the details. */
function failureFacts(
  verdict: Extract<StartupVerdict, { kind: 'failed' }>,
  now?: number,
): { heading: string; body: string[]; more?: string } {
  const { canRetry, detail } = verdict
  const help = canRetry ? [] : [askForHelp(detail)]
  switch (verdict.reason) {
    case 'not-the-only-app-on-this-folder':
      if (verdict.ownership === 'taken') {
        return {
          heading: 'Another BroCrew is using this workspace.',
          body: [canRetry ? 'Close it, then try again.' : 'Close it, then restart BroCrew.'],
        }
      }
      return {
        heading: 'Another BroCrew may be using this workspace.',
        body: [
          canRetry
            ? 'Close any other BroCrew window using this workspace, then try again.'
            : 'Close any other BroCrew window using this workspace, then restart BroCrew.',
        ],
      }
    case 'database-unreadable':
      return {
        heading: "Can't read this workspace's data.",
        body: ['Nothing was changed.', askForHelp(detail)],
      }
    case 'recovery-unreadable':
      return {
        heading: "Can't read the restore record.",
        body: ['Open with the newer BroCrew version, or leave the data alone and ask for help.'],
      }
    case 'checkpoint-failed':
      return { heading: "Couldn't back up before updating.", body: ['Nothing changed.', ...help] }
    case 'migration-failed':
      return { heading: "Couldn't update this workspace.", body: help }
    case 'restore-failed': {
      const what = verdict.during === 'return' ? 'the return to the newer data' : 'the restore'
      return {
        heading: `Couldn't finish ${what}.`,
        body: ['It stopped before changing anything else. Nothing was deleted.', ...help],
      }
    }
    case 'replaced-outside': {
      const more =
        verdict.where === 'journal'
          ? 'It was changed while a restore was unfinished.'
          : verdict.where === 'gate'
            ? verdict.checkpointCreatedAt
              ? `It was changed after its copy from ${copyDate(verdict.checkpointCreatedAt, now)} was restored.`
              : 'It was changed after a copy of it was restored.'
            : undefined
      return {
        heading: 'Changed outside BroCrew.',
        body: ['Nothing was deleted. Open it with the version that changed it.'],
        ...(more === undefined ? {} : { more }),
      }
    }
    case 'start-failed':
      return {
        heading: "BroCrew couldn't finish starting.",
        body: ['Its data opened; something else failed.', ...help],
      }
  }
}

/** Trying again can't help a workspace from before 0.2.18; opening it in that version does. */
const FROM_BEFORE_0_2_18: RecoveryWords = {
  heading: 'This data is from a very old version.',
  body: [
    'Install BroCrew 0.2.18, open it once, then update again.',
    'Your conversations stay; API keys have to be added again.',
  ],
  link: {
    label: 'Get BroCrew 0.2.18',
    href: 'https://github.com/brocrew/brocrew/releases/tag/v0.2.18',
  },
  actions: [CLOSE],
}

/** A start that stopped before anything else ran. */
export function failedWords(
  verdict: Extract<StartupVerdict, { kind: 'failed' }>,
  now?: number,
): RecoveryWords {
  if (verdict.detail === OPEN_IN_0_2_18_FIRST) return FROM_BEFORE_0_2_18
  const { heading, body, more } = failureFacts(verdict, now)
  const detail = [more, verdict.detail].filter((part) => part !== undefined).join('\n')
  return {
    heading: verdict.summary ?? heading,
    body: verdict.summary ? [] : body,
    ...(detail === '' ? {} : { detail }),
    actions: verdict.canRetry ? [TRY_AGAIN, CLOSE] : [CLOSE],
  }
}

/** `open` never reaches this window on purpose; if it does, the data opened and BroBot can restart. */
function openWords(): RecoveryWords {
  return {
    heading: "This workspace's data can be opened normally",
    body: ['Close this window, then open BroCrew again.'],
    actions: [CLOSE],
  }
}

const WORKING_HEADING = {
  compact: 'Checking this workspace’s data…',
  check: 'Checking this workspace’s data',
  checkpoint: 'Making a checked copy of this workspace’s data',
  restore: 'Restoring the copy',
  return: 'Returning to the newer data',
  update: 'Updating…',
} as const

/** Which of the update's steps is running; one step alone is not worth saying. */
function stepWords(step: { done: number; total: number } | undefined): string[] {
  if (step === undefined || step.total < 2) return []
  return [`Step ${Math.min(step.done + 1, step.total)} of ${step.total}`]
}

/** Work that must not be interrupted: no action is offered until the next verdict arrives. */
function workingWords(verdict: Extract<StartupVerdict, { kind: 'working' }>): RecoveryWords {
  return {
    heading: WORKING_HEADING[verdict.what],
    body:
      verdict.what === 'compact'
        ? []
        : ['Keep BroCrew open until this finishes.', ...stepWords(verdict.step)],
    actions: [],
  }
}

/** The words for any verdict. */
export function recoveryWords(verdict: StartupVerdict, now?: number): RecoveryWords {
  switch (verdict.kind) {
    case 'open':
      return openWords()
    case 'newer':
      return newerWords(verdict, now)
    case 'history-only':
      return historyOnlyWords(verdict, now)
    case 'failed':
      return failedWords(verdict, now)
    case 'working':
      return workingWords(verdict)
  }
}
