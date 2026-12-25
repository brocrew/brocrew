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
const $ = (id) => document.querySelector('#' + id)
const status = $('status')
const UNAVAILABLE = 'Plugin unavailable. Try again.'
const PROBLEMS = {
  'not-set-up': 'Google sign-in is not set up in this build.',
  denied: 'Google was not connected.',
  failed: 'Google sign-in failed. Try again.',
  timeout: 'Google sign-in timed out. Try again.',
}
const NOTICES = {
  damaged: 'Linked accounts could not be read. Connect them again.',
  unconfirmed:
    'Disconnected here. Google did not confirm: remove BroCrew in your Google account’s third-party access.',
}
const COPIED = 'Copied.'
const NOT_COPIED = 'Couldn’t copy it.'
const CONNECT_OPENS = 'Your browser opens.'
// Google comes back to this computer, so the link works only here.
const LINK_OPENS = 'Open the link in a browser on this computer.'
let drawn = ''
let snapshot = null
let confirming = null

async function propose(payload) {
  if (payload.action === 'connect') $('opens').textContent = CONNECT_OPENS
  try {
    await rpc('proposeConfig', payload)
    await refresh()
  } catch {
    status.textContent = UNAVAILABLE
  }
}
function endConfirming() {
  confirming = null
}
function services(account) {
  const has = (cap) => account.caps.includes(cap)
  const gmail = has('gmail-read')
    ? has('gmail-drafts')
      ? 'Gmail'
      : 'Gmail (read only)'
    : has('gmail-drafts') && 'Gmail (drafts only)'
  const drive = has('drive-read')
    ? has('drive-save')
      ? 'Drive'
      : 'Drive (read only)'
    : has('drive-save') && 'Drive (saved files only)'
  const named = [gmail, drive].filter(Boolean)
  return named.length ? named.join(' · ') : 'Nothing allowed'
}
function button(label, onClick, className) {
  const one = document.createElement('button')
  one.type = 'button'
  one.textContent = label
  if (className) one.className = className
  one.addEventListener('click', (event) => {
    event.stopPropagation()
    onClick()
  })
  return one
}
function row(account) {
  const item = document.createElement('li')
  const who = document.createElement('div')
  who.className = 'who'
  const name = document.createElement('b')
  name.textContent = account.email
  const note = document.createElement('span')
  note.textContent = account.reconnect
    ? 'Google ended access. Connect it again.'
    : services(account)
  who.append(name, note)
  const actions = document.createElement('div')
  actions.className = 'actions'
  if (account.reconnect)
    actions.append(
      button('Connect again', () => propose({ action: 'connect', email: account.email })),
    )
  if (confirming !== account.email)
    actions.append(
      button(
        'Disconnect',
        () => {
          endConfirming()
          confirming = account.email
          drawn = ''
          draw(snapshot)
        },
        'quiet',
      ),
    )
  item.append(who, actions)
  if (confirming === account.email) {
    const ask = document.createElement('div')
    ask.className = 'ask'
    const question = document.createElement('p')
    question.textContent = `Disconnect ${account.email}? Agents lose this account.`
    const buttons = document.createElement('div')
    buttons.className = 'actions'
    buttons.append(
      button(
        'Disconnect',
        () => {
          endConfirming()
          void propose({ action: 'disconnect', email: account.email })
        },
        'danger',
      ),
      button(
        'Cancel',
        () => {
          endConfirming()
          drawn = ''
          draw(snapshot)
        },
        'quiet',
      ),
    )
    ask.append(question, buttons)
    item.append(ask)
  }
  return item
}
function validSnapshot(s) {
  return (
    s &&
    Number.isSafeInteger(s.configRevision) &&
    typeof s.configured === 'boolean' &&
    s.signIn &&
    typeof s.signIn.waiting === 'boolean' &&
    Array.isArray(s.accounts) &&
    s.accounts.every(
      (a) =>
        typeof a.email === 'string' && typeof a.reconnect === 'boolean' && Array.isArray(a.caps),
    )
  )
}
function draw(next) {
  if (!validSnapshot(next)) throw new Error('invalid')
  snapshot = next
  revision = next.configRevision
  const key = JSON.stringify([next.accounts, next.signIn, next.notice, confirming])
  if (key !== drawn) {
    drawn = key
    const working = next.accounts.filter((a) => !a.reconnect)
    const attention = next.accounts.filter((a) => a.reconnect)
    status.textContent =
      next.accounts.length === 0 ? 'No accounts linked.' : `${working.length} linked`
    $('help').textContent =
      working.length === 0
        ? 'Link a Google account. Agents can then read its Gmail and Drive, make drafts and save files.'
        : 'Agents can use all of them. Gmail: read, search and drafts; no tool for sending. Drive: search, read, save.'
    $('list').replaceChildren(...working.map(row))
    $('attention').replaceChildren(...attention.map(row))
    $('attention-section').hidden = attention.length === 0
    $('connect').textContent =
      next.accounts.length === 0 ? 'Connect account' : 'Add another account'
    $('waiting').hidden = !next.signIn.waiting
    if (!next.signIn.waiting) {
      $('copied').textContent = ''
      $('opens').textContent = CONNECT_OPENS
    }
    const problem = next.signIn.error ? PROBLEMS[next.signIn.error] : NOTICES[next.notice]
    $('problem').hidden = !problem
    $('problem').textContent = problem ?? ''
  }
  window.settingsLoadState.ready()
}
async function refresh() {
  try {
    const next = await rpc('read', { surface: 'google' })
    if (!closed) draw(next)
  } catch {
    window.settingsLoadState.fail()
  }
}
async function copyLink() {
  const copied = $('copied')
  copied.textContent = ''
  let next
  try {
    await rpc('proposeConfig', { action: 'copy-link' })
    // Only what this very request read: never a link kept from an earlier read.
    next = await rpc('read', { surface: 'google' })
    if (!validSnapshot(next)) throw new Error('invalid')
  } catch {
    copied.textContent = NOT_COPIED
    return
  }
  if (closed) return
  draw(next)
  const link = next.signIn.link
  if (typeof link !== 'string') return
  const done = window.copyText(link)
  copied.textContent = done ? COPIED : NOT_COPIED
  if (done) $('opens').textContent = LINK_OPENS
}
$('copy-link').addEventListener('click', () => void copyLink())
$('connect').addEventListener('click', () => propose({ action: 'connect' }))
document.addEventListener('click', () => {
  if (confirming !== null) {
    endConfirming()
    void refresh()
  }
})
const timer = setInterval(() => {
  if (!closed && !hasPending()) void refresh()
}, 1500)
window.addEventListener('pagehide', () => {
  closed = true
  clearInterval(timer)
  closeRpc()
})
void refresh()
