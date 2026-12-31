import type { AskedOfWindow, WindowDid } from '../../../shared/asked-of-window'
import { DEFAULT_PROFILE_ID } from '../../../shared/profile-name'
import { agentName, sameName, type AgentIdentityName } from '../../../shared/runtime-ipc'
import type { SessionRecord } from '../lib/session-record'
import { theLastAnswer } from '../lib/transcript'
import { microphoneIsOpen } from '../lib/voice-input'
import { did, not } from '../lib/window-did'
import { isReadingAloud, onceHeard, readable, stopReading, useReader } from './useReadAloud'

type Reading = Extract<AskedOfWindow, { kind: 'read-aloud' | 'stop-reading' | 'who-reads' }>

const NOBODY = not('This computer has no voice of its own, and no plugin here reads aloud.')
const WAITS = did('An agent is still speaking. The answer is next in line after that.')

/** What the menu shows a person at their first press, for the assistant to ask them. */
const theyChoose = (choices: readonly { name: string; note: string }[]): WindowDid =>
  not(
    [
      'Nobody has chosen yet who reads aloud, so nothing was read. Ask the person who it shall be, then set that with who-reads and read it aloud:',
      ...choices.map(({ name, note }) => `- ${name}: ${note}`),
    ].join('\n'),
  )

/** Has a conversation's last answer read aloud, as the button beside it does, and says who reads. */
export function useReadingForPerson({
  conversation,
  ofRecord,
  agents,
}: {
  conversation: (target: string) => Promise<WindowDid | { sessionId: string; name: string }>
  ofRecord: <Has>(sessionId: string, ask: (record: SessionRecord) => Has) => Promise<Has | null>
  agents: () => readonly AgentIdentityName[] | null
}): (asked: Reading) => Promise<WindowDid> {
  const reader = useReader()

  async function readAloud(target: string): Promise<WindowDid> {
    const found = await conversation(target)
    if ('done' in found) return found
    const { sessionId, name } = found
    const read = await ofRecord(sessionId, ({ transcript, meta }) => ({
      words: theLastAnswer(transcript.items),
      profileId: meta?.profileId,
    }))
    if (read === null) return not(`${name} could not be read.`)
    const { words, profileId } = read
    if (words === null) return not(`No finished answer is among the latest messages of ${name}.`)
    if (readable(words).length === 0)
      return not(`The last answer of ${name} has no words to read aloud.`)
    if (reader.value === null) return NOBODY
    if (microphoneIsOpen.value)
      return not('The microphone is open, and nothing is read aloud meanwhile. Try again after it.')
    const here = reader.value
    const now = here.now(sessionId, words)
    if (now === 'waiting') return WAITS
    if (now === 'playing') return did(`The last answer of ${name} is being read.`)
    if (now === 'starting')
      return not(`The last answer of ${name} was asked for already, and nothing is heard yet.`)
    const by = {
      sessionId,
      profileId,
      name: agentName(profileId || DEFAULT_PROFILE_ID, agents() ?? []),
    }
    const heard = onceHeard(here, sessionId, words)
    const came = await Promise.race([here.start(by, words), heard])
    if (came === 'stopped') return not('The reading was stopped.')
    if (came === 'failed') return not(here.whyNot() ?? 'It could not be read aloud.')
    if (came === 'waiting') return WAITS
    if (came === 'unchosen') {
      const { choices, discovering } = (reader.value ?? here).who
      if (discovering) return not('The available voices couldn’t be checked. Try Read aloud again.')
      return choices.length === 0 ? NOBODY : theyChoose(choices)
    }
    // Not by whom: a plugin reads for an agent without a voice there in the computer's own.
    const how = came === 'read' ? 'has been read aloud' : 'is being read aloud now'
    return did(`The last answer of ${name} ${how}.`)
  }

  function stop(): WindowDid {
    if (!isReadingAloud.value) return not('Nothing is being read aloud in this window.')
    stopReading()
    return did('The reading has stopped.')
  }

  async function choose(called: string): Promise<WindowDid> {
    await reader.value?.look()
    if (reader.value === null) return NOBODY
    const { choices } = reader.value.who
    const one = choices.find(({ name }) => sameName(name, called))
    if (choices.length === 0) return NOBODY
    if (one === undefined)
      return not(
        `${called} can’t read aloud here. It can be: ${choices.map(({ name }) => name).join(', ')}.`,
      )
    await reader.value.choose(one.id)
    if (reader.value?.who.inUse?.id !== one.id) return not(`${one.name} was not chosen.`)
    return did(`${one.name} reads aloud from now on, on this whole computer. ${one.note}`)
  }

  return async (asked) => {
    if (asked.kind === 'read-aloud') return readAloud(asked.target)
    return asked.kind === 'stop-reading' ? stop() : choose(asked.target)
  }
}
