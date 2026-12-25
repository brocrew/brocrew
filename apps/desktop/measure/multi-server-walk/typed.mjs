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
let app, page, made0
if (process.env.INSTALLED) { // the public download, as a person has it, driven through its own window
  const child = spawn(process.env.INSTALLED, ['--remote-debugging-address=127.0.0.1', '--remote-debugging-port=9333', `--user-data-dir=${data}`], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, BROCREW_SKIP_UPDATE_CHECK: '1' } })
  for (const from of ['stderr', 'stdout']) child[from].on('data', (d) => appendFileSync(join(OUT, `${provider}.app.out`), d))
  const { chromium } = createRequire(join(repo, 'apps/desktop/package.json'))('playwright'); let browser
  for (let n = 0; n < 60 && !page; n++) { await new Promise((r) => setTimeout(r, 2000)); try { browser ??= await chromium.connectOverCDP('http://127.0.0.1:9333'); for (const one of browser.contexts().flatMap((x) => x.pages())) if (await one.evaluate(() => window.api?.runtime !== undefined).catch(() => false)) page = one } catch { browser = undefined } }
  if (!page) throw new Error('the installed app showed no window'); app = { close: async () => { child.kill() } }; await page.waitForTimeout(5000)
  console.log('VERSION', JSON.stringify(await page.evaluate(() => window.api.getAppInfo()).catch(String)).slice(0, 200))
  made0 = await page.evaluate(({ provider }) => window.api.runtime.addProviderConnection({ provider, name: 'Walk key', key: 'sk-fictional-walk-not-a-key' }).catch((e) => String(e)), { provider })
} else {
const launch = async () => {
app = await _electron.launch({ args: [join(repo, 'apps/desktop'), `--user-data-dir=${data}`, '--use-mock-keychain', ...(mac || win ? ['--brobot-claude-code=installed'] : ['--no-sandbox'])], executablePath: join(repo, 'apps/desktop/node_modules/electron/dist', mac ? 'Electron.app/Contents/MacOS/Electron' : win ? 'electron.exe' : 'electron'), env: { ...process.env, BROCREW_SKIP_UPDATE_CHECK: '1' }, timeout: 90000 })
for (const from of ['stderr', 'stdout']) app.process()[from].on('data', (d) => appendFileSync(join(OUT, `${provider}.app.out`), d))
// The check of a new key asks the provider itself: answered here.
await app.evaluate(() => { const real = globalThis.fetch; globalThis.fetch = (u, o) => /api\.(anthropic|openai)\.com/.test(String(u?.url ?? u)) ? Promise.resolve(new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } })) : real(u, o) })
page = await app.firstWindow(); await page.waitForFunction(() => window.api?.runtime !== undefined, null, { timeout: 90000 }); await page.setViewportSize({ width: 1280, height: 860 }).catch(() => {}); await page.waitForTimeout(3000); return page
}
await launch()
made0 = await page.evaluate(({ provider }) => window.api.runtime.addProviderConnection({ provider, kindId: `${provider}-api-key`, name: 'Walk key', fields: { key: provider === 'claude' ? 'sk-ant-fictional-walk-not-a-key' : 'sk-fictional-walk-not-a-key' } }).catch((e) => String(e)), { provider })
}
const made = made0
const conn = made.connection?.id
console.log('KEY', JSON.stringify(made).slice(0, 260))
// usage as local.mjs; env ROUNDS. Each round is a conversation: five windows opened in different ways, five more commands after each, then its program is closed.
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = (...x) => { const line = `${new Date().toISOString().slice(11, 19)} ${x.map((one) => (typeof one === 'string' ? one : JSON.stringify(one))).join(' ')}`; console.log('OPENED', provider, line); appendFileSync(join(OUT, `${provider}.log`), line + '\n') }
const api = (call, input) => page.evaluate(([call, input]) => window.api.runtime[call](input).then((x) => x ?? true, (e) => ({ no: String(e?.message ?? e).slice(0, 300) })), [call, input])
const ps = (command) => { try { return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', timeout: 60000 }) } catch (e) { return 'FAILED ' + String(e.message).slice(0, 200) } }
// Four documents each round. 1 and 2: the agent opens them directly from PowerShell; 3: a person opens it through Explorer; 4: the agent opens it by its file (Invoke-Item).
// A person types into each and saves only the second. Then the agent's program is ended, ENDS: close | idle (nothing pressed, five minutes).
const pad = 'C:\\Program Files\\Windows NT\\Accessories\\wordpad.exe', more = ['Get-Date', 'node -e "setTimeout(() => {}, 1200)"', 'Get-ChildItem', 'node --version', 'Write-Output done'], DOCS = [1, 2, 3, 4], WHAT = { 1: 'by the agent, unsaved', 2: 'by the agent, saved', 3: 'by the person', 4: 'by the agent, by its file' }
const all = () => ps("Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(wordpad|pwsh|powershell|codex)' } | ForEach-Object { $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.Name)|$($p.MainWindowTitle)|$($_.CommandLine)\" }").split(/\r?\n/).filter(Boolean).map((l) => l.split('|'))
/** Each document of a round: its window's number, title, and whether the shell that opened it still runs. */
const standing = (round) => { const rows = all(); return Object.fromEntries(DOCS.map((n) => { const row = rows.find((r) => r[2] === 'wordpad.exe' && r.slice(4).join('|').includes(`typed-${round}-${n}`)); return [n, row ? { pid: row[0], title: row[3], itsShell: rows.some((r) => r[0] === row[1]) ? 'still runs' : 'gone' } : 'gone'] })) }
const type = (pid, keys) => ps(`$s = New-Object -ComObject WScript.Shell; $ok = $s.AppActivate(${pid}); Start-Sleep -Milliseconds 500; if ($ok) { $s.SendKeys('${keys}'); Start-Sleep -Milliseconds 500 }; $ok`).trim()
const desktop = (name) => { try { execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save('${join(OUT, name)}')`], { stdio: 'ignore', timeout: 30000 }) } catch { /* only a picture */ } }
const words = (round, n) => /nobody|somebody/.test(readFileSync(join(cwd, `typed-${round}-${n}.rtf`), 'latin1'))
let failed = false; const count = { 1: [0, 0], 2: [0, 0], 3: [0, 0], 4: [0, 0] }
try {
  for (let round = 1; round <= Number(process.env.ROUNDS ?? 6); round++) {
    for (const n of DOCS) writeFileSync(join(cwd, `typed-${round}-${n}.rtf`), '{\\rtf1 Words of a person.}')
    const made = await api('createSession', { provider, connectionId: conn, cwd, approvalMode: 'auto', model: 'gpt-6-luna', reasoningEffort: 'low' }); if (!made.sessionId) throw new Error(JSON.stringify(made))
    const steps = [`& '${pad}' typed-${round}-1.rtf`, `& '${pad}' typed-${round}-2.rtf`, `Invoke-Item typed-${round}-4.rtf`].flatMap((one) => [`run ${one}`, ...more.map((x) => `run ${x}`)]); await api('send', { sessionId: made.sessionId, text: `Walk ${provider}-typed-${round} DO64(${Buffer.from([...steps, 'say Done.'].join(' ;; ')).toString('base64')})` })
    try { execFileSync('explorer.exe', [join(cwd, `typed-${round}-3.rtf`)]) } catch { /* explorer always answers 1 */ }
    const from = Date.now(), answered = () => readFileSync(MODEL_LOG, 'utf8').split('\n').some((l) => l.includes(`"marker":"${provider}-typed-${round}"`) && l.includes('"stage":"answer"')); while (Date.now() - from < 240000 && !answered()) await wait(1500)
    await wait(1500); const open = standing(round), typed = {}; for (const n of DOCS) if (open[n] !== 'gone') typed[n] = type(open[n].pid, n === 2 ? '^{END} somebody saved these^s' : '^{END} nobody saved these')
    log(`round ${round}: open`, open, 'typed into', typed, 'in the files', DOCS.map((n) => words(round, n))); if (round < 3) desktop(`round-${round}-before.png`)
    const at = Date.now(), closing = process.env.ENDS === 'idle' ? wait(330000) : api('close', { sessionId: made.sessionId }); if (process.env.ENDS !== 'idle') { await wait(1500); desktop(`round-${round}-closing.png`) } await closing
    let now; for (let i = 0; i < 4; i++) { now = standing(round); const gone = DOCS.filter((n) => open[n] !== 'gone' && now[n] === 'gone'); log(`round ${round}: ${((Date.now() - at) / 1000).toFixed(0)} s after`, gone.length ? `GONE ${gone}` : 'all stand', DOCS.map((n) => now[n].title ?? '')); await wait(3000) }
    for (const n of DOCS) if (open[n] !== 'gone') { count[n][1]++; if (now[n] === 'gone') { count[n][0]++; log(`round ${round}: document ${n} (${WHAT[n]}) was closed; its typed words are ${words(round, n) ? 'in' : 'NOT in'} its file`) } }
    if (round < 3 || DOCS.some((n) => open[n] !== 'gone' && now[n] === 'gone')) desktop(`round-${round}-after.png`)
    ps("Get-Process wordpad -ErrorAction SilentlyContinue | Stop-Process -Force")
  }
  log('closed of opened', Object.fromEntries(DOCS.map((n) => [WHAT[n], `${count[n][0]} of ${count[n][1]}`])), 'typed words found elsewhere:', ps("Get-ChildItem $env:TEMP, $env:APPDATA, $env:LOCALAPPDATA -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.Extension -match 'rtf|wri|asd|tmp|bak' -and $_.Name -notmatch '^typed-' } | Select-String -SimpleMatch 'nobody saved' -List -ErrorAction SilentlyContinue | ForEach-Object { $_.Path }").trim() || 'none')
} catch (error) { failed = true; log('FAILED', String(error?.stack ?? error).slice(0, 700)) }
await Promise.race([app.close().catch(() => {}), wait(20000)]); process.exit(failed ? 1 : 0)
