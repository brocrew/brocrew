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
// Four documents each round. 1 and 2: the agent opens them directly from PowerShell; 3: a person opens it through Explorer; 4: the agent opens it by its file (Invoke-Item).
// A person types into each and saves only the second. Then the agent's program is ended, ENDS: close | idle (nothing pressed, five minutes).
const pad = 'C:\\Program Files\\Windows NT\\Accessories\\wordpad.exe', claude = provider === 'claude', more = claude ? ['date', 'node -e "setTimeout(() => {}, 1200)"', 'ls', 'node --version', 'echo done'] : ['Get-Date', 'node -e "setTimeout(() => {}, 1200)"', 'Get-ChildItem', 'node --version', 'Write-Output done'], SAME = process.env.SAME === '1', DOCS = SAME ? [1, 2, 3, 4, 5, 6] : [1, 2, 3, 4, 5], WHAT = { 1: 'by the agent, unsaved', 2: 'by the agent, unsaved too', 3: 'by the person, unsaved', 4: 'by the agent by its file, unsaved', 5: 'by the agent, saved', 6: 'by the agent first, then by the person as well' }
const all = () => ps("Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(wordpad|notepad|explorer|bash|cmd|claude|pwsh|powershell|codex)' } | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.Name)|$($p.MainWindowTitle)|$($_.CommandLine)\" }").split(/\r?\n/).filter(Boolean).map((l) => l.split('|'))
/** Each document of a round: its window's number, title, and whether the shell that opened it still runs. */
const standing = (round) => { const rows = all(); return Object.fromEntries(DOCS.map((n) => { const row = rows.find((r) => r[2] === 'wordpad.exe' && r.slice(4).join('|').includes(`typed-${round}-${n}`)); return [n, row ? { pid: row[0], title: row[3], itsShell: rows.some((r) => r[0] === row[1]) ? 'still runs' : 'gone' } : 'gone'] })) }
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
const read = (pid) => { try { return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'type.ps1'), '-id', String(pid), '-words', 'x', '-only'], { encoding: 'utf8', timeout: 60000 }).trim() } catch (e) { return 'FAILED ' + String(e.message).slice(0, 300) } }
const type = (pid, words, save = false) => { try { return execFileSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'type.ps1'), '-id', String(pid), '-words', words, ...(save ? ['-save'] : [])], { encoding: 'utf8', timeout: 60000 }).trim() } catch (e) { return 'FAILED ' + String(e.message).slice(0, 300) } }
const desktop = (name) => { try { execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save('${join(OUT, name)}')`], { stdio: 'ignore', timeout: 30000 }) } catch { /* only a picture */ } }
const words = (round, n) => new RegExp(`typed ${round}-${n}`).test(readFileSync(join(cwd, `typed-${round}-${n}.rtf`), 'latin1'))
let failed = false; const count = Object.fromEntries(DOCS.map((n) => [n, [0, 0]]))
try {
  for (let round = 1; round <= Number(process.env.ROUNDS ?? 6); round++) {
    for (const n of DOCS) writeFileSync(join(cwd, `typed-${round}-${n}.rtf`), '{\\rtf1 Words of a person.}')
    const made = await api('createSession', { provider, connectionId: conn, cwd, approvalMode: 'auto', model: claude ? 'haiku' : 'gpt-6-luna', reasoningEffort: 'low' }); if (!made.sessionId) throw new Error(JSON.stringify(made))
    const steps = (claude ? [`'${pad.replaceAll('\\', '/')}' typed-${round}-1.rtf > /dev/null 2>&1 &`, `powershell -NoProfile -Command "& '${pad}' typed-${round}-2.rtf"`, `'${pad.replaceAll('\\', '/')}' typed-${round}-5.rtf > /dev/null 2>&1 &`, `powershell -NoProfile -Command "Invoke-Item typed-${round}-4.rtf"`] : [`& '${pad}' typed-${round}-1.rtf`, `& '${pad}' typed-${round}-2.rtf`, `& '${pad}' typed-${round}-5.rtf`, `Invoke-Item typed-${round}-4.rtf`, ...(SAME ? [`& '${pad}' typed-${round}-6.rtf`] : [])]).flatMap((one) => [`run ${one}`, ...more.map((x) => `run ${x}`)]); await api('send', { sessionId: made.sessionId, text: `Walk ${provider}-typed-${round} DO64(${Buffer.from([...steps, 'say Done.'].join(' ;; ')).toString('base64')})` })
    try { execFileSync('explorer.exe', [join(cwd, `typed-${round}-3.rtf`)]) } catch { /* explorer always answers 1 */ }
    const from = Date.now(), answered = () => readFileSync(MODEL_LOG, 'utf8').split('\n').some((l) => l.includes(`"marker":"${provider}-typed-${round}"`) && l.includes('"stage":"answer"')); while (Date.now() - from < 240000 && !answered()) await wait(1500)
    // The agent's window of document 6 is open; now the person opens the same file from its folder. One window or two, and whose?
    const six = () => { const rows = all(); return rows.filter((x) => /^(wordpad|notepad)/.test(x[2]) && x.slice(4).join('|').includes(`-${round}-6.`)).map((x) => `${x[2]} ${x[0]} "${x[3]}" started by ${rows.find((y) => y[0] === x[1])?.[2] ?? 'one that is gone'} ${x[1]}`) }
    if (SAME) { writeFileSync(join(cwd, `note-${round}-6.txt`), 'Words of a person.'); ps(`Set-Location '${cwd}'; Start-Process C:\\Windows\\notepad.exe 'note-${round}-6.txt'`); await wait(2500); log(`round ${round}: document 6, opened by the agent`, six()); for (const f of [`typed-${round}-6.rtf`, `note-${round}-6.txt`]) try { execFileSync('explorer.exe', [join(cwd, f)]) } catch { /* explorer always answers 1 */ } ; await wait(6000); log(`round ${round}: document 6, once the person opened it too`, six()); desktop(`round-${round}-same.png`) }
    await wait(1500); const open = standing(round), typed = {}; for (const n of DOCS) if (open[n] !== 'gone') typed[n] = type(open[n].pid, ` typed ${round}-${n}`, n === 5)
    log(`round ${round}: open`, open, 'typed into', typed, 'in the files', DOCS.map((n) => words(round, n))); if (round < 3) desktop(`round-${round}-before.png`)
    const at = Date.now(), closing = process.env.ENDS === 'idle' ? wait(345000) : process.env.ENDS === 'quit' ? (async () => { const gone = new Promise((r) => app.process().once('exit', () => r(`BroCrew was gone after ${((Date.now() - at) / 1000).toFixed(1)} s`))); void app.close().catch(() => {}); log(`round ${round}: quit`, await Promise.race([gone, wait(60000).then(() => 'still running after 60 s')])) })() : api('close', { sessionId: made.sessionId }); if (process.env.ENDS !== 'idle') { await wait(1500); desktop(`round-${round}-closing.png`) } await closing
    let now; for (let i = 0; i < 4; i++) { now = standing(round); const gone = DOCS.filter((n) => open[n] !== 'gone' && now[n] === 'gone'); log(`round ${round}: ${((Date.now() - at) / 1000).toFixed(0)} s after`, gone.length ? `GONE ${gone}` : 'all stand', DOCS.map((n) => now[n].title ?? '')); await wait(3000) }
    for (const n of DOCS) if (open[n] !== 'gone') { count[n][1]++; if (now[n] === 'gone') { count[n][0]++; log(`round ${round}: document ${n} (${WHAT[n]}) was closed; its typed words are ${words(round, n) ? 'in' : 'NOT in'} its file`) } }
    log(`round ${round}: still open with their words`, DOCS.map((n) => now[n] === 'gone' ? `${n} gone` : `${n} ${read(now[n].pid).includes(`typed ${round}-${n}`) ? 'yes' : 'NO'}`))
    if (SAME) log(`round ${round}: document 6 at the end`, six())
    if (round < 3 || DOCS.some((n) => open[n] !== 'gone' && now[n] === 'gone')) desktop(`round-${round}-after.png`)
    ps("Get-Process wordpad, notepad -ErrorAction SilentlyContinue | Stop-Process -Force")
    if (process.env.ENDS === 'quit') { await wait(2000); await launch() }
  }
  log('closed of opened', Object.fromEntries(DOCS.map((n) => [WHAT[n], `${count[n][0]} of ${count[n][1]}`])), 'files anywhere with words typed into a document that was closed:', ps(`Get-ChildItem $env:TEMP, $env:APPDATA, ($env:LOCALAPPDATA + '\\Microsoft') -Recurse -File -Include *.rtf, *.wri, *.asd, *.tmp, *.bak -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike 'typed-*' } | ForEach-Object { if (Select-String -Path $_.FullName -SimpleMatch ' typed ' -Quiet -ErrorAction SilentlyContinue) { $_.FullName } }; 'searched'`).trim().slice(0, 300))
} catch (error) { failed = true; log('FAILED', String(error?.stack ?? error).slice(0, 700)) }
await Promise.race([app.close().catch(() => {}), wait(20000)]); process.exit(failed ? 1 : 0)
