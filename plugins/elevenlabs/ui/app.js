const element = (id) => document.getElementById(id)
const status = element('status')
const controls = element('controls')
let revision = 0
let closed = false
let editingKey = false
let reload
const channel = window.createPluginUiRpc(
  () => revision,
  () => closed,
)

function showAssignments(assignments, assignmentsHidden = 0) {
  const rows = assignments.map(({ slug, name, voiceId, voiceName, speed }) => {
    const row = document.createElement('tr')
    row.insertCell().textContent = name === slug ? slug : `${name} (${slug})`
    const voice = row.insertCell()
    if (voiceName) {
      const id = document.createElement('small')
      id.textContent = voiceId
      voice.append(voiceName, document.createElement('br'), id)
    } else voice.textContent = voiceId
    row.insertCell().textContent = speed === undefined ? 'Normal' : String(speed)
    const remove = document.createElement('button')
    remove.type = 'button'
    remove.textContent = 'Remove'
    remove.setAttribute('aria-label', `Remove voice for ${name} (${slug})`)
    remove.addEventListener('click', () => apply({ action: 'remove-voice', slug }))
    row.insertCell().append(remove)
    return row
  })
  element('voices').replaceChildren(...rows)
  element('no-voices').hidden = rows.length > 0
  const hidden = element('hidden-assignments')
  hidden.hidden = !assignmentsHidden
  hidden.textContent = `${assignmentsHidden} more not shown.`
  element('assignments').hidden = rows.length === 0
}

const VOICES_NOTE = {
  loading: 'Loading voices…',
  failed: 'Could not load voices. Check the key.',
  none: 'No voices',
  more: 'Showing the first voices only.',
}
let chosenVoice = ''
function pressVoice(id) {
  chosenVoice = id
  for (const one of element('voice-list').querySelectorAll('button'))
    one.setAttribute('aria-pressed', String(one.value === id))
  element('try-voice').disabled = id === ''
}
function showVoices({ voices, voicesState, voicesProblem }) {
  if (!voices.some(({ id }) => id === chosenVoice)) chosenVoice = ''
  element('voice-list').replaceChildren(
    ...voices.map(({ id, name, detail }) => {
      const item = document.createElement('li')
      const pick = document.createElement('button')
      pick.type = 'button'
      pick.value = id
      pick.append(name)
      if (detail) {
        const labels = document.createElement('small')
        labels.textContent = detail
        pick.append(document.createElement('br'), labels)
      }
      pick.addEventListener('click', () => pressVoice(id))
      item.append(pick)
      return item
    }),
  )
  const note =
    voices.length === 0 && voicesState === 'ready' ? 'No voices' : VOICES_NOTE[voicesState]
  element('voice-note').textContent = (voicesState === 'failed' && voicesProblem) || note || ''
  pressVoice(chosenVoice)
  clearTimeout(reload)
  if (voicesState === 'loading') reload = setTimeout(() => void pollVoices(), 1500)
}

function showKey(saved) {
  element('key-status').textContent = saved ? 'Saved' : 'Not set'
  element('key-form').hidden = saved && !editingKey
  element('saved-key').hidden = !saved
}

// While the list loads, only the list is redrawn, so nothing the person is typing is replaced.
async function pollVoices() {
  try {
    const view = await channel.rpc('read', { surface: 'elevenlabs' })
    if (closed) return
    revision = view.configRevision
    showAssignments(view.assignments, view.assignmentsHidden)
    showVoices(view)
  } catch {
    // The next full read reports a lost page.
  }
}

async function refresh() {
  const view = await channel.rpc('read', { surface: 'elevenlabs' })
  revision = view.configRevision
  showKey(view.keySaved)
  element('key-result').textContent =
    {
      works: 'Works',
      refused: 'ElevenLabs refused this key.',
      unavailable: 'Could not check the key. Try again.',
      missing: `ElevenLabs refused this key: ${view.keyMissing ? `it is missing the ${view.keyMissing} permission` : 'a permission is missing'}.`,
    }[view.keyResult] ?? ''
  const balance = view.balance
  element('key-balance').textContent = balance
    ? `Plan ${balance.plan}. ${balance.used.toLocaleString('en')} of ${balance.limit.toLocaleString('en')} characters used.`
    : view.balanceNote === 'missing'
      ? `Balance is not available to this key: ${view.balanceMissing ? `it needs the ${view.balanceMissing} permission` : 'a permission is missing'}.`
      : view.balanceNote === 'unavailable'
        ? 'The balance could not be read. Try again.'
        : ''
  element('key-permissions').textContent =
    `Key permissions used: ${view.permissions.join(', ')} (user_read is for the balance, speech_to_text for dictation).`
  element('intro-enabled').checked = view.intro.enabled
  element('intro-template').value = view.intro.template
  element('intro-template').required = view.intro.enabled
  element('preview-result').textContent = view.previewResult
  showAssignments(view.assignments, view.assignmentsHidden)
  showVoices(view)
  allIsWell()
}

function allIsWell() {
  status.textContent = ''
  delete status.dataset.tone
  window.settingsLoadState.ready()
}

async function apply(payload) {
  if (controls.disabled) return
  controls.disabled = true
  status.textContent = payload.action === 'try-voice' ? 'Making speech…' : 'Applying…'
  try {
    await channel.rpc('proposeConfig', payload)
    await refresh()
  } catch {
    window.settingsLoadState.fail()
  } finally {
    controls.disabled = false
  }
}

function submit(id, onSubmit) {
  element(id).addEventListener('submit', (event) => {
    event.preventDefault()
    onSubmit()
  })
}

submit('key-form', () => {
  const input = element('key')
  const key = input.value.trim()
  input.value = ''
  editingKey = false
  if (key) void apply({ action: 'save-key', key })
})
// This page can't lead to another one, so the plugin opens the person's browser. What they have
// typed here stays.
element('get-key').addEventListener('click', async () => {
  if (controls.disabled) return
  controls.disabled = true
  try {
    await channel.rpc('proposeConfig', { action: 'get-key' })
    await pollVoices()
    allIsWell()
  } catch {
    window.settingsLoadState.fail()
  } finally {
    controls.disabled = false
  }
})
element('replace-key').addEventListener('click', () => {
  editingKey = true
  showKey(true)
  element('key').focus()
})
element('check-key').addEventListener('click', () => apply({ action: 'check-key' }))
element('remove-key').addEventListener('click', () => {
  element('key').value = ''
  editingKey = false
  void apply({ action: 'remove-key' })
})
element('intro-enabled').addEventListener('change', (event) => {
  element('intro-template').required = event.currentTarget.checked
})
submit('intro-form', () =>
  apply({
    action: 'save-intro',
    enabled: element('intro-enabled').checked,
    template: element('intro-template').value,
  }),
)
submit('try-form', () => {
  if (!chosenVoice) return
  void apply({
    action: 'try-voice',
    voiceId: chosenVoice,
    text: element('try-text').value,
  })
})
window.addEventListener('pagehide', () => {
  closed = true
  channel.close()
})
void refresh().catch(() => window.settingsLoadState.fail())
