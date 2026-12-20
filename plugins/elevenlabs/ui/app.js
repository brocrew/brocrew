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

function showAssignments(assignments) {
  const rows = assignments.map(({ slug, name, voiceId }) => {
    const row = document.createElement('tr')
    row.insertCell().textContent = name === slug ? slug : `${name} (${slug})`
    row.insertCell().textContent = voiceId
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
  element('assignments').hidden = rows.length === 0
}

const VOICES_EMPTY = {
  loading: 'Loading voices…',
  failed: 'Could not load voices. Check the key.',
  none: 'No voices',
  ready: 'Choose a voice',
  more: 'Choose a voice',
}
function showVoices({ voices, voicesState }) {
  const select = element('voice-id')
  const chosen = select.value
  const option = (value, text) => Object.assign(document.createElement('option'), { value, text })
  select.replaceChildren(
    option(
      '',
      voices.length === 0 && voicesState === 'ready' ? 'No voices' : VOICES_EMPTY[voicesState],
    ),
    ...voices.map(({ id, name }) => option(id, name)),
  )
  select.value = chosen
  select.disabled = voices.length === 0
  element('try-voice').disabled = select.disabled
  element('more-voices').hidden = voicesState !== 'more'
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
    }[view.keyResult] ?? ''
  element('intro-enabled').checked = view.intro.enabled
  element('intro-template').value = view.intro.template
  element('intro-template').required = view.intro.enabled
  element('preview-result').textContent = view.previewResult
  showAssignments(view.assignments)
  showVoices(view)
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
element('replace-key').addEventListener('click', () => {
  editingKey = true
  showKey(true)
  element('key').focus()
})
element('remove-key').addEventListener('click', () => {
  element('key').value = ''
  editingKey = false
  void apply({ action: 'remove-key' })
})
element('check-key').addEventListener('click', () => apply({ action: 'check-key' }))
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
submit('try-form', () =>
  apply({
    action: 'try-voice',
    voiceId: element('voice-id').value.trim(),
    text: element('try-text').value,
  }),
)
window.addEventListener('pagehide', () => {
  closed = true
  channel.close()
})
void refresh().catch(() => window.settingsLoadState.fail())
