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
// Commands that still run, beside a document with words in it: does every command end on Stop, Emergency stop and closing, also when the list of programs is late?
// Each round has 4 conversations; in each, Codex opens a document directly from PowerShell, starts one command in the background and one in front; each command starts another, which starts a third.
// env WAYS: '<close|emergency|interrupt|fresh>-<free|busy> …'; busy: the machine's processors are kept at work, so the list comes late. fresh: closed as soon as the commands beat.
const pad = 'C:\\Program Files\\Windows NT\\Accessories\\wordpad.exe', MANY = [1, 2, 3, 4]
const claude = provider === 'claude', { cpus } = await import('node:os'), beats = join(cwd, 'beats')
const press = (sel) => page.evaluate((sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent) ?? document.querySelector(sel); if (!e) return 'none'; if (e.disabled) return 'disabled'; e.click(); return 'ok' }, sel)
/** Which commands of a round still beat: their file was written in the last 4 s. */
const beating = (tag) => { try { return readdirSync(beats).filter((f) => f.startsWith(tag + '.') && !/\.(ended|stop)$/.test(f) && Date.now() - statSync(join(beats, f)).mtimeMs < 4000).sort() } catch { return [] } }
const pads = () => ps("Get-CimInstance Win32_Process -Filter \"Name='wordpad.exe'\" | ForEach-Object { \"$($_.ProcessId)|$($_.CommandLine)\" }").split(/\r?\n/).filter(Boolean).map((l) => l.split('|'))
const lateLines = () => { try { return (readFileSync(join(OUT, `${provider}.app.out`), 'utf8').match(/not read in time/g) ?? []).length } catch { return 0 } }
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
const below = () => { const rows = ps("Get-CimInstance Win32_Process | ForEach-Object { \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.Name)|$($_.CreationDate.Ticks)\" }").split(/\r?\n/).filter(Boolean).map((l) => l.split('|')); const found = new Map(rows.filter((x) => /^codex/i.test(x[2])).map((x) => [x[0], x])); for (let grew = true; grew;) { grew = false; for (const x of rows) if (!found.has(x[0]) && found.has(x[1]) && x[3] >= found.get(x[1])[3]) { found.set(x[0], x); grew = true } } return { all: new Set(rows.map((x) => `${x[0]}|${x[3]}`)), codex: [...found.values()].filter((x) => x[2] !== 'wordpad.exe') } }
const tally = (rows) => { const n = {}; for (const x of rows) n[x[2]] = (n[x[2]] ?? 0) + 1; return n }
let failed = false; const total = {}
try {
  let round = 0
  for (const way of process.env.WAYS.split(' ')) {
    round++; const [stop, load] = way.split('-'), tag = `r${round}`, ids = {}; const mine = (total[way] ??= { commands: 0, survived: 0, documents: 0, documentsClosed: 0, wordsKept: 0, listsLate: 0 })
    for (const n of MANY) {
      writeFileSync(join(cwd, `${tag}-${n}.rtf`), '{\\rtf1 Words of a person.}')
      const made = await api('createSession', { provider, connectionId: conn, cwd, approvalMode: stop === 'ask' || stop === 'boxed' ? 'ask' : 'auto', model: claude ? 'haiku' : 'gpt-6-luna', ...(claude ? {} : { reasoningEffort: 'low' }) }); if (!made.sessionId) throw new Error(JSON.stringify(made)); ids[n] = made.sessionId
      // A helper's command for each, too; Claude opens the document through PowerShell from its own shell.
      const help = `helper Walk ${provider}-${tag}-${n}-helper DO64(${Buffer.from([`run node beat.mjs ${tag}.${n}-helper 900`, 'say Done.'].join(' ;; ')).toString('base64')})`
      const opens = claude ? `run powershell -NoProfile -Command "& '${pad}' ${tag}-${n}.rtf"` : `run & '${pad}' ${tag}-${n}.rtf`
      await api('send', { sessionId: ids[n], text: `Walk ${provider}-${tag}-${n} DO64(${Buffer.from([opens, ...(stop === 'boxed' ? [`run Set-Content -Path C:\\Users\\Public\\${tag}-${n}.txt -Value outside`] : []), ...(stop === 'ask' || stop === 'boxed' ? [] : ['run node --version', 'run node --version', 'run node --version']), `back node beat.mjs ${tag}.${n}-behind 900`, ...(stop === 'ask' || stop === 'boxed' ? [] : [help]), ...(stop === 'rest' ? [] : [`run node beat.mjs ${tag}.${n}-front 900`]), 'say Done.'].join(' ;; ')).toString('base64')})` })
    }
    // rest: the answer is there and only what Codex keeps in the background still runs. ask: a person allows each command in the window.
    const want = MANY.length * (['ask', 'boxed', 'rest'].includes(stop) ? 6 : 9), from = Date.now(); let allowed = 0
    while (Date.now() - from < 150000 && beating(tag).length < want) {
      if (stop === 'ask') for (const n of MANY) {
        if (await press(`[data-cy="open-session-${ids[n]}"]`) === 'none') await press(`[data-cy="recent-conversation-${ids[n]}"]`); await wait(900)
        if (await press('[data-cy=permission-allow]') === 'ok') allowed++
      }
      await wait(500)
    }
    if (stop === 'boxed') log(`${way}: files written outside the folder ${MANY.filter((n) => { try { statSync(`C:\\Users\\Public\\${tag}-${n}.txt`); return true } catch { return false } }).length} of 4 (0 = the sandbox holds)`)
    if (stop === 'ask') { log(`${way}: allowed by the person ${allowed}`); await page.screenshot({ path: join(OUT, `ask-${round}.png`) }).catch(() => {}) }
    if (stop === 'rest') await wait(10000)
    const before = beating(tag); let open = [], typed = []
    if (stop !== 'fresh') { open = pads().filter((r) => r[1].includes(`${tag}-`)); typed = open.map((r) => type(r[0], ` typed ${tag}`).includes(`typed ${tag}`)); await wait(6000) }
    const under = below().codex
    const hogs = load === 'busy' ? Array.from({ length: cpus().length * 4 }, () => spawn(process.execPath, ['-e', 'const e = Date.now() + 60000; while (Date.now() < e);'], { stdio: 'ignore', windowsHide: true })) : []; if (hogs.length) await wait(1500)
    const late = lateLines(), at = Date.now(); let pressed
    if (['close', 'fresh', 'rest', 'ask', 'boxed'].includes(stop)) pressed = await Promise.all(MANY.map((n) => api('close', { sessionId: ids[n] })))
    else if (stop === 'interrupt') pressed = await Promise.all(MANY.map((n) => api('interrupt', { sessionId: ids[n] })))
    else if (stop === 'quit') { // as a person quits; what it had started counts from the moment BroCrew itself is gone
      const gone = new Promise((r) => app.process().once('exit', () => r('gone'))); void app.close().catch(() => {}); pressed = [await Promise.race([gone, wait(60000).then(() => 'still running after 60 s')])]
    }
    else { await press('[data-cy=pause-more]'); await wait(500); const first = await press('[data-cy=emergency-stop]'); await wait(600); pressed = [first, await press('[data-cy=emergency-stop]')] }
    const took = Date.now() - at; const seen = []; for (const s of [10, 25, 50]) { while (Date.now() - at < s * 1000) await wait(200); seen.push(beating(tag)) } for (const one of hogs) one.kill(); await wait(8000)
    if (!claude) { const later = below().all, stay = under.filter((x) => later.has(`${x[0]}|${x[3]}`)); log(`${way} (round ${round}): below Codex before`, tally(under), 'of these left after a minute', tally(stay)) }
    const left = beating(tag), now = pads(), stand = open.map((r) => now.some((x) => x[0] === r[0])), kept = open.map((r, i) => stand[i] && type(r[0], 'x', false, true).includes(`typed ${tag}`))
    mine.commands += before.length; mine.survived += left.length; mine.documents += open.length; mine.documentsClosed += stand.filter((x) => !x).length; mine.wordsKept += kept.filter(Boolean).length; mine.listsLate += lateLines() - late
    log(`${way} (round ${round}): running before ${before.length} of ${want}; pressed ${JSON.stringify(pressed).slice(0, 160)} in ${took} ms; still running after 10, 25, 50, 60 s: ${[...seen, left].map((x) => x.length).join(', ')}; lists late ${lateLines() - late}; documents open ${open.length}, typed into ${typed.filter(Boolean).length}, still open ${stand.filter(Boolean).length} with their words ${kept.filter(Boolean).length}`)
    if (left.length) { log('SURVIVED', left); log('what it hangs on', ps("$all = Get-CimInstance Win32_Process; $all | Where-Object { $_.Name -eq 'node.exe' -and $_.CommandLine -match 'beat[.]mjs' } | ForEach-Object { $p = $_.ParentProcessId; $q = $all | Where-Object ProcessId -eq $p; \"$($_.CommandLine.Split(' ')[-2]) $($_.ProcessId) under $(if ($q) { $q.Name } else { 'one that is gone' }) $p\" }").replace(/\r?\n/g, '; ').slice(0, 700)) }
    for (const n of MANY) for (const which of ['behind', 'front', 'helper']) writeFileSync(join(beats, `${tag}.${n}-${which}.stop`), '')
    if (stop === 'quit') { await wait(2000); await launch() }
    if (stop === 'emergency') { await press('[data-cy=resume]'); await wait(1500) }
    if (stop === 'emergency' || stop === 'interrupt') for (const n of MANY) await api('close', { sessionId: ids[n] })
    ps('Get-Process wordpad -ErrorAction SilentlyContinue | Stop-Process -Force'); await wait(4000)
  }
} catch (error) { failed = true; log('FAILED', String(error?.stack ?? error).slice(0, 700)) }
for (const [way, one] of Object.entries(total)) log('TOTAL', way, one)
await Promise.race([app.close().catch(() => {}), wait(20000)]); process.exit(failed ? 1 : 0)
