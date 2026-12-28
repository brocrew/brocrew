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
const gb = (bytes) => (bytes / 1e9).toFixed(1)

/** What the page says and offers in each state; `bar` is how much is done, or true while unknown. */
function shown({ speech, memory, uses }) {
  const size = `${gb(speech.total)} GB`
  const download = (label) => [label, 'download']
  if (memory?.enough === false)
    return {
      says: [
        `Private Speech can't run on this computer. It needs ${memory.needed} GB of memory, and this one has ${memory.here}.`,
      ],
    }
  const states = {
    none: () => ({
      says: [
        'fihrIA, made for Darija mixed with French and English.',
        `Uses about ${uses} GB of memory while it works.`,
        ...(memory ? [`This computer has ${memory.here}, so other programs may get slow.`] : []),
      ],
      buttons: [download(`Download ${size}`)],
    }),
    downloading: () => ({
      says: [`Downloading… ${gb(speech.done)} of ${size}`],
      bar: speech.done / speech.total,
      buttons: [['Stop', 'stop']],
    }),
    checking: () => ({ says: ['Checking…'], bar: true }),
    stopped: () => ({
      says: [
        `The download stopped at ${gb(speech.done)} of ${size}.${speech.lost ? ' Check your internet connection.' : ''}`,
      ],
      bar: speech.done / speech.total,
      buttons: [download('Continue'), ...(speech.done ? [['Delete download', 'ask']] : [])],
    }),
    ready: () => ({
      says: [`Ready. Uses ${size} of disk space.`, 'Choose Private Speech at the microphone.'],
      buttons: [['Delete download', 'ask']],
    }),
    deleting: () => ({ says: ['Deleting…'], bar: true }),
    'no-room': () => ({
      says: [`Not enough disk space. Free up ${gb(speech.missing)} GB.`],
      buttons: [download('Try again')],
    }),
    damaged: () => ({
      says: ['The download was damaged and has been deleted.'],
      buttons: [download('Download again')],
    }),
  }
  if (asking && ['ready', 'stopped'].includes(speech.state))
    return {
      says: ['Delete the download? Private Speech stops working until you download it again.'],
      buttons: [
        [`Delete ${gb(speech.state === 'ready' ? speech.total : speech.done)} GB`, 'delete'],
        ['Cancel', 'keep'],
      ],
    }
  asking = false
  return states[speech.state]()
}

let last = ''
function show(view) {
  const { says, bar, buttons = [] } = shown(view)
  const progress = element('bar')
  progress.hidden = bar === undefined
  if (typeof bar === 'number') progress.value = bar
  else progress.removeAttribute('value')
  // Only what changed is drawn again, so a button keeps its focus while the numbers run.
  element('says').replaceChildren(
    ...says.map((line) => Object.assign(document.createElement('p'), { textContent: line })),
  )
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

async function refresh() {
  clearTimeout(again)
  const view = await channel.rpc('read', { surface: 'private-speech' })
  if (closed) return
  revision = view.configRevision
  show(view)
  element('status').textContent = ''
  delete element('status').dataset.tone
  window.settingsLoadState.ready()
  if (['downloading', 'checking', 'deleting'].includes(view.speech.state))
    again = setTimeout(() => void refresh().catch(window.settingsLoadState.fail), 1000)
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
