import { computed, ref, shallowRef, type Ref } from 'vue'
import { assistantRequest, isNamed } from '../lib/assistant-requests'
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
type Then = { readonly is: 'stop' } | { readonly is: 'tell'; readonly words: string } | null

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

  const say = (words: string): void => {
    said.value = { words }
  }
  async function theWayIsClear(): Promise<boolean> {
    const clear = await clearTheWay()
    if (!clear) say('Close what is open in front first.')
    return clear
  }
  const working = computed(() => acts.reachable.value.filter((one) => one.working))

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
    list.value = { head, lines: from.slice(0, MOST_LINES).map(lineOf), more: null }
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

  async function stop(one: { readonly sessionId: string; readonly name: string }): Promise<void> {
    if (!(await theWayIsClear())) return
    const did = await acts.stop(one.sessionId)
    if (did === 'stopping') say(`Stopping ${one.name}.`)
    else if (did === 'not-working') say(`${one.name} isn’t working now.`)
    else notDone(one.name, did)
  }

  async function tell(
    one: { readonly sessionId: string; readonly name: string },
    words: string,
  ): Promise<void> {
    const asked = draft.value
    draft.value = ''
    const did = (await clearTheWay())
      ? await acts.tell(one.sessionId, words)
      : { because: 'Close what is open in front first.' }
    if (did === 'sent') return say(`Sent to ${one.name}.`)
    if (did === 'queued') return say(`${one.name} gets it next.`)
    // What was asked, whole, unless something new was typed meanwhile.
    if (draft.value === '') draft.value = asked === '' ? `Tell ${one.name} ${words}` : asked
    notDone(one.name, did)
  }

  function whomToStop(head: string): void {
    draft.value = ''
    if (working.value.length === 0) {
      list.value = null
      return say('No one is working now.')
    }
    which(head, working.value, { is: 'stop' })
  }

  async function answer(words: string): Promise<void> {
    if (words === '') return say('Write: Answer, then your words.')
    if (!(await theWayIsClear())) return
    const did = await acts.answer(words)
    if (typeof did === 'object') {
      if ('because' in did) return say(`Not sent. ${did.because}`)
      draft.value = ''
      return say(`Answered ${did.answered}.`)
    }
    say(
      {
        'no-question': 'No question is open here.',
        'several-questions': 'More than one question is open here. Answer on the card.',
        choices: 'Choose on the card.',
        begun: 'You’ve begun an answer on the card. Send it there.',
      }[did],
    )
  }

  /** Goes on with a line of the list: with what the list was asked for, else by opening it. */
  async function pick(line: WaitingLine): Promise<void> {
    if (then === null || !('sessionId' in line.opens)) return openLine(line)
    const next = endTheChoice()!
    const one = { sessionId: line.opens.sessionId, name: line.name }
    if (next.is === 'stop') await stop(one)
    else await tell(one, next.words)
  }

  async function ask(text: string): Promise<void> {
    const names = [...new Set(acts.reachable.value.map((one) => one.name))]
    const request = assistantRequest(text, names)
    const choosing = then !== null
    if (request === null || (request.is === 'pick' && !choosing))
      return say('Try: Who needs me? · Open the second. · Stop … · Tell … · Answer …')
    if ('number' in request) {
      if (request.is === 'stop-number' && !(choosing && then?.is === 'stop'))
        return whomToStop('Stop whom?')
      draft.value = ''
      if (list.value === null) return whoNeedsMe()
      const line = list.value.lines[request.number - 1]
      // A number that isn't in the list: the list itself says so.
      if (line === undefined) said.value = null
      else await (request.is === 'open' ? openLine(line) : pick(line))
      return
    }
    endTheChoice()
    switch (request.is) {
      case 'who-needs-me':
        draft.value = ''
        return whoNeedsMe()
      case 'stop-whom':
        return whomToStop('Stop whom?')
      case 'stop-everyone':
        return say('To stop everyone, use Pause at the top.')
      case 'stop-later':
        return say(`Write just: Stop ${request.name}.`)
      case 'stop': {
        const fit = working.value.filter((one) => isNamed(one.name, request.name))
        if (fit.length === 0)
          return whomToStop(`No one called ${request.name} is working. Working now:`)
        draft.value = ''
        if (fit.length === 1) return stop(fit[0]!)
        return which('Which one?', fit, { is: 'stop' })
      }
      case 'tell-whom':
        return say(request.name === '' ? 'Tell whom?' : `I know no one called ${request.name}.`)
      case 'nothing-to-tell':
        return say(`Tell ${request.name} what?`)
      case 'tell': {
        const fit = acts.reachable.value.filter((one) => isNamed(one.name, request.name))
        if (fit.length === 1) return tell(fit[0]!, request.words)
        draft.value = ''
        return which('Which one?', fit, { is: 'tell', words: request.words })
      }
      case 'answer':
        return answer(request.words)
    }
  }

  return { list, said, ask, pick, showListAgain: () => (said.value = null) }
}
