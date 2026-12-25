// What becomes of windows an agent opened for the person, on Windows: the built app from source, the programs beside it, the stand-in model on this machine. Nothing real.
// usage: node local.mjs <folder of the built version> <claude|codex>   env: OUT, MODEL_LOG, CASES
import { createRequire } from 'node:module'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyFileSync } from 'node:fs'
const [repo, provider] = process.argv.slice(2), { OUT, MODEL_LOG } = process.env; mkdirSync(OUT, { recursive: true })
const { _electron } = createRequire(join(repo, 'apps/desktop/package.json'))('playwright')
const root = realpathSync(mkdtempSync(join(tmpdir(), 'e-'))), data = join(root, 'data'), cwd = join(root, 'w'); mkdirSync(cwd); copyFileSync(new URL('./beat.mjs', import.meta.url), join(cwd, 'beat.mjs')); writeFileSync(join(cwd, 'popup.vbs'), 'MsgBox "Opened for the person", 0, WScript.Arguments(0)\r\n')
const mac = process.platform === 'darwin', win = process.platform === 'win32'
let app, page, made0, launch
if (process.env.INSTALLED) { // the public download, as a person has it, driven through its own window
  const child = spawn(process.env.INSTALLED, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9333', `--user-data-dir=${data}`], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BROCREW_SKIP_UPDATE_CHECK: '1' } })
  for (const from of ['stderr', 'stdout']) child[from].on('data', (d) => appendFileSync(join(OUT, `${provider}.app.out`), d))
  const { chromium } = createRequire(join(repo, 'apps/desktop/package.json'))('playwright'); let browser
  for (let n = 0; n < 60 && !page; n++) { await new Promise((r) => setTimeout(r, 2000)); try { browser ??= await chromium.connectOverCDP('http://127.0.0.1:9333'); for (const one of browser.contexts().flatMap((x) => x.pages())) if (await one.evaluate(() => window.api?.runtime !== undefined).catch(() => false)) page = one } catch { browser = undefined } }
  if (!page) throw new Error('the installed app showed no window'); app = { close: async () => { child.kill() } }; await page.waitForTimeout(5000)
  console.log('VERSION', JSON.stringify(await page.evaluate(() => window.api.getAppInfo()).catch(String)).slice(0, 200))
  made0 = await page.evaluate(({ provider }) => window.api.runtime.addProviderConnection({ provider, name: 'Walk key', key: 'sk-fictional-walk-not-a-key' }).catch((e) => String(e)), { provider })
} else {
launch = async () => {
app = await _electron.launch({ args: [join(repo, 'apps/desktop'), `--user-data-dir=${data}`, '--use-mock-keychain', ...(mac || win ? ['--brobot-claude-code=installed'] : ['--no-sandbox'])], executablePath: join(repo, 'apps/desktop/node_modules/electron/dist', mac ? 'Electron.app/Contents/MacOS/Electron' : win ? 'electron.exe' : 'electron'), env: { ...process.env, BROCREW_SKIP_UPDATE_CHECK: '1' }, timeout: 90000 })
for (const from of ['stderr', 'stdout']) app.process()[from].on('data', (d) => appendFileSync(join(OUT, `${provider}.app.out`), d))
// The check of a new key asks the provider itself: answered here.
await app.evaluate(() => { const real = globalThis.fetch; globalThis.fetch = (u, o) => /api\.(anthropic|openai)\.com/.test(String(u?.url ?? u)) ? Promise.resolve(new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } })) : real(u, o) })
page = await app.firstWindow(); await page.waitForFunction(() => window.api?.runtime !== undefined, null, { timeout: 90000 }); await page.setViewportSize({ width: 1280, height: 860 }).catch(() => {}); await page.waitForTimeout(3000); return page
}
await launch()
made0 = await page.evaluate(({ provider }) => window.api.runtime.addProviderConnection({ provider, kindId: `${provider}-api-key`, name: 'Walk key', fields: { key: provider === 'claude' ? 'sk-ant-fictional-walk-not-a-key' : 'sk-fictional-walk-not-a-key' } }).catch((e) => String(e)), { provider })
}
// 0.2.82 takes a new key in an older form.
if (!made0?.connection) made0 = await page.evaluate(({ provider }) => window.api.runtime.addProviderConnection({ provider, name: 'Walk key', key: provider === 'claude' ? 'sk-ant-fictional-walk-not-a-key' : 'sk-fictional-walk-not-a-key' }).catch((e) => String(e)), { provider })
if (!made0?.connection) throw new Error(`no key: ${JSON.stringify(made0)}`)
const made = made0
const conn = made.connection?.id
console.log('KEY', JSON.stringify(made).slice(0, 260))
// usage as local.mjs; env ROUNDS. Each round is a conversation: five windows opened in different ways, five more commands after each, then its program is closed.
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = (...x) => { const line = `${new Date().toISOString().slice(11, 19)} ${x.map((one) => (typeof one === 'string' ? one : JSON.stringify(one))).join(' ')}`; console.log('OPENED', provider, line); appendFileSync(join(OUT, `${provider}.log`), line + '\n') }
const api = (call, input) => page.evaluate(([call, input]) => window.api.runtime[call](input).then((x) => x ?? true, (e) => ({ no: String(e?.message ?? e).slice(0, 300) })), [call, input])
const ps = (command) => { try { return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', timeout: 60000 }) } catch (e) { return 'FAILED ' + String(e.message).slice(0, 200) } }
// A command that opened a document and waits for its window: for Codex it still runs. What each way of ending does to the document and its unsaved words.
// Three commands wait in the background after the answer; for Stop a fourth waits in front, so the turn still runs. env WAYS: '<close|emergency|interrupt|idle|archive|quit> …'
const pad = 'C:\\Program Files\\Windows NT\\Accessories\\wordpad.exe', HOW = { 1: 'Start-Process -Wait', 2: 'piped, so it waits', 3: 'cmd start /wait', 4: 'in front' }
const press = (sel) => page.evaluate((sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent) ?? document.querySelector(sel); if (!e) return 'none'; if (e.disabled) return 'disabled'; e.click(); return 'ok' }, sel)
const pads = () => ps("Get-CimInstance Win32_Process -Filter \"Name='wordpad.exe'\" | ForEach-Object { \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.CommandLine)\" }").split(/\r?\n/).filter(Boolean).map((l) => l.split('|'))
// Typed letter by letter into the very document (its text field gets each key), then read back; 0xE103 is WordPad's own Save.
writeFileSync(join(root, 'type.ps1'), `param([int]$id, [string]$words, [switch]$save, [switch]$only)
Add-Type @'
using System; using System.Text; using System.Runtime.InteropServices;
public static class W { public delegate bool E(IntPtr h, IntPtr p);
 [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr h, E e, IntPtr p);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr h, StringBuilder s, int n);
 [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
 [DllImport("user32.dll", CharSet=CharSet.Unicode, EntryPoint="SendMessageW")] public static extern IntPtr Text(IntPtr h, uint m, IntPtr w, StringBuilder l);
 public static IntPtr Field(IntPtr top) { IntPtr f = IntPtr.Zero; EnumChildWindows(top, (h, p) => { var s = new StringBuilder(80); GetClassName(h, s, 80); if (s.ToString().StartsWith("RICHEDIT", StringComparison.OrdinalIgnoreCase)) { f = h; return false; } return true; }, IntPtr.Zero); return f; } }
'@
$top = (Get-Process -Id $id).MainWindowHandle; $field = [W]::Field($top)
if (-not $only) { [void][W]::SendMessage($field, 0xB1, [IntPtr]100000, [IntPtr]100000); foreach ($c in $words.ToCharArray()) { [void][W]::SendMessage($field, 0x102, [IntPtr][int]$c, [IntPtr]1) }; if ($save) { [void][W]::SendMessage($top, 0x111, [IntPtr]0xE103, [IntPtr]0); Start-Sleep -Milliseconds 700 } }
$s = New-Object Text.StringBuilder 2000; [void][W]::Text($field, 0xD, [IntPtr]2000, $s); $s.ToString().Trim()
`)
const type = (pid, words, save = false, only = false) => { try { return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'type.ps1'), '-id', String(pid), '-words', words, ...(save ? ['-save'] : []), ...(only ? ['-only'] : [])], { encoding: 'utf8', timeout: 60000 }).trim() } catch (e) { return 'FAILED ' + String(e.message).slice(0, 300) } }
let failed = false; const total = {}, seen = new Set()
try {
  let round = 0
  for (const way of process.env.WAYS.split(' ')) {
    round++; const tag = `w${round}`, all = way === 'interrupt' ? [1, 2, 3, 4] : [1, 2, 3]; for (const n of all) writeFileSync(join(cwd, `${tag}-${n}.rtf`), '{\\rtf1 Words of a person.}')
    const made = await api('createSession', { provider, connectionId: conn, cwd, approvalMode: 'auto', model: 'gpt-6-luna', reasoningEffort: 'low' }); if (!made.sessionId) throw new Error(JSON.stringify(made)); const id = made.sessionId
    const steps = [`back Start-Process -Wait '${pad}' ${tag}-1.rtf`, `back & '${pad}' ${tag}-2.rtf | Out-Null`, `back cmd /c start /wait '""' '"${pad}"' ${tag}-3.rtf`, ...(way === 'interrupt' ? [`run Start-Process -Wait '${pad}' ${tag}-4.rtf`] : []), 'say Done.']
    await api('send', { sessionId: id, text: `Walk ${provider}-${tag} DO64(${Buffer.from(steps.join(' ;; ')).toString('base64')})` })
    const mine = () => pads().filter((r) => r[2].includes(`${tag}-`)), which = (r) => Number(new RegExp(`${tag}-(\\d)`).exec(r[2])[1])
    const from = Date.now(); while (Date.now() - from < 60000 && mine().length < all.length) await wait(1500); await wait(6000)
    const open = mine(), typed = open.map((r) => type(r[0], ` typed ${tag}`).includes(`typed ${tag}`)), shells = ps("(Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(pwsh|powershell|cmd)[.]exe$' }).ProcessId").split(/\s+/)
    log(`${way} (round ${round}): open`, open.map((r) => `${HOW[which(r)]} ${shells.includes(r[1]) ? 'its command waits' : 'its command is GONE'}`), 'words in', typed.filter(Boolean).length)
    // What the person sees while it waits: the conversation itself, and its row in the list.
    const look = async (name) => { if (await press(`[data-cy="open-session-${id}"]`) === 'none') await press(`[data-cy="recent-conversation-${id}"]`); await wait(1500); await page.screenshot({ path: join(OUT, name) }).catch(() => {}); return page.evaluate((id) => ({ here: [...document.querySelectorAll('main .liveness, main [data-cy*=background], [data-cy*=running]')].filter((e) => e.checkVisibility()).map((e) => `${e.dataset.cy ?? e.className}: ${e.innerText.replace(/\s+/g, ' ').trim().slice(0, 140)}`).slice(0, 12), stop: [...document.querySelectorAll('[data-cy=interrupt-session]')].some((e) => e.checkVisibility()), row: (document.querySelector(`[data-cy="open-session-${id}"]`) ?? document.querySelector(`[data-cy="recent-conversation-${id}"]`))?.innerText.replace(/\s+/g, ' ').trim().slice(0, 160) }), id).catch(String) }
    if (!seen.has(way)) { seen.add(way); log(`${way} (round ${round}): the person sees`, await look(`waits-${way}.png`)) }
    const idleLines = () => { try { return (readFileSync(join(OUT, `${provider}.app.out`), 'utf8').match(/was idle for/g) ?? []).length } catch { return 0 } }, idleBefore = idleLines()
    const at = Date.now(); let pressed
    if (way === 'close') pressed = await api('close', { sessionId: id })
    else if (way === 'interrupt') pressed = await api('interrupt', { sessionId: id })
    else if (way === 'idle') { await wait(400000); log(`idle (round ${round}): the person sees at the end`, await look(`waits-idle-end-${round}.png`)); pressed = 'nothing' }
    else if (way === 'archive') { if (await press(`[data-cy="open-session-${id}"]`) === 'none') await press(`[data-cy="recent-conversation-${id}"]`); await wait(1200); pressed = await press('[data-cy=archive-conversation]') }
    else if (way === 'quit') { const gone = new Promise((r) => app.process().once('exit', () => r('gone'))); void app.close().catch(() => {}); pressed = await Promise.race([gone, wait(60000).then(() => 'still running after 60 s')]) }
    else { await press('[data-cy=pause-more]'); await wait(500); const first = await press('[data-cy=emergency-stop]'); await wait(600); pressed = [first, await press('[data-cy=emergency-stop]')] }
    await wait(way === 'idle' ? 1000 : 25000); const now = mine().map((r) => r[0])
    for (const r of open) { const stands = now.includes(r[0]), n = which(r), one = (total[`${way}, ${HOW[n]}`] ??= { opened: 0, closed: 0, wordsLost: 0 }); one.opened++; if (!stands) { one.closed++; if (!readFileSync(join(cwd, `${tag}-${n}.rtf`), 'latin1').includes(`typed ${tag}`)) one.wordsLost++ } }
    log(`${way} (round ${round}): pressed`, pressed, `after ${((Date.now() - at) / 1000).toFixed(0)} s (ended by itself for being at rest: ${idleLines() - idleBefore}) closed`, open.filter((r) => !now.includes(r[0])).map((r) => HOW[which(r)]))
    ps('Get-Process wordpad -ErrorAction SilentlyContinue | Stop-Process -Force'); if (way === 'quit') { await wait(2000); await launch() }
    if (way === 'emergency') { await press('[data-cy=resume]'); await wait(1500) } if (way === 'interrupt' || way === 'idle' || way === 'emergency') await api('close', { sessionId: id }); await wait(3000)
  }
} catch (error) { failed = true; log('FAILED', String(error?.stack ?? error).slice(0, 700)) }
for (const [way, one] of Object.entries(total)) log('TOTAL', way, one)
await Promise.race([app.close().catch(() => {}), wait(20000)]); process.exit(failed ? 1 : 0)
