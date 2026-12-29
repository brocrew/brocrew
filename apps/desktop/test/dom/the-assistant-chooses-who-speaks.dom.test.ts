import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { SpeakingState } from '../../src/shared/speaking'
import type { SpeechChoice, SpeechPlugin } from '../../src/shared/speech-choice'
import { disposeRuntimeScreenFixture, installRuntimeScreenFixture } from './runtime-screen-fixture'
import { askedScreen, change, onAskedOfWindow, refused } from './asked-screen.fixture'
import { windowCleanup } from './harness'

const FERN: SpeechPlugin = { id: 'fern', name: 'Fern', note: 'Texts go to a fictional company.' }
const ELM: SpeechPlugin = { id: 'elm', name: 'Elm', note: 'Recordings stay on this computer.' }

/** What main keeps of a choice, and answers. */
function chosenFrom<State extends SpeechChoice>(start: State) {
  let state = start
  return {
    is: (next: Partial<State>) => (state = { ...state, ...next }),
    client: {
      read: vi.fn(async () => state),
      choose: vi.fn(async (id: string | null) => {
        const chosen = state.plugins?.find((one) => one.id === id) ?? null
        return (state = { ...state, chosen, decided: true })
      }),
      onChanged: () => () => {},
    },
  }
}
let speaking: ReturnType<typeof chosenFrom<SpeakingState>>
let dictation: ReturnType<typeof chosenFrom<SpeechChoice>>

beforeEach(() => {
  installRuntimeScreenFixture()
  speaking = chosenFrom<SpeakingState>({ chosen: null, plugins: [FERN], decided: false })
  dictation = chosenFrom<SpeechChoice>({ chosen: null, plugins: [ELM] })
  Object.assign(window.api, {
    onAskedOfWindow,
    speaking: speaking.client,
    dictation: dictation.client,
    voice: { ...window.api.voice, supported: true },
  })
})
const cleanUp = windowCleanup()
afterEach(async () => {
  disposeRuntimeScreenFixture()
  await cleanUp()
})

it('chooses who speaks, and says what then happens to the texts', async () => {
  await askedScreen()
  await expect(change('choose-who-speaks', { target: 'fern' })).resolves.toEqual({
    done: true,
    says: 'Fern speaks now. Texts go to a fictional company.',
  })
  expect(speaking.client.choose.mock.calls).toEqual([['fern']])
  expect(dictation.client.choose).not.toHaveBeenCalled()
  const own = /mac/i.test(navigator.platform) ? 'This Mac' : 'This PC'
  await expect(change('choose-who-speaks', { target: own })).resolves.toMatchObject({
    done: true,
    says: expect.stringContaining('Agents can’t speak.'),
  })
  expect(speaking.client.choose).toHaveBeenLastCalledWith(null)
})

it('chooses who writes down what is said, and says where recordings go', async () => {
  await askedScreen()
  await expect(change('choose-who-writes-down', { target: 'Elm' })).resolves.toEqual({
    done: true,
    says: 'Elm writes down what is said now. Recordings stay on this computer.',
  })
  expect(dictation.client.choose.mock.calls).toEqual([['elm']])
  await expect(change('choose-who-writes-down', { target: 'This Mac' })).resolves.toEqual({
    done: true,
    says: 'This Mac writes down what is said now. Speech becomes text on this Mac.',
  })
  expect(dictation.client.choose).toHaveBeenLastCalledWith(null)
})

it('chooses only among what is there, and never says so where it was not taken', async () => {
  await askedScreen()
  await expect(change('choose-who-writes-down', { target: 'Fern' })).resolves.toEqual({
    done: false,
    says: 'There is no Fern to choose. There are: This Mac, Elm.',
  })
  dictation.is({ plugins: null })
  await expect(change('choose-who-writes-down', { target: 'Elm' })).resolves.toEqual(
    refused('Try again in a moment.'),
  )
  expect(dictation.client.choose).not.toHaveBeenCalled()
  speaking.client.choose.mockRejectedValue(new Error('a fictional reason'))
  await expect(change('choose-who-speaks', { target: 'Fern' })).resolves.toEqual(
    refused('Fern was not taken.'),
  )
})
