import { computed, ref, shallowRef, type Ref } from 'vue'
import { assistantRequest, isNamed, type AssistantRequest } from '../lib/assistant-requests'
import { joiningTheBox, takenOutOfTheBox } from '../lib/drafts'
import type { WaitingLine } from '../lib/waiting-lines'
import type { AssistantActs, Reachable } from './useAssistantActs'

/** As many lines as it shows; a number always belongs to a line that was shown. */
const MOST_LINES = 5

interface Shown {
  readonly head: string
  readonly lines: readonly WaitingLine[]
  readonly more: string | null
}

/** What goes on once a conversation is chosen from the list. */
type Then =
  | { readonly is: 'stop' }
  | {
      readonly is: 'tell'
      readonly words: string
      readonly dictated: boolean
      /** The request as it was written, for the box where the words can't go. */
      readonly text: string
    }
  | null

const lineOf = ({ sessionId, name, title }: Reachable): WaitingLine => ({
  key: sessionId,
  name,
  rest: title === name ? '' : `: ${title}`,
  opens: { sessionId },
})

/**
 * What the assistant answers, and does, for what is typed or said. It holds one answer and one
 * numbered list, whose numbers stay with their lines whatever comes meanwhile.
 */
export function useAssistantAnswers(
  draft: Ref<string>,
  /** Whether some of the draft was spoken; the words it stands for keep it with them. */
  isDictated: Ref<boolean>,
  given: {
    readonly waiting: () => readonly WaitingLine[]
    readonly short: () => string | null
    readonly open: (line: WaitingLine) => Promise<boolean>
    /** Leaves a sheet that is open in front; false where one stays. */
    readonly clearTheWay: () => Promise<boolean>
    readonly acts: AssistantActs
  },
) {
  const { waiting, short, open, clearTheWay, acts } = given
  const list = shallowRef<Shown | null>(null)
  /** What it says instead of the list, and whether the list can be shown again from there. */
  const said = ref<{ words: string; listAgain?: boolean } | null>(null)
  /** Set while the list asks which conversation is meant. */
  let then: Then = null
  /**
   * A request that stands in the box because it couldn't be carried out. Whoever speaks or types on
   * adds to it: the rest of it, or a new one.
   */
  let standing = ''

  const say = (words: string): void => {
    said.value = { words }
  }
  async function theWayIsClear(): Promise<boolean> {
    const clear = await clearTheWay()
    if (!clear) say('Close what is open in front first.')
    return clear
  }
  const everyone = computed(() => acts.reachable.value ?? [])
  const working = computed(() => everyone.value.filter((one) => one.working))

  /** Leaves what was typed after it: opening a conversation can take a while. */
  const takeOut = (text: string): void => {
    draft.value = draft.value.trimEnd() === text ? '' : takenOutOfTheBox(draft.value, text)
  }

  function whoNeedsMe(): void {
    const lines = waiting()
    if (lines.length === 0) {
      list.value = null
      return say(short() ?? 'Nothing needs you.')
    }
    const more = lines.length - MOST_LINES
    list.value = {
      head: `${lines.length} waiting`,
      lines: lines.slice(0, MOST_LINES),
      more: more > 0 ? `${more} more in Waiting on you` : null,
    }
    said.value = null
  }

  /** The numbers of a choice mean nothing once it is made or left. */
  function endTheChoice(): Then {
    const chosen = then
    if (chosen !== null) list.value = null
    then = null
    return chosen
  }

  function which(head: string, from: readonly Reachable[], next: Then): void {
    const more = from.length - MOST_LINES
    list.value = {
      head,
      lines: from.slice(0, MOST_LINES).map(lineOf),
      more: more > 0 ? `${more} more in All conversations` : null,
    }
    said.value = null
    then = next
  }

  async function openLine(line: WaitingLine): Promise<void> {
    if (then === null && !waiting().some((one) => one.key === line.key))
      said.value = { words: `${line.name}’s request has ended.`, listAgain: true }
    else if ((await theWayIsClear()) && (await open(line)))
      said.value = { words: `Opened ${line.name}.`, listAgain: true }
  }

  /** What it says where something was not done; the words stay in the box. */
  function notDone(
    name: string,
    why: 'not-opened' | 'waits-for-you' | 'failed' | { readonly because: string },
  ): void {
    if (typeof why === 'object') say(`Not sent. ${why.because}`)
    else if (why === 'waits-for-you') say(`${name} waits for your answer first.`)
    else say(why === 'failed' ? 'That didn’t work. Try again.' : `Couldn’t open ${name}.`)
  }

  type One = Pick<Reachable, 'sessionId' | 'name'>
  const isElsewhere = ({ sessionId }: One): boolean =>
    everyone.value.some((one) => one.sessionId === sessionId && one.elsewhere)

  async function stop(one: One): Promise<void> {
    if (isElsewhere(one)) return say(`${one.name} is open in another window. Stop it there.`)
    if (!(await theWayIsClear())) return
    const did = await acts.stop(one.sessionId)
    if (did === 'stopping') say(`Stopping ${one.name}.`)
    else if (did === 'not-working') say(`${one.name} isn’t working now.`)
    else notDone(one.name, did)
  }

  /** Whether the words went. */
  async function tell(one: One, words: string, dictated: boolean): Promise<boolean> {
    if (isElsewhere(one)) say(`${one.name} is open in another window. Write there.`)
    else if (words.startsWith('/')) say(`Write commands in ${one.name}’s own box.`)
    else if (await theWayIsClear()) {
      const did = await acts.tell(one.sessionId, words, dictated)
      if (did === 'sent') say(`Sent to ${one.name}.`)
      else if (did === 'queued') say(`${one.name} gets it next.`)
      else notDone(one.name, did)
      return did === 'sent' || did === 'queued'
    }
    return false
  }

  function whomToStop(head: string): void {
    if (working.value.length > 0) return which(head, working.value, { is: 'stop' })
    list.value = null
    say('No one is working now.')
  }

  /** Whether the question on screen got the words. */
  async function answer(words: string): Promise<boolean> {
    if (!(await theWayIsClear())) return false
    const did = await acts.answer(words, isDictated.value)
    if (typeof did === 'object') {
      say('because' in did ? `Not sent. ${did.because}` : `Answered ${did.answered}.`)
      return 'answered' in did
    }
    say(
      {
        'no-question': 'No question is open here.',
        'several-questions': 'More than one question is open here. Answer on the card.',
        choices: 'Choose on the card.',
        begun: 'You’ve begun an answer on the card. Send it there.',
      }[did],
    )
    return false
  }

  /** Goes on with a line of the list: with what the list was asked for, else by opening it. */
  async function goOnWith(line: WaitingLine): Promise<void> {
    if (then === null || !('sessionId' in line.opens)) return openLine(line)
    const next = endTheChoice()!
    const one = { sessionId: line.opens.sessionId, name: line.name }
    if (next.is === 'stop') return stop(one)
    if (await tell(one, next.words, next.dictated)) return takeOut(next.text)
    draft.value = joiningTheBox(draft.value, next.text)
    isDictated.value ||= next.dictated
    standing = next.text
  }

  async function pick(line: WaitingLine): Promise<void> {
    const text = then === null ? '' : standing
    standing = ''
    await goOnWith(line)
    // A stop has no words to lose, so it leaves the box whatever came of it.
    if (/^\s*stop/i.test(text)) takeOut(text)
  }

  function read(text: string): AssistantRequest {
    const names = [...new Set(everyone.value.map((one) => one.name))]
    const request = assistantRequest(text, names)
    return request?.is === 'pick' && then === null ? null : request
  }

  /**
   * What `text` asks for, where `before` stood in the box already: what came after it finishes it,
   * or is a request of its own. So a new request never goes to an agent as words for another.
   */
  function meantBy(
    text: string,
    before: string,
  ): { readonly request: AssistantRequest; readonly isNew: boolean } {
    const whole = read(text)
    if (before === '') return { request: whole, isNew: false }
    const first = read(before)
    const isUnfinished =
      first !== null &&
      (first.is === 'stop-whom' ||
        first.is === 'nothing-to-tell' ||
        (first.is === 'tell-whom' && first.name === '') ||
        (first.is === 'answer' && first.words === ''))
    const finishes = whole !== null && ['stop', 'tell', 'answer'].includes(whole.is)
    const added = isUnfinished && finishes ? null : read(text.slice(before.length).trim())
    return { request: added ?? whole, isNew: added !== null }
  }

  /**
   * Whether `before` stays in the box when a new request behind it was carried out: words someone
   * wrote and never sent, and words for an agent that couldn't go, unless they were said again.
   */
  function staysBehind(before: string, request: AssistantRequest): boolean {
    if (request?.is === 'pick') return false
    const first = /^(tell|answer)\b/i.exec(before)?.[1]?.toLowerCase()
    return before !== standing || (first !== undefined && first !== request?.is)
  }

  /** `spoken`: the end of `text` that was said just now; what stood before it is an older request. */
  async function ask(text: string, spoken = ''): Promise<void> {
    const stood = spoken === '' ? standing : text.slice(0, -spoken.length).trimEnd()
    const before = text.startsWith(stood) ? stood : ''
    const { request, isNew } = meantBy(text, before)
    const stays = isNew && staysBehind(before, request)
    const wasDictated = isDictated.value
    standing = ''
    if (!(await carryOut(request, text))) standing = text
    else {
      takeOut(text)
      if (!stays) return
      draft.value = joiningTheBox(draft.value, before)
      isDictated.value = wasDictated
      standing = before
    }
  }

  /** Whether it was carried out; else it says what it needs, and the words stay in the box. */
  async function carryOut(request: AssistantRequest, text: string): Promise<boolean> {
    if (request === null) {
      say('Try: Who needs me? · Open the second. · Stop … · Tell … · Answer …')
      return false
    }
    const isAboutSomeone = /stop|tell/.test(request.is)
    if (isAboutSomeone && acts.reachable.value === null) {
      say('Still reading who is here. Ask again in a moment.')
      return false
    }
    if ('number' in request) {
      if (request.is === 'stop-number' && then?.is !== 'stop') {
        whomToStop('Stop whom?')
        return false
      }
      const line = list.value?.lines[request.number - 1]
      if (list.value === null) whoNeedsMe()
      // A number that isn't in the list: the list itself says so.
      else if (line === undefined) said.value = null
      else if (request.is === 'open') await openLine(line)
      else {
        // Its own words go first: where the request it belongs to can't go, that one stays alone.
        takeOut(text)
        await goOnWith(line)
      }
      return true
    }
    endTheChoice()
    switch (request.is) {
      case 'who-needs-me':
        whoNeedsMe()
        return true
      case 'settings':
        say('There’s nothing to set yet.')
        return true
      case 'stop-whom':
        whomToStop('Stop whom?')
        return false
      case 'stop-everyone':
        say('To stop everyone, use Pause at the top.')
        return false
      case 'stop-later':
        say(`Write just: Stop ${request.name}.`)
        return false
      case 'stop': {
        const fit = working.value.filter((one) => isNamed(one.name, request.name))
        if (fit.length === 1) {
          await stop(fit[0]!)
          return true
        }
        if (fit.length === 0) whomToStop(`No one called ${request.name} is working. Working now:`)
        else which('Which one?', fit, { is: 'stop' })
        return false
      }
      case 'tell-whom':
        say(request.name === '' ? 'Tell whom?' : `I know no one called ${request.name}.`)
        return false
      case 'nothing-to-tell':
        say(`Tell ${request.name} what?`)
        return false
      case 'tell': {
        const { words } = request
        const fit = everyone.value.filter((one) => isNamed(one.name, request.name))
        if (fit.length === 1) return tell(fit[0]!, words, isDictated.value)
        which('Which one?', fit, { is: 'tell', words, dictated: isDictated.value, text })
        return false
      }
      case 'answer':
        if (request.words !== '') return answer(request.words)
        say('Write: Answer, then your words.')
        return false
    }
  }

  return { list, said, ask, pick, showListAgain: () => (said.value = null) }
}
