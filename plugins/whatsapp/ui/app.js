let revision = 0
let closed = false
const {
  rpc,
  close: closeRpc,
  hasPending,
} = window.createPluginUiRpc(
  () => revision,
  () => closed,
)
let drawnCode = ''
let drawnGroups = ''
let groups = []
let groupsUnknown = false
let changes = Promise.resolve()
let waiting = 0
let changeFailed = false
let drawnState = ''
let confirming = null
const $ = (id) => document.querySelector('#' + id)
const status = $('status')
const UNAVAILABLE = 'Plugin unavailable. Try again.'
// Presses go one after another: each needs the revision that the read after the one before brings.
function propose(payload) {
  changeFailed = false
  waiting++
  const change = async () => {
    try {
      await rpc('proposeConfig', payload)
    } catch {
      changeFailed = true
    }
    await refresh()
    waiting--
  }
  changes = changes.then(change)
}
function show(id, visible) {
  $(id).hidden = !visible
}
function drawCode(qr) {
  if (qr.bits === drawnCode) return
  drawnCode = qr.bits
  const canvas = $('code'),
    scale = 6,
    quiet = 4,
    side = (qr.size + quiet * 2) * scale
  canvas.width = side
  canvas.height = side
  const context = canvas.getContext('2d')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, side, side)
  context.fillStyle = '#000000'
  for (let y = 0; y < qr.size; y++)
    for (let x = 0; x < qr.size; x++)
      if (qr.bits[y * qr.size + x] === '1')
        context.fillRect((x + quiet) * scale, (y + quiet) * scale, scale, scale)
}
function endConfirming() {
  clearTimeout(confirming)
  confirming = null
  show('unlink-question', false)
  show('unlink-confirmed', false)
}
function drawLink(state, snapshot) {
  const linked = state === 'linked' || state === 'connecting'
  if (state !== drawnState) changeFailed = false
  drawnState = state
  status.textContent =
    changeFailed || state === 'unavailable'
      ? UNAVAILABLE
      : state === 'linked'
        ? 'Linked.'
        : state === 'unlinked' || state === 'pairing'
          ? 'Not linked.'
          : 'Connecting…'
  $('account').textContent = state === 'linked' ? snapshot.status.account : ''
  show('account', state === 'linked' && snapshot.status.account !== '')
  const qr = state === 'pairing' ? snapshot.status.qr : null
  if (qr) drawCode(qr)
  else drawnCode = ''
  show('pairing', qr !== null)
  show('expired', state === 'unlinked' && snapshot.status.expired)
  show('remove-on-phone', snapshot.status.removeOnPhone === true)
  show('link-phone', state === 'unlinked' && !snapshot.status.expired)
  show('new-code', state === 'unlinked' && snapshot.status.expired)
  show('unlink', linked && confirming === null)
  if (!linked && confirming !== null) endConfirming()
}
function drawSwitch(id, value) {
  const input = $(id)
  input.disabled = false
  input.checked = value
}
function drawGroups() {
  const query = $('group-filter').value.trim().toLowerCase()
  const shown = groups
    .filter((group) => group.name.toLowerCase().includes(query))
    .sort(
      (a, b) =>
        Number(b.canWrite) - Number(a.canWrite) ||
        a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }) ||
        a.jid.localeCompare(b.jid),
    )
  const key = JSON.stringify([shown, groupsUnknown])
  if (key === drawnGroups) return
  drawnGroups = key
  const list = $('groups')
  list.replaceChildren()
  for (const group of shown) {
    const item = document.createElement('li')
    const name = document.createElement('span')
    name.className = 'group-name'
    name.textContent = group.name
    if (group.watching?.length) {
      const watchers = document.createElement('small')
      watchers.className = 'group-watchers'
      watchers.textContent = `Watching: ${group.watching.join(', ')}`
      name.append(watchers)
    }
    const label = document.createElement('label')
    label.className = 'switch'
    const input = document.createElement('input')
    input.type = 'checkbox'
    input.setAttribute('role', 'switch')
    input.checked = group.canWrite
    input.addEventListener('change', () => {
      // Redraw from what the plugin saved, whether or not the change went through.
      drawnGroups = ''
      propose({ action: 'set-group-write', group: group.jid, enabled: input.checked })
    })
    label.append(input, ' Can write')
    item.append(name, label)
    list.append(item)
  }
  if (groups.length === 0) {
    const empty = document.createElement('li')
    empty.className = 'empty'
    empty.textContent = groupsUnknown
      ? "WhatsApp isn't giving the groups right now. Reading still works."
      : 'No groups yet.'
    list.append(empty)
  }
}
function drawReading({ refreshing, groupsFailed }) {
  $('refresh-groups').disabled = refreshing
  $('refresh-groups').textContent = refreshing ? 'Refreshing…' : 'Refresh'
  const failed =
    !refreshing && groupsFailed && groups.length > 0
      ? "Couldn't refresh. This list may be old."
      : ''
  if ($('refresh-failed').textContent !== failed) $('refresh-failed').textContent = failed
}
const codeShown = () => $('code').offsetHeight > 0
function draw(snapshot) {
  if (
    !snapshot ||
    !Number.isSafeInteger(snapshot.configRevision) ||
    !snapshot.status ||
    typeof snapshot.status.state !== 'string' ||
    typeof snapshot.read !== 'boolean' ||
    typeof snapshot.prefix !== 'boolean' ||
    !Array.isArray(snapshot.groups)
  )
    throw new Error('invalid')
  revision = snapshot.configRevision
  // Another press is still to be sent: until then the page keeps showing what the person set.
  if (waiting > 1) return
  const hadCode = codeShown()
  drawLink(snapshot.status.state, snapshot)
  drawSwitch('read', snapshot.read)
  drawSwitch('prefix', snapshot.prefix)
  groups = snapshot.groups.slice(0, 1024)
  groupsUnknown = groups.length === 0 && snapshot.groupsFailed === true
  drawGroups()
  drawReading(snapshot)
  window.settingsLoadState.ready()
  if (!hadCode && codeShown()) $('code').scrollIntoView({ block: 'nearest' })
}
async function refresh() {
  try {
    const snapshot = await rpc('read', { surface: 'whatsapp' })
    if (!closed) draw(snapshot)
  } catch {
    window.settingsLoadState.fail()
  }
}
$('group-filter').addEventListener('input', drawGroups)
$('refresh-groups').addEventListener('click', () => {
  drawReading({ refreshing: true })
  propose({ action: 'refresh-groups' })
})
$('link-phone').addEventListener('click', () => propose({ action: 'link-phone' }))
$('new-code').addEventListener('click', () => propose({ action: 'link-phone' }))
$('unlink').addEventListener('click', (event) => {
  event.stopPropagation()
  show('unlink', false)
  show('unlink-question', true)
  show('unlink-confirmed', true)
  confirming = setTimeout(() => {
    endConfirming()
    void refresh()
  }, 10000)
})
$('unlink-confirmed').addEventListener('click', (event) => {
  event.stopPropagation()
  endConfirming()
  propose({ action: 'unlink-phone' })
})
document.addEventListener('click', () => {
  if (confirming !== null) {
    endConfirming()
    void refresh()
  }
})
$('read').addEventListener('change', (event) =>
  propose({ action: 'set-read', enabled: event.target.checked }),
)
$('prefix').addEventListener('change', (event) =>
  propose({ action: 'set-prefix', enabled: event.target.checked }),
)
const timer = setInterval(() => {
  if (!closed && !hasPending()) void refresh()
}, 1500)
window.addEventListener('pagehide', () => {
  closed = true
  clearInterval(timer)
  clearTimeout(confirming)
  closeRpc()
})
void refresh()
