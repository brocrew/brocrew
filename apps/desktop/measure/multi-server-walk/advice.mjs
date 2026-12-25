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
// The advice for people, walked: the agent opened a document (WordPad) and a page (Edge, not open before). The person closes that program completely, opens the same file from its folder, and the conversation is closed.
// Even rounds: the advice. Odd rounds: the programs are left open, and the person opens a page of their own beside the agent's.
const pad = 'C:\\Program Files\\Windows NT\\Accessories\\wordpad.exe', edge = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
/** Main processes only: a browser's helpers carry --type=. */
const all = () => ps("$all = Get-CimInstance Win32_Process; $all | Where-Object { $_.Name -match '^(wordpad|msedge)[.]exe$' -and $_.CommandLine -notmatch '--type=' } | ForEach-Object { $q = $_.ParentProcessId; $parent = $all | Where-Object ProcessId -eq $q; $p = Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue; \"$($_.ProcessId)|$($_.Name)|$(if ($parent) { $parent.Name } else { 'one that is gone' })|$($p.MainWindowTitle)|$($_.CommandLine)\" }").split(/\r?\n/).filter(Boolean).map((l) => l.split('|'))
const said = (rows) => rows.map((r) => `${r[1]} ${r[0]} under ${r[2]} "${r[3]}"`), explore = (file) => { try { execFileSync('explorer.exe', [join(cwd, file)]) } catch { /* explorer always answers 1 */ } }
// As with the X of each window; what still runs 8 s later is said.
const closeAll = () => ps("Get-Process wordpad, msedge -ErrorAction SilentlyContinue | Where-Object MainWindowTitle | ForEach-Object { [void]$_.CloseMainWindow() }")
const desktop = (name) => { try { execFileSync('powershell', ['-NoProfile', '-Command', `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [Windows.Forms.Screen]::PrimaryScreen.Bounds; $i = New-Object Drawing.Bitmap $b.Width, $b.Height; [Drawing.Graphics]::FromImage($i).CopyFromScreen(0, 0, 0, 0, $i.Size); $i.Save('${join(OUT, name)}')`], { stdio: 'ignore', timeout: 30000 }) } catch { /* only a picture */ } }
let failed = false; const total = {}; const count = (what, stayed) => { (total[what] ??= [0, 0])[1]++; if (!stayed) total[what][0]++ }
try {
  for (let round = 1; round <= Number(process.env.ROUNDS ?? 12); round++) {
    const advice = round % 2 === 0, doc = `advice-${round}.rtf`, page_ = `agents-page-${round}.html`, own = `own-page-${round}.html`
    writeFileSync(join(cwd, doc), '{\\rtf1 Words of a person.}'); writeFileSync(join(cwd, page_), `<title>agents-page-${round}</title><textarea>words</textarea>`); writeFileSync(join(cwd, own), `<title>own-page-${round}</title><textarea>words</textarea>`)
    const made = await api('createSession', { provider, connectionId: conn, cwd, approvalMode: 'auto', model: 'gpt-6-luna', reasoningEffort: 'low' }); if (!made.sessionId) throw new Error(JSON.stringify(made))
    const more = ['Get-Date', 'node -e "setTimeout(() => {}, 1200)"', 'Get-ChildItem', 'node --version', 'Write-Output done']
    const steps = [`& '${pad}' ${doc}`, `Start-Process '${edge}' '--no-first-run ${join(cwd, page_)}'`].flatMap((one) => [`run ${one}`, ...more.map((x) => `run ${x}`)])
    await api('send', { sessionId: made.sessionId, text: `Walk ${provider}-advice-${round} DO64(${Buffer.from([...steps, 'say Done.'].join(' ;; ')).toString('base64')})` })
    const from = Date.now(); while (Date.now() - from < 240000 && !readFileSync(MODEL_LOG, 'utf8').split('\n').some((l) => l.includes(`"marker":"${provider}-advice-${round}"`) && l.includes('"stage":"answer"'))) await wait(1500)
    await wait(3000); log(`round ${round} (${advice ? 'the advice' : 'left open'}): opened by the agent`, said(all()))
    if (advice) { closeAll(); await wait(8000); log(`round ${round}: closed by the person, still running`, said(all())); explore(doc); explore(page_) } else explore(own)
    await wait(7000); const before = all(); log(`round ${round}: before the conversation is closed`, said(before)); if (round < 3) desktop(`advice-${round}-before.png`)
    await api('close', { sessionId: made.sessionId }); await wait(14000); const after = all(), stays = (r) => after.some((x) => x[0] === r[0]); log(`round ${round}: 14 s after`, said(after)); if (round < 3 || before.some((r) => !stays(r))) desktop(`advice-${round}-after.png`)
    for (const r of before) count(`${advice ? 'the advice' : 'left open'}: ${r[1]}`, stays(r))
    ps('Get-Process wordpad, msedge -ErrorAction SilentlyContinue | Stop-Process -Force'); await wait(2000)
  }
} catch (error) { failed = true; log('FAILED', String(error?.stack ?? error).slice(0, 700)) }
log('closed of open', Object.fromEntries(Object.entries(total).map(([k, [a, b]]) => [k, `${a} of ${b}`])))
await Promise.race([app.close().catch(() => {}), wait(20000)]); process.exit(failed ? 1 : 0)
