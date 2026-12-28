import { shown } from './states.js'

const element = (id) => document.getElementById(id)
let revision = 0
let closed = false
let busy = false
/** The person pressed Delete and is being asked once more. */
let asking = false
let again
const channel = window.createPluginUiRpc(
  () => revision,
  () => closed,
)
let last = ''
let lastWords = ''
function show(view) {
  const { says, bar, buttons = [] } = shown(view, asking)
  const progress = element('bar')
  progress.hidden = bar === undefined
  if (typeof bar === 'number') progress.value = bar
  else progress.removeAttribute('value')
  // Only what changed is drawn again, so a button keeps its focus while the numbers run.
  const words = JSON.stringify(says)
  if (words !== lastWords)
    element('says').replaceChildren(
      ...says.map((line) => Object.assign(document.createElement('p'), { textContent: line })),
    )
  lastWords = words
  const now = JSON.stringify(buttons)
  if (now === last) return
  last = now
  const had = element('buttons').contains(document.activeElement)
  element('buttons').replaceChildren(
    ...buttons.map(([label, action]) => {
      const button = Object.assign(document.createElement('button'), {
        type: 'button',
        textContent: label,
      })
      button.addEventListener('click', () => void press(action))
      return button
    }),
  )
  if (had) element('buttons').querySelector('button')?.focus()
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
  show(view)
  element('status').textContent = ''
  delete element('status').dataset.tone
  window.settingsLoadState.ready()
  if (['downloading', 'checking'].includes(view.speech.state)) lookAgain()
}

async function press(action) {
  if (busy) return
  busy = true
  try {
    if (action === 'ask' || action === 'keep') asking = action === 'ask'
    else {
      asking = false
      await channel.rpc('proposeConfig', { action })
    }
    await refresh()
  } catch {
    window.settingsLoadState.fail()
  } finally {
    busy = false
  }
}

window.addEventListener('pagehide', () => {
  closed = true
  clearTimeout(again)
  channel.close()
})
void refresh().catch(window.settingsLoadState.fail)
