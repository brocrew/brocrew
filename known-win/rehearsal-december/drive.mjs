// Scratch, never merged. Public 0.2.83 is installed on a hosted Windows machine, made-up things are made in it,
// a build of main is installed over it, and the same things are looked for. Stand-in models and made-up keys only.
// usage: node drive.mjs <case> <0.2.83 installer> <candidate installer> <candidate version> <candidate commit> [<0.2.82 installer>]
// `forward` starts from the version in BEFORE, 0.2.83 without it.
// Cases: person, machine (all users), queue, window (the X), codex, back (going back to 0.2.83 and 0.2.82).
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { attach, codexConfigFor, press, screenshot, sleep, theAppsEnvironment, until } from '../lib/update-rehearsal-app.mjs'
import { askTheAppToClose } from '../lib/windows-close.mjs'
import { pictureOfTheScreen } from '../lib/windows-screen.mjs'
import { installFolderOf } from '../lib/windows-update-test.mjs'

assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted')
assert.equal(process.platform, 'win32')
const [which, beta, next, version, commit, older] = process.argv.slice(2)
const from = process.env.BEFORE ?? '0.2.83'
const all = which === 'machine'
const provider = /codex$/.test(which) ? 'codex' : 'claude'
const out = resolve('rehearsal-evidence')
const cwd = 'C:\\rehearsal\\fictional'
const DATA = join(process.env.APPDATA, '@brobot2', 'desktop')
const DATABASE = join(DATA, 'brobot2.sqlite')
const DRAFT = 'never sent, keep these words 2752'
const KEPT = 'C:\\rehearsal\\kept\\walk-kept.txt'
mkdirSync('C:\\rehearsal\\kept', { recursive: true })
writeFileSync(KEPT, 'A made-up file kept on a piece of work. Line 7193.\n')
mkdirSync(out, { recursive: true })
mkdirSync(cwd, { recursive: true })
const result = { case: which, candidate: { version, commit }, versions: {}, checks: [], phases: {} }
const keep = () => writeFileSync(join(out, 'walk.json'), JSON.stringify(result, null, 2))
const note = (key, data) => { result.phases[key] = data; keep(); console.log(key, JSON.stringify(data)) }
/** One line of the result table: kept, and the run ends red if any is false. */
const check = (name, ok, seen = null) => { result.checks.push({ name, ok: Boolean(ok), seen }); keep(); console.log(ok ? 'OK  ' : 'NOT ', name, seen === null ? '' : JSON.stringify(seen).slice(0, 600)) }

// ---- Windows
const quoted = (s) => "'" + s.replaceAll("'", "''") + "'"
const ps = (script) => execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')], { encoding: 'utf8', timeout: 30000 }).trim()
const psJson = (s) => JSON.parse(ps(s) || '[]')
const installed = () => psJson(`$base = '${all ? 'HKLM:' : 'HKCU:'}'; $items = Get-ItemProperty "$base\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*", "$base\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*" -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -match '^BroCrew' }; ConvertTo-Json -InputObject @($items | Select-Object DisplayName,DisplayVersion,InstallLocation,UninstallString) -Compress; exit 0`)
const launched = () => psJson('ConvertTo-Json -InputObject @(Get-Process -Name BroCrew -ErrorAction SilentlyContinue | Where-Object MainWindowHandle -ne 0 | Select-Object Id,Path,MainWindowTitle) -Compress')
const winShot = (name) => { try { pictureOfTheScreen(join(out, name + '.png')) } catch {} }
const doc = (tag) => {
  try {
    const match = /^(\d+) (\d+)$/.exec(readFileSync(join(cwd, tag + '.pid'), 'ascii').trim())
    if (!match) return null
    const [, id, ticks] = match
    const row = psJson(`$p = Get-Process -Id ${id} -ErrorAction SilentlyContinue; if ($p -and $p.StartTime.Ticks -eq ${ticks} -and $p.ProcessName -eq 'wordpad') { ConvertTo-Json -InputObject @($p | Select-Object Id,MainWindowTitle,MainWindowHandle) -Compress }; exit 0`)
    return row[0] ?? null
  } catch { return null }
}
/** Type words into the document and read them back from its window; nothing saves them. */
const dirty = (tag) => {
  const found = doc(tag)
  assert.ok(found?.Id)
  const text = ' fictional unsaved words ' + tag
  const typed = execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-File', resolve('known-win/rehearsal-december/type.ps1'), '-id', String(found.Id), '-words', text], { encoding: 'utf8', timeout: 30000 })
  assert.ok(typed.includes(text.trim()), 'Could not verify unsaved words in ' + tag)
  return true
}
writeFileSync(join(cwd, 'open.ps1'), [
  'param([string]$Fixture,[switch]$WaitForEditor)',
  '$ErrorActionPreference = "Stop"',
  "$d = New-Item -ItemType File -Path \"$Fixture.rtf\" -Value '{\\rtf1 Fictional update rehearsal.}'",
  '$p = Start-Process -PassThru -FilePath "$env:ProgramFiles\\Windows NT\\Accessories\\wordpad.exe" -ArgumentList $d.FullName',
  '"$($p.Id) $($p.StartTime.Ticks)" | Out-File -Encoding ascii "$Fixture.pid.tmp"',
  'Move-Item "$Fixture.pid.tmp" "$Fixture.pid"',
  'if ($WaitForEditor) { $p.WaitForExit() }',
].join('\r\n'))

// ---- the app
let app, cdp, executable, connection
async function launch(label) {
  const began = Date.now()
  app = spawn(executable, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9400', '--inspect=127.0.0.1:9421'], { stdio: 'ignore', env: { ...theAppsEnvironment(), BROCREW_SKIP_UPDATE_CHECK: '1' } })
  cdp = await attach(9400, { wait: 90000 })
  const info = await cdp.evaluate('return await window.api.getAppInfo()')
  result.versions[label] = { version: info.version, commit: info.build?.commit ?? null, seconds: (Date.now() - began) / 1000 }
  keep()
  console.log('START', label, JSON.stringify(result.versions[label]))
  return info
}
const api = (method, args) => cdp.evaluate(`return await window.api.runtime[${JSON.stringify(method)}](${JSON.stringify(args)})`)
/** What the menu's Quit does, asked for in the app's own main process. */
async function nativeQuit() {
  const targets = await (await fetch('http://127.0.0.1:9421/json/list')).json()
  assert.equal(targets.length, 1, 'Expected only the hosted fixture main process on this port')
  const socket = new WebSocket(targets[0].webSocketDebuggerUrl)
  await new Promise((done, failed) => { socket.addEventListener('open', done, { once: true }); socket.addEventListener('error', failed, { once: true }) })
  try {
    const response = new Promise((done, failed) => {
      socket.addEventListener('message', (event) => {
        const reply = JSON.parse(event.data)
        if (reply.id !== 1) return
        if (reply.error || reply.result?.exceptionDetails) failed(Error(JSON.stringify(reply)))
        else done()
      })
    })
    socket.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { expression: `const electronForRehearsal = process.getBuiltinModule('module').createRequire(process.execPath)('electron'); setTimeout(() => electronForRehearsal.app.quit(), 150);` } }))
    await Promise.race([response, sleep(5000).then(() => { throw Error('The main process did not accept the Quit action') })])
  } finally { socket.close() }
}
/** End the app: `Quit`, or `X`, the close button of its last window. Answers how long it took. */
async function quit(how = 'Quit') {
  if (!app || app.exitCode !== null) return
  const began = Date.now()
  const ended = new Promise((r) => app.once('exit', r))
  if (how === 'X') { cdp?.close(); assert.ok(askTheAppToClose(app.pid).length, 'No test app window to close') }
  else { await nativeQuit(); cdp?.close() }
  await Promise.race([ended, sleep(40000).then(() => { if (app.exitCode === null) throw Error('App did not quit') })])
  return (Date.now() - began) / 1000
}

// ---- conversations
async function session(of = provider, on = connection) {
  const r = await api('createSession', { provider: of, connectionId: on, cwd, approvalMode: 'auto', model: of === 'codex' ? 'gpt-6.3-astra' : 'haiku' })
  assert.ok(r?.sessionId, JSON.stringify(r))
  return r.sessionId
}
const script = (name, ...steps) => `Walk ${name} DO64(${Buffer.from(steps.join(' ;; ')).toString('base64')})`
const send = (id, text) => api('send', { sessionId: id, text })
const history = (id) => api('latestHistory', { sessionId: id })
const answersIn = async (id) => (await history(id)).entries.filter((e) => e.event?.type === 'assistant_message').length
const modelLog = () => { try { return readFileSync(join(out, 'model.log'), 'utf8') } catch { return '' } }
/** How often the stand-in model answered the message carrying this mark. */
const count = (marker) => modelLog().split('\n').filter((line) => {
  const p = line.split('WALK_RECEIPT ')[1]
  if (!p) return false
  try { const row = JSON.parse(p); return row.marker === marker && row.stage === 'answer' } catch { return false }
}).length
async function queue(id, marker) {
  const outcome = await api('queueMessage', { sessionId: id, text: script(marker, 'say The message arrived.') })
  assert.equal(outcome?.outcome, 'queued', JSON.stringify(outcome))
}
/** A conversation at work, with a message waiting behind it. */
async function atWorkWithAMessageWaiting(marker, of, on) {
  const id = await session(of, on)
  await send(id, script(marker + '-hold', 'wait 170', 'say The held turn finished.'))
  assert.ok(await until(() => modelLog().includes(marker + '-hold'), 90000), 'The held turn never reached the model')
  await queue(id, marker)
  return id
}
/** A new message in this conversation reaches the model and its answer is written down. */
async function answers(name, id, marker) {
  let sent = null
  const before = await answersIn(id)
  for (let attempt = 0; attempt < 3; attempt++) {
    sent = await send(id, script(marker, 'say Still here.')).then(() => 'sent', (e) => String(e).slice(0, 300))
    if (sent === 'sent') break
    await sleep(8000)
  }
  await until(() => count(marker) > 0, 60000)
  const after = await until(async () => { const n = await answersIn(id); return n > before ? n : null }, 20000)
  check(`${name} answers a new message`, count(marker) > 0 && after !== null, { sent, reachedTheModel: count(marker), answersBefore: before, answersAfter: after })
}
const listed = async (id) => JSON.stringify(await api('listConversations')).includes(id)
const waitingQuestion = async () => { const json = JSON.stringify(await api('personsQueue')); return json.includes('Which fictional garden is ours?') && json.includes('North') }
/** The saved connections, and whether each one's key can be read. Never the key. */
async function connections() {
  const rows = []
  for (const one of await api('providerConnections')) {
    const key = await api('apiKeyStatus', { provider: one.provider, connectionId: one.id }).catch(() => null)
    if (key?.set) rows.push({ id: one.id, provider: one.provider, name: one.name ?? null, set: key.set, inUse: key.inUse ?? null, readable: key.readState !== 'unreadable' })
  }
  return rows
}
const kept = (before, now) => before.length > 0 && before.every((b) => now.some((n) => n.id === b.id && n.set && n.readable && n.name === b.name))
const rowsOf_ = (ids) => {
  const db = new DatabaseSync(DATABASE, { readOnly: true })
  try { return ids.map((id) => db.prepare('SELECT id,status,closed_by_the_quit_at FROM provider_session WHERE id = ?').get(id)) } finally { db.close() }
}
function tables(label) {
  const db = new DatabaseSync(DATABASE, { readOnly: true })
  try {
    const counts = {}
    for (const { name } of db.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name").all()) counts[name] = db.prepare(`select count(*) as n from "${name}"`).get().n
    const quickCheck = Object.values(db.prepare('pragma quick_check').get())[0]
    note('tables ' + label, { quickCheck, counts })
    return { quickCheck, counts }
  } finally { db.close() }
}
const fewer = (a, b) => Object.fromEntries(Object.entries(a.counts).filter(([t, n]) => (b.counts[t] ?? -1) < n).map(([t, n]) => [t, [n, b.counts[t] ?? 'gone']]))
async function openConversation(id) {
  // A group in the list may be folded: its rows are not drawn until it is opened.
  await until(() => cdp.evaluate(`if (document.querySelector('[data-cy="open-session-${id}"]')) return true; for (const one of document.querySelectorAll('[data-cy^="rail-toggle-"][aria-expanded="false"]')) one.click(); return false`), 20000)
  await press(cdp, `[data-cy="open-session-${id}"]`, { wait: 15000 })
  await sleep(2500)
}
const visibleBox = `[...document.querySelectorAll('[data-cy="prompt-input"]')].find((e) => e.getBoundingClientRect().width > 0)`
const boxText = () => cdp.evaluate(`const box = ${visibleBox}; return box ? (box.value ?? box.innerText) : null`)
const drafts = () => cdp.evaluate('return (await window.api.savedDrafts())?.drafts?.map((d) => d.text) ?? []')

// ---- installers
function installPublic(file, wanted) {
  const run = spawnSync(resolve(file), ['/S', all ? '/allusers' : '/currentuser'], { timeout: 180000, windowsHide: true })
  assert.equal(run.status, 0)
  const row = installed().find((r) => r.DisplayVersion === wanted)
  assert.ok(row, `Public ${wanted} did not register in the selected scope: ${JSON.stringify(installed())}`)
  executable = join(installFolderOf(row), 'BroCrew.exe')
  assert.ok(existsSync(executable))
  note('installed ' + wanted, installed())
}
/** As the in-app update runs it, without the start afterwards, so that the first start is ours. */
function installCandidateQuietly() {
  assert.equal(spawnSync(resolve(next), ['--updated', '/S'], { timeout: 180000, windowsHide: true }).status, 0)
  assert.equal(launched().length, 0, 'The controlled first candidate launch must be the first one')
  note('installed candidate', installed())
}
const installerPage = (pid, action = '') => psJson(`
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;
using System.Text;
public static class SetupButtons {
  [DllImport("user32.dll")] public static extern IntPtr GetDlgItem(IntPtr dialog, int id);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)] public static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string kind, string title);
  [DllImport("user32.dll")] public static extern bool IsWindowEnabled(IntPtr hwnd);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hwnd);
  [DllImport("user32.dll",CharSet=CharSet.Unicode)]
  public static extern IntPtr SendMessageTimeout(IntPtr hwnd, uint msg, IntPtr capacity, StringBuilder text, uint flags, uint milliseconds, out IntPtr result);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hwnd, uint msg, IntPtr wParam, IntPtr lParam);
  public static string Label(IntPtr hwnd) {
    var text = new StringBuilder(256);
    IntPtr count;
    SendMessageTimeout(hwnd, 0x000D, (IntPtr)text.Capacity, text, 2, 1000, out count);
    return text.ToString().Replace("&", "").Trim();
  }
  // The finish page's box "Run BroCrew": BM_GETCHECK on the installer's own control.
  public static bool Ticked(IntPtr hwnd) {
    IntPtr state;
    SendMessageTimeout(hwnd, 0x00F0, IntPtr.Zero, new StringBuilder(1), 2, 1000, out state);
    return state == (IntPtr)1;
  }
}
'@
$pages = @()
foreach ($p in @(Get-Process -ErrorAction SilentlyContinue | Where-Object MainWindowTitle -Match '^BroCrew Setup\\s*$')) {
  if ($p.Id -ne ${pid} -and $p.ProcessName -notmatch '^BroCrew-Setup-${version.replaceAll('.', '\\.')}') { continue }
  $dialog = $p.MainWindowHandle
  $button = [SetupButtons]::GetDlgItem($dialog,1)
  $name = [SetupButtons]::Label($button)
  $enabled = $button -ne [IntPtr]::Zero -and [SetupButtons]::IsWindowVisible($button) -and [SetupButtons]::IsWindowEnabled($button)
  $box = [SetupButtons]::GetDlgItem([SetupButtons]::FindWindowEx($dialog,[IntPtr]::Zero,'#32770',[NullString]::Value),1203)
  $run = if ($box -ne [IntPtr]::Zero -and [SetupButtons]::IsWindowVisible($box)) { [SetupButtons]::Label($box) + ': ' + [SetupButtons]::Ticked($box) } else { $null }
  $pressed = $null
  if ($enabled -and $name -eq ${quoted(action)} -and [SetupButtons]::PostMessage($dialog,0x0111,[IntPtr]1,$button)) { $pressed = $name }
  $buttons = if ($enabled) { @($name) } else { @() }
  $pages += @{ pid = $p.Id; title = $p.MainWindowTitle; buttons = @($buttons); clicked = $pressed; run = $run }
}
ConvertTo-Json -InputObject @($pages) -Compress -Depth 4
exit 0
`)
/** The update as the app starts it: quiet for one person, with the installer's own pages for all users. */
async function updateAndComeBack() {
  const installer = spawn(resolve(next), all ? ['--updated', '--force-run', '/allusers'] : ['--updated', '/S', '--force-run'], { stdio: 'ignore' })
  if (all) {
    const clicked = [], pages = []
    let lastPage = ''
    const finishedPage = await until(() => {
      const current = installerPage(installer.pid)
      const serial = JSON.stringify(current)
      if (serial !== lastPage) { lastPage = serial; pages.push(...current); note('installerPages', pages) }
      if (current.some((page) => page.buttons.includes('Finish'))) return true
      const button = ['Install', 'Next >', 'Next'].find((name) => current.some((page) => page.buttons.includes(name)) && !clicked.some((one) => one.name === name && one.page === serial))
      if (button) {
        assert.ok(installerPage(installer.pid, button).some((page) => page.clicked === button), 'Installer button did not accept the press')
        clicked.push({ name: button, page: serial })
      }
      return false
    }, 120000, 1500)
    winShot('before-finish')
    assert.ok(finishedPage, 'The installer never presented an enabled Finish')
    const openBefore = launched(), run = installerPage(installer.pid)[0]?.run ?? null
    check('all users: BroCrew waits for Finish', openBefore.length === 0, { openBefore, run, pressedOnTheWay: clicked.map((one) => one.name) })
    assert.ok(installerPage(installer.pid, 'Finish').some((page) => page.clicked === 'Finish'), 'Finish was not pressed')
  }
  const began = Date.now()
  const back = await until(() => launched()[0], 90000)
  const seconds = (Date.now() - began) / 1000
  await until(() => installer.exitCode !== null, 20000)
  winShot('after-installer')
  const rows = installed()
  check(all ? 'all users: BroCrew opens after Finish' : 'one person: BroCrew reopens by itself', back && back.Path === executable, { back, seconds, installerExit: installer.exitCode })
  check('the update is registered once, in the same scope', rows.length === 1 && rows[0].DisplayVersion === version, rows)
  if (!back) return
  await sleep(18000)
  assert.ok(askTheAppToClose(back.Id).length, 'No new app window to close')
  await until(() => launched().every((p) => p.Id !== back.Id), 45000)
  await until(() => psJson('ConvertTo-Json -InputObject @(Get-Process -Name BroCrew -ErrorAction SilentlyContinue | Select-Object Id) -Compress').length === 0, 20000)
}
async function launchTheCandidate(label = 'candidate') {
  const info = await launch(label)
  check('the published version runs', info.version.startsWith(version), result.versions[label])
}

// ---- pieces the cases share
async function addTheKey() {
  const made = await api('addProviderConnection', { provider, name: 'Rehearsal key', key: provider === 'codex' ? 'sk-fictional-walk-not-a-key' : 'sk-ant-fictional-walk-not-a-key' })
  connection = made?.connection?.id
  assert.ok(connection, 'Could not save fictional key')
  return connections()
}
/** One document opened by a command that finishes, one a command waits for, both with unsaved words. */
async function openDocuments(suffix, marker) {
  const id = await session()
  const [done, waits] = ['complete' + suffix, 'waiting' + suffix]
  await send(id, script(marker, `run powershell -NoProfile -File open.ps1 ${done}`, `run powershell -NoProfile -File open.ps1 ${waits} -WaitForEditor`, 'say The editor closed.'))
  assert.ok(await until(() => doc(done)?.MainWindowTitle?.includes(done), 90000), 'No finished WordPad document')
  assert.ok(await until(() => doc(waits)?.MainWindowTitle?.includes(waits), 90000), 'No waited-on WordPad document')
  const before = { finished: doc(done), waiting: doc(waits), unsaved: { finished: dirty(done), waiting: dirty(waits) } }
  note('documents' + suffix, before)
  winShot('documents-before-quit' + suffix)
  return { id, done, waits, before }
}
function documentsAfter(label, { done, waits, before }) {
  const now = { finished: doc(done), waiting: doc(waits) }
  check(`${label}: the finished command's document stays open`, now.finished?.Id === before.finished.Id, now.finished)
  check(`${label}: the document a command waits for is closed`, now.waiting === null, now.waiting)
}
async function giveWorkAndAsk(on = connection) {
  const id = await session('claude', on)
  const work = { to: 'new', profile: 'brobot', connectionId: on, model: 'haiku', conversation_title: 'Rehearsal helper', title: 'Review the fictional garden', brief: 'Count its beds.', definition_of_done: 'Say how many beds there are.', resources: [KEPT] }
  const question = { who_answers: 'a-person', question: 'Which fictional garden is ours?', options: ['North', 'South'] }
  await send(id, script('keep-work', `call give_work ${JSON.stringify(work)}`, `call ask_question ${JSON.stringify(question)}`, 'say Work and question kept.'))
  await until(() => count('keep-work') > 0, 60000)
  assert.ok(await until(waitingQuestion, 20000), 'The question never reached the person')
  return { id, helper: work.conversation_title }
}

/** The providers an agent may give work to, as the last Claude turn was told. A released build leaves OpenCode out. */
const providersForAgents = () => modelLog().split('\n').filter((line) => line.includes('AGENT_PROVIDERS ')).at(-1)?.split('AGENT_PROVIDERS ')[1] ?? null
/** The same question to the earlier build of main without the release setting, once everything else is done. */
async function compareTheReleaseSetting(id, released) {
  try {
    assert.equal(spawnSync(resolve('control.exe'), ['--updated', '/S'], { timeout: 180000, windowsHide: true }).status, 0)
    await launch('control, built without the release setting')
    await answers('the control build', id, 'control')
    note('releaseSetting', { released, control: providersForAgents() })
    await quit()
  } catch (error) { note('releaseSetting', { released, controlFailed: String(error).slice(0, 400) }) }
}

// ---- the cases
async function installScope() {
  installPublic(beta, '0.2.83')
  await launch('public')
  const keys = await addTheKey()
  const documents = await openDocuments('', 'document-walk')
  await quit()
  documentsAfter('Quit of 0.2.83', documents)
  await updateAndComeBack()
  await launchTheCandidate()
  documentsAfter('after the update', documents)
  const now = await connections()
  check('the saved connection and its key are there', kept(keys, now), { before: keys, now })
  check('the conversation is listed', await listed(documents.id))
  await answers(`the ${provider} conversation`, documents.id, 'after-update')
  const released = providersForAgents()
  if (process.env.RELEASE === '1' && provider === 'claude') check('built with the release setting: agents are offered Claude and Codex, not OpenCode', released?.includes('codex') && !released.includes('opencode'), released)
  await screenshot(cdp, join(out, 'after-update.png')).catch(() => {})
  // The same two documents once more, now at the candidate's own Quit.
  const again = await openDocuments('-new', 'document-walk-new')
  await quit()
  documentsAfter('Quit of the candidate', again)
  if (existsSync('control.exe')) await compareTheReleaseSetting(documents.id, released)
}

async function queuedMessages() {
  installPublic(beta, '0.2.83')
  await launch('public')
  const keys = await addTheKey()
  const old = await atWorkWithAMessageWaiting('queue-old')
  const keeper = await giveWorkAndAsk()
  const documents = await openDocuments('', 'document-walk')
  await queue(documents.id, 'queue-new')
  await quit()
  documentsAfter('Quit of 0.2.83', documents)
  note('rowsAfterThePublicQuit', rowsOf_([old, documents.id, keeper.id]))
  // The earlier message: the fixture's real quit and its interrupted turn are dated one day back, together.
  const db = new DatabaseSync(DATABASE)
  try {
    const stamp = db.prepare('SELECT closed_by_the_quit_at AS at FROM provider_session WHERE id = ?').get(old)?.at
    assert.ok(stamp, 'Explicit quit should record when the conversation was open')
    const earlier = stamp - 86400000
    assert.equal(db.prepare('UPDATE provider_session SET closed_by_the_quit_at = ? WHERE id = ? AND closed_by_the_quit_at = ?').run(earlier, old, stamp).changes, 1)
    const saved = db.prepare('SELECT record FROM cut_turn WHERE id = ?').get(old)
    assert.ok(saved, 'The older fixture should have a real interrupted turn')
    const cut = JSON.parse(saved.record)
    assert.equal(cut.kind, 'quit')
    assert.equal(db.prepare('UPDATE cut_turn SET record = ?, at = ? WHERE id = ?').run(JSON.stringify({ ...cut, at: earlier, cutAt: earlier }), earlier, old).changes, 1)
  } finally { db.close() }
  installCandidateQuietly()
  await launchTheCandidate()
  await until(() => count('queue-new') > 0, 75000)
  await sleep(8000)
  check('Quit of 0.2.83: the recent waiting message went once', count('queue-new') === 1, count('queue-new'))
  check('the earlier waiting message did not go', count('queue-old') === 0, count('queue-old'))
  documentsAfter('after the update', documents)
  check('the open question still waits for the person', await waitingQuestion())
  check('the given work’s helper is listed', await listed(keeper.helper))
  check('the saved connection and its key are there', kept(keys, await connections()), await connections())
  await openConversation(old)
  const seen = await cdp.evaluate(`return document.querySelector('[data-cy="transcript"]')?.innerText ?? ''`)
  check('the earlier message is shown as not sent', seen.includes('queue-old') && /not sent/i.test(seen), seen.slice(-500))
  await screenshot(cdp, join(out, 'older-message.png')).catch(() => {})
  // The same Quit, now the candidate's own.
  const fresh = await atWorkWithAMessageWaiting('queue-quit-new')
  await quit()
  note('rowsAfterTheCandidateQuit', rowsOf_([fresh]))
  await launchTheCandidate('candidate-again')
  await until(() => count('queue-quit-new') > 0, 90000)
  await sleep(8000)
  check('Quit of the candidate: the waiting message went once', count('queue-quit-new') === 1, count('queue-quit-new'))
  await quit()
}

async function lastWindow() {
  installPublic(beta, '0.2.83')
  await launch('public')
  await addTheKey()
  const before = await atWorkWithAMessageWaiting('queue-x-old')
  note('publicEndedByX', { seconds: await quit('X'), rows: rowsOf_([before]) })
  installCandidateQuietly()
  await launchTheCandidate()
  await until(() => count('queue-x-old') > 0, 60000)
  // 0.2.83's own fault, card 2011: written down, not judged.
  note('messageWaitingAtTheXOf0283', { wentTimes: count('queue-x-old'), textKept: JSON.stringify(await history(before)).includes('queue-x-old') })
  await openConversation(before)
  note('messageWaitingAtTheXOf0283Shown', (await cdp.evaluate(`return document.querySelector('[data-cy="transcript"]')?.innerText ?? ''`)).slice(-500))
  await screenshot(cdp, join(out, 'message-from-the-old-x.png')).catch(() => {})
  const fresh = await atWorkWithAMessageWaiting('queue-x-new')
  const seconds = await quit('X')
  const rows = rowsOf_([fresh])
  check('the X of the last window ends BroCrew, and the conversation is written down as open', app.exitCode !== null && Boolean(rows[0]?.closed_by_the_quit_at), { seconds, exit: app.exitCode, rows })
  await launchTheCandidate('candidate-again')
  await until(() => count('queue-x-new') > 0, 90000)
  await sleep(8000)
  check('X of the candidate: the waiting message went once', count('queue-x-new') === 1, count('queue-x-new'))
  await openConversation(fresh)
  await screenshot(cdp, join(out, 'message-after-the-new-x.png')).catch(() => {})
  await quit()
}

async function goingBack() {
  installPublic(beta, '0.2.83')
  await launch('0.2.83')
  await addTheKey()
  for (const [of, key] of [['claude', 'sk-ant-fictional-default-not-a-key'], ['codex', 'sk-fictional-default-not-a-key']]) {
    const saved = await api('setApiKey', { provider: of, key })
    assert.ok(saved?.set && !saved.refused, `The fictional ${of} key was not saved`)
  }
  const made = { 'Claude, added key': await session(), 'Claude, first key': await session('claude', 'claude:api-key'), Codex: await session('codex', 'codex:api-key') }
  const short = (name) => name.toLowerCase().replace(/\W+/g, '-')
  for (const [name, id] of Object.entries(made)) await answers(name + ' in 0.2.83', id, `${short(name)}-made`)
  const keeper = await giveWorkAndAsk()
  const reminder = { kind: 'reminder', to: 'a-person', title: 'Fictional reminder 6604', text: 'Water the fictional plant.', at: new Date(Date.now() + 3 * 86400000).toISOString() }
  await send(made['Claude, added key'], script('keep-schedule', `call schedule_work ${JSON.stringify(reminder)}`, 'say Reminder set.'))
  await until(() => count('keep-schedule') > 0, 60000)
  const scheduled = async () => JSON.stringify(await api('readScheduledWork')).includes(reminder.title)
  assert.ok(await until(scheduled, 15000), 'The reminder was not made')
  const draftIn = made['Claude, first key']
  await openConversation(draftIn)
  await cdp.evaluate(`${visibleBox}.focus()`)
  await cdp.send('Input.insertText', { text: DRAFT })
  assert.ok(await until(async () => (await drafts()).includes(DRAFT), 15000), 'The draft was not saved')
  const everything = [...Object.values(made), keeper.id]
  const answered = async () => Object.fromEntries(await Promise.all(everything.map(async (id) => [id, await answersIn(id)])))
  const keys = await connections()
  let had = await answered()
  await quit()
  let before = tables('0.2.83')
  const stages = [
    ['main over 0.2.83', () => installCandidateQuietly()],
    ['0.2.83 over main', () => installPublic(beta, '0.2.83')],
    ['main again', () => installCandidateQuietly()],
    ['0.2.82 over main', () => installPublic(older, '0.2.82')],
    ['main over 0.2.82', () => installCandidateQuietly()],
  ]
  for (const [stage, install] of stages) {
    install()
    if (stage.startsWith('main')) await launchTheCandidate(stage)
    else check(`${stage}: it starts`, (await launch(stage)).version.startsWith(stage.slice(0, 6)), result.versions[stage])
    await sleep(6000)
    const seen = await answered(), listing = JSON.stringify(await api('listConversations'))
    check(`${stage}: conversations are listed`, everything.every((id) => listing.includes(id)) && listing.includes(keeper.helper))
    check(`${stage}: their answers are there`, everything.every((id) => seen[id] >= had[id]), { had, seen })
    check(`${stage}: the open question still waits`, await waitingQuestion())
    check(`${stage}: the reminder is there`, await scheduled())
    const now = await connections()
    check(`${stage}: saved connections and keys are there`, kept(keys, now), { before: keys, now })
    await openConversation(draftIn).catch((e) => note(`${stage}: the conversation did not open`, String(e)))
    check(`${stage}: the draft is there, word for word`, (await drafts()).includes(DRAFT) && (await boxText())?.trim() === DRAFT, { saved: await drafts(), box: await boxText() })
    await screenshot(cdp, join(out, `${stage.replace(/\W+/g, '-')}.png`)).catch(() => {})
    for (const [name, id] of Object.entries(made)) await answers(`${stage}: ${name}`, id, `${short(name)}-${stage.replace(/\W+/g, '-')}`)
    had = await answered()
    await quit()
    const after = tables(stage)
    check(`${stage}: the database is whole and no table has fewer rows`, after.quickCheck === 'ok' && Object.keys(fewer(before, after)).length === 0, { quickCheck: after.quickCheck, fewer: fewer(before, after) })
    before = after
  }
}
async function forward() {
  installPublic(beta, from)
  await launch(from)
  await addTheKey()
  for (const [of, key] of [['claude', 'sk-ant-fictional-default-not-a-key'], ['codex', 'sk-fictional-default-not-a-key']]) {
    const saved = await api('setApiKey', { provider: of, key })
    assert.ok(saved?.set && !saved.refused, `The fictional ${of} key was not saved`)
  }
  const made = { 'Claude, added key': await session(), 'Claude, first key': await session('claude', 'claude:api-key'), Codex: await session('codex', 'codex:api-key') }
  const short = (name) => name.toLowerCase().replace(/\W+/g, '-')
  for (const [name, id] of Object.entries(made)) await answers(`${name} in ${from}`, id, `${short(name)}-made`)
  const keeper = await giveWorkAndAsk()
  const reminder = { kind: 'reminder', to: 'a-person', title: 'Fictional reminder 6604', text: 'Water the fictional plant.', at: new Date(Date.now() + 3 * 86400000).toISOString() }
  await send(made['Claude, added key'], script('keep-schedule', `call schedule_work ${JSON.stringify(reminder)}`, 'say Reminder set.'))
  await until(() => count('keep-schedule') > 0, 60000)
  const scheduled = async () => JSON.stringify(await api('readScheduledWork')).includes(reminder.title)
  assert.ok(await until(scheduled, 15000), 'The reminder was not made')
  const draftIn = made['Claude, first key']
  await openConversation(draftIn)
  await cdp.evaluate(`${visibleBox}.focus()`)
  await cdp.send('Input.insertText', { text: DRAFT })
  assert.ok(await until(async () => (await drafts()).includes(DRAFT), 15000), 'The draft was not saved')
  const everything = [...Object.values(made), keeper.id]
  const answered = async () => Object.fromEntries(await Promise.all(everything.map(async (id) => [id, await answersIn(id)])))
  const keys = await connections()
  const keptNow = () => { const root = join(DATA, 'resources'); return existsSync(root) ? readdirSync(root, { recursive: true }).map((x) => join(root, x)).filter((x) => statSync(x).isFile() && readFileSync(x, 'utf8').includes('Line 7193')) : [] }
  const keptBefore = keptNow()
  assert.equal(keptBefore.length, 1, 'The file was not kept once on the piece of work')
  let had = await answered()
  await quit()
  let before = tables(from)
  const stages = [
    [`${version} over ${from}`, () => installCandidateQuietly()],
  ]
  for (const [stage, install] of stages) {
    install()
    if (stage.startsWith(version)) await launchTheCandidate(stage)
    else check(`${stage}: it starts`, (await launch(stage)).version.startsWith(stage.slice(0, 6)), result.versions[stage])
    await sleep(6000)
    const seen = await answered(), listing = JSON.stringify(await api('listConversations'))
    check(`${stage}: conversations are listed`, everything.every((id) => listing.includes(id)) && listing.includes(keeper.helper))
    check(`${stage}: their answers are there`, everything.every((id) => seen[id] >= had[id]), { had, seen })
    check(`${stage}: the open question still waits`, await waitingQuestion())
    check(`${stage}: the kept file is there, once, on disk`, keptNow().length === 1, { before: keptBefore, now: keptNow() })
    check(`${stage}: the reminder is there`, await scheduled())
    const now = await connections()
    check(`${stage}: saved connections and keys are there`, kept(keys, now), { before: keys, now })
    await openConversation(draftIn).catch((e) => note(`${stage}: the conversation did not open`, String(e)))
    check(`${stage}: the draft is there, word for word`, (await drafts()).includes(DRAFT) && (await boxText())?.trim() === DRAFT, { saved: await drafts(), box: await boxText() })
    await screenshot(cdp, join(out, `${stage.replace(/\W+/g, '-')}.png`)).catch(() => {})
    for (const [name, id] of Object.entries(made)) await answers(`${stage}: ${name}`, id, `${short(name)}-${stage.replace(/\W+/g, '-')}`)
    had = await answered()
    await quit()
    const after = tables(stage)
    check(`${stage}: the database is whole and no table has fewer rows`, after.quickCheck === 'ok' && Object.keys(fewer(before, after)).length === 0, { quickCheck: after.quickCheck, fewer: fewer(before, after) })
    before = after
  }
}

/** Known issues 1 and 5 on one build, installed fresh. Written down, not judged. */
async function known() {
  installPublic(next, version)
  const initial = await launch('known')
  assert.equal(initial.build?.commit, commit, 'Installed build does not match the packaged source')
  connection = provider + ':api-key'
  const saved = await api('setApiKey', {
    provider,
    connectionId: connection,
    key: provider === 'codex' ? 'sk-fictional-walk-not-a-key' : 'sk-ant-fictional-walk-not-a-key',
  })
  assert.ok(saved?.set && !saved.refused, 'Could not save the fictional API key')
  const after = (label, { done, waits, before }) => {
    const now = { finished: doc(done), waiting: doc(waits) }
    const unsavedStillThere = (window, tag) => window === null ? false : execFileSync(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-File', resolve('known-win/rehearsal-december/type.ps1'), '-id', String(window.Id), '-only'],
      { encoding: 'utf8', timeout: 10000 },
    ).includes('fictional unsaved words ' + tag)
    note(label, {
      finishedStaysOpen: now.finished?.Id === before.finished.Id,
      waitedOnStaysOpen: now.waiting?.Id === before.waiting.Id,
      finishedUnsavedText: unsavedStillThere(now.finished, done),
      waitedOnUnsavedText: unsavedStillThere(now.waiting, waits),
    })
    winShot(label.replace(/\W+/g, '-'))
  }
  const acts = {
    'stop now': async () => { const said = await api('pause', 'stopTurns'); await sleep(8000); await api('pause', 'resume'); return said },
    'emergency stop': async () => { const said = await api('pause', 'endProcesses'); await sleep(8000); await api('pause', 'resume'); return said },
    stop: ({ id }) => api('interrupt', { sessionId: id }),
    close: ({ id }) => api('close', { sessionId: id }),
    archive: ({ id }) => api('archiveConversation', { sessionId: id }),
  }
  if (process.env.SKIP_DOCUMENTS !== '1') {
    for (const [name, act] of Object.entries(acts)) {
      try { const one = await openDocuments('-' + name.replace(/\W+/g, ''), 'known-' + name.replace(/\W+/g, '-')); const said = (await act(one)) ?? 'done'; await sleep(10000); after(`1 ${name}`, one); note(`1 ${name} answered`, said) } catch (e) { note(`1 ${name} FAILED`, String(e.stack ?? e).slice(0, 500)) }
    }
    try { const one = await openDocuments('-quit', 'known-quit'); await quit(); after('1 quit', one); await launch('known-2') } catch (e) { note('1 quit FAILED', String(e.stack ?? e).slice(0, 500)) }
  }
  if (provider === 'claude') {
    const marker = 'known-background-stop'
    const began = join(cwd, 'background-started.txt'), later = join(cwd, 'background-late.txt')
    try {
      const id = await session()
      await openConversation(id)
      await send(id, script(marker, 'back printf started > background-started.txt; sleep 47; printf late > background-late.txt', 'wait 120', 'say The background check answered.'))
      assert.ok(await until(() => existsSync(began), 65000), 'The background command did not start.')
      assert.ok(!existsSync(later), 'The command finished before Stop.')
      const stopped = await api('interrupt', { sessionId: id })
      await screenshot(cdp, join(out, '3-background-stopped.png')).catch(() => {})
      await sleep(80000)
      const last = await history(id)
      note('3 claude background after Stop', {
        stopResult: stopped, wroteAfterStop: existsSync(later),
        answeredAfterStop: last.entries.some((one) => one.event?.type === 'assistant_message' &&
          one.event.text?.includes('The background check answered.')),
      })
      await screenshot(cdp, join(out, '3-background-later.png')).catch(() => {})
    } catch (error) { note('3 claude background FAILED', String(error).slice(0, 500)) }
  }
  if (process.env.SKIP_CRASH === '1') {
    await quit()
    return
  }
  // A message waits behind a turn; the app ends as in a crash and is opened again.
  const id = await atWorkWithAMessageWaiting('known-crash', provider, connection)
  assert.equal(count('known-crash'), 0, 'The waiting message already reached the model')
  note('5 before a crash', { session: id, queued: true, answers: count('known-crash') })
  const over = new Promise((done) => app.once('exit', done))
  assert.equal(app.kill('SIGKILL'), true)
  await over
  cdp?.close()
  await sleep(6000)
  await launch('known-3')
  await sleep(75000)
  const entries = (await history(id)).entries
  note('5 after a crash', {
    observationSeconds: 75,
    timesTheMessageWasAnswered: count('known-crash'),
    recordedAnswers: entries.filter(({ event }) => event?.type === 'assistant_message' && event.text?.includes('The message arrived.')).length,
    window: JSON.stringify(entries.slice(-6)).slice(0, 3600),
  })
  await openConversation(id).catch(() => {}); await screenshot(cdp, join(out, '5-after-a-crash.png')).catch(() => {})
  await quit()
}

const cases = { known, 'known-codex': known, forward, person: installScope, machine: installScope, codex: installScope, queue: queuedMessages, window: lastWindow, back: goingBack }
try {
  assert.ok(cases[which], `No case ${which}`)
  assert.match(commit, /^[0-9a-f]{40}$/)
  // Codex goes to the provider's own address otherwise, where nothing on this machine answers as a model.
  if (['codex', 'back', 'forward', 'known-codex'].includes(which)) {
    const home = join(DATA, 'provider-homes', 'default', 'brobot', 'codex')
    mkdirSync(home, { recursive: true })
    writeFileSync(join(home, 'config.toml'), codexConfigFor(8765))
  }
  await cases[which]()
} catch (error) {
  result.failure = String(error.stack ?? error)
  winShot('error')
  if (cdp) await screenshot(cdp, join(out, 'error-window.png')).catch(() => {})
  if (app?.exitCode === null) await quit().catch(() => {})
} finally {
  keep()
  if (existsSync(join(DATA, 'logs'))) cpSync(join(DATA, 'logs'), join(out, 'logs'), { recursive: true })
}
const incomplete = Object.keys(result.phases).some((name) => name.endsWith(' FAILED'))
const wrong = result.checks.filter((one) => !one.ok).map((one) => one.name)
console.log(`${result.checks.length - wrong.length} of ${result.checks.length} as expected${wrong.length ? `; not: ${wrong.join(' | ')}` : ''}${result.failure ? `\nSTOPPED ${result.failure}` : ''}`)
process.exit(wrong.length || result.failure || incomplete ? 1 : 0)
