import { shown } from './states.js'

const element = (id) => document.getElementById(id)
let revision = 0
let closed = false
let busy = false
let again
const channel = window.createPluginUiRpc(
  () => revision,
  () => closed,
)

/** One downloadable part of the plugin, drawn in the elements whose ids begin with its name. */
function section(part) {
  /** The person pressed Delete and is being asked once more. */
  let asking = false
  let last = ''
  let lastWords = ''
  const its = (name) => element(`${part}-${name}`)
  async function press(action) {
    if (busy) return
    busy = true
    try {
      if (action === 'ask' || action === 'keep') asking = action === 'ask'
      else {
        asking = false
        await channel.rpc('proposeConfig', { action, part })
      }
      await refresh()
    } catch {
      window.settingsLoadState.fail()
    } finally {
      busy = false
    }
  }
  return function show(view) {
    const { says, bar, ready = false, buttons = [] } = shown(part, view, asking)
    // What a part offers once it can be used, if it has any such thing.
    its('ready')?.toggleAttribute('hidden', !ready)
    const progress = its('bar')
    progress.hidden = bar === undefined
    if (typeof bar === 'number') progress.value = bar
    else progress.removeAttribute('value')
    // Only what changed is drawn again, so a button keeps its focus while the numbers run.
    const words = JSON.stringify(says)
    if (words !== lastWords)
      its('says').replaceChildren(
        ...says.map((line) => Object.assign(document.createElement('p'), { textContent: line })),
      )
    lastWords = words
    const drawn = JSON.stringify(buttons)
    if (drawn === last) return
    last = drawn
    const had = its('buttons').contains(document.activeElement)
    its('buttons').replaceChildren(
      ...buttons.map(([label, action]) => {
        const button = Object.assign(document.createElement('button'), {
          type: 'button',
          textContent: label,
        })
        button.addEventListener('click', () => void press(action))
        return button
      }),
    )
    if (had) its('buttons').querySelector('button')?.focus()
  }
}
const showSpeech = section('speech')
const showVoices = section('voices')

const list = window.voiceList(element('voice-list'), element('try-voice'))
let lastVoices = ''
function showAgents({ list: all, assignments, sample }) {
  element('sample').textContent = sample
  const now = JSON.stringify([all, assignments])
  if (now === lastVoices) return
  lastVoices = now
  element('agents').hidden = assignments.length === 0
  element('no-agents').hidden = assignments.length > 0
  element('agent-rows').replaceChildren(
    ...window.agentRows(
      assignments,
      ({ voiceName }) => [[voiceName]],
      (slug) => void change({ action: 'remove-voice', slug }),
    ),
  )
  list.show(all)
}

/** Goes on looking after a read that failed, so the progress never stands still. */
function lookAgain() {
  again = setTimeout(
    () =>
      void refresh().catch(() => {
        window.settingsLoadState.fail()
        if (!closed) lookAgain()
      }),
    1000,
  )
}

async function refresh() {
  clearTimeout(again)
  const view = await channel.rpc('read', { surface: 'private-speech' })
  if (closed) return
  revision = view.configRevision
  showSpeech(view)
  // Windows has no voices yet.
  element('voices-part').hidden = !view.voices
  if (view.voices) {
    element('about').textContent =
      'Recordings become text, and agents’ voices are made, on this computer.'
    showVoices(view)
    showAgents(view)
  }
  element('status').textContent = ''
  delete element('status').dataset.tone
  window.settingsLoadState.ready()
  if ([view.speech, view.voices].some((part) => ['downloading', 'checking'].includes(part?.state)))
    lookAgain()
}

async function change(payload) {
  if (busy) return
  busy = true
  const play = element('try-voice')
  if (payload.action === 'try-voice') {
    play.disabled = true
    element('sample').textContent = 'Making speech…'
  }
  try {
    await channel.rpc('proposeConfig', payload)
    await refresh()
  } catch {
    window.settingsLoadState.fail()
  } finally {
    busy = false
    play.disabled = !list.chosen()
  }
}
element('try-form').addEventListener('submit', (event) => {
  event.preventDefault()
  if (list.chosen())
    void change({
      action: 'try-voice',
      voiceId: list.chosen(),
      text: element('try-text').value,
    })
})

window.addEventListener('pagehide', () => {
  closed = true
  clearTimeout(again)
  channel.close()
})
void refresh().catch(window.settingsLoadState.fail)
