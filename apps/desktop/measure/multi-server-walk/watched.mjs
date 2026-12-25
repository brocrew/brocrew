// What becomes of windows an agent opened for the person, on Windows: the built app from source, the programs beside it, the stand-in model on this machine. Nothing real.
// usage: node local.mjs <folder of the built version> <claude|codex>   env: OUT, MODEL_LOG, CASES
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyFileSync } from 'node:fs'
const [repo, provider] = process.argv.slice(2), { OUT, MODEL_LOG } = process.env; mkdirSync(OUT, { recursive: true })
const { _electron } = createRequire(join(repo, 'apps/desktop/package.json'))('playwright')
const root = realpathSync(mkdtempSync(join(tmpdir(), 'e-'))), data = join(root, 'data'), cwd = join(root, 'w'); mkdirSync(cwd); copyFileSync(new URL('./beat.mjs', import.meta.url), join(cwd, 'beat.mjs')); writeFileSync(join(cwd, 'popup.vbs'), 'MsgBox "Opened for the person", 0, WScript.Arguments(0)\r\n')
const mac = process.platform === 'darwin', win = process.platform === 'win32'
let app, page
const launch = async () => {
app = await _electron.launch({ args: [join(repo, 'apps/desktop'), `--user-data-dir=${data}`, '--use-mock-keychain', ...(mac || win ? ['--brobot-claude-code=installed'] : ['--no-sandbox'])], executablePath: join(repo, 'apps/desktop/node_modules/electron/dist', mac ? 'Electron.app/Contents/MacOS/Electron' : win ? 'electron.exe' : 'electron'), env: { ...process.env, BROCREW_SKIP_UPDATE_CHECK: '1' }, timeout: 90000 })
for (const from of ['stderr', 'stdout']) app.process()[from].on('data', (d) => appendFileSync(join(OUT, `${provider}.app.out`), d))
// The check of a new key asks the provider itself: answered here.
await app.evaluate(() => { const real = globalThis.fetch; globalThis.fetch = (u, o) => /api\.(anthropic|openai)\.com/.test(String(u?.url ?? u)) ? Promise.resolve(new Response('{"data":[]}', { status: 200, headers: { 'content-type': 'application/json' } })) : real(u, o) })
page = await app.firstWindow(); await page.waitForFunction(() => window.api?.runtime !== undefined, null, { timeout: 90000 }); await page.setViewportSize({ width: 1280, height: 860 }).catch(() => {}); await page.waitForTimeout(3000); return page
}
await launch()
const made = await page.evaluate(({ provider }) => window.api.runtime.addProviderConnection({ provider, kindId: `${provider}-api-key`, name: 'Walk key', fields: { key: provider === 'claude' ? 'sk-ant-fictional-walk-not-a-key' : 'sk-fictional-walk-not-a-key' } }).catch((e) => String(e)), { provider })
const conn = made.connection?.id
console.log('KEY', JSON.stringify(made).slice(0, 260))
// usage as local.mjs; env ROUNDS. Each round is a conversation: five windows opened in different ways, five more commands after each, then its program is closed.
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), log = (...x) => { const line = `${new Date().toISOString().slice(11, 19)} ${x.map((one) => (typeof one === 'string' ? one : JSON.stringify(one))).join(' ')}`; console.log('OPENED', provider, line); appendFileSync(join(OUT, `${provider}.log`), line + '\n') }
const api = (call, input) => page.evaluate(([call, input]) => window.api.runtime[call](input).then((x) => x ?? true, (e) => ({ no: String(e?.message ?? e).slice(0, 300) })), [call, input])
const ps = (command) => { try { return execFileSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', command], { encoding: 'utf8', timeout: 60000 }) } catch (e) { return 'FAILED ' + String(e.message).slice(0, 200) } }
/** Which windows of a round stand open: editors and documents by what they were opened with, folders by their place. */
const standing = (round) => { const said = ps("Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(notepad|wordpad|write|explorer)' } | ForEach-Object { $w = (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).MainWindowHandle; \"$($_.Name) $($_.ProcessId) from $($_.ParentProcessId) window=$w $($_.CommandLine)\" }; (New-Object -ComObject Shell.Application).Windows() | ForEach-Object { \"folder $($_.LocationURL)\" }"); return Object.fromEntries(['editor', 'direct', 'viacmd', 'document', 'folder'].map((kind) => [kind, said.split(/\r?\n/).filter((l) => l.includes(`${kind}-${round}`)).map((l) => l.replace(/ [A-Z]:\\.*|"[A-Z]:.*/, '').slice(0, 60)).join(' + ') || 'gone'])) }
// Watches every second which windows stand open, while the agent goes on. First the same commands without BroCrew.
const seen = {}, stamp = () => new Date().toISOString().slice(11, 23)
const list = () => Object.fromEntries(ps("Get-CimInstance Win32_Process | Where-Object { $_.Name -match '^(notepad|wscript)' } | ForEach-Object { \"$($_.ProcessId)|$($_.ParentProcessId)|$($_.CommandLine)\" }").split(/\r?\n/).filter((l) => /(plain|editor|direct|viacmd|popup|later)-/.test(l)).map((l) => { const [pid, parent, line] = l.split('|'); return [pid, `${/(plain|editor|direct|viacmd|popup|later)-[\w-]+/.exec(line)[0]} parent ${parent}`] }))
let watching = true
const watch = (async () => { while (watching) { const now = list(); for (const [pid, what] of Object.entries(now)) if (!(pid in seen)) { seen[pid] = what; log('OPENED', stamp(), pid, what) } for (const pid of Object.keys(seen)) if (!(pid in now) && !seen[pid].endsWith('gone')) { log('GONE', stamp(), pid, seen[pid]); seen[pid] += ' gone' } await wait(300) } })()
const say = (line) => execFileSync(line.startsWith('pwsh:') ? 'pwsh' : 'powershell', ['-NoProfile', '-Command', line.replace(/^pwsh:/, '')], { cwd, stdio: 'ignore', timeout: 30000 })
let failed = false
try {
  for (const n of ['plain-1', 'plain-2']) writeFileSync(join(cwd, `${n}.txt`), 'Words.\r\n'); say("pwsh:Start-Process notepad 'plain-1.txt'"); say('pwsh:notepad plain-2.txt'); await wait(12000); log('without BroCrew after 12 s', list())
  const kinds = { editor: (n) => `Start-Process notepad 'editor-${n}.txt'`, direct: (n) => `notepad direct-${n}.txt`, viacmd: (n) => `cmd /c start "" notepad viacmd-${n}.txt`, popup: (n) => `wscript popup.vbs popup-${n}` }
  let round = 0; for (const kind of Object.keys(kinds)) for (const after of [['wait 25'], ['run Get-Date', 'wait 4', 'run Get-Date', 'wait 4', 'run node --version', 'wait 4', 'run Get-Date', 'wait 10']]) {
    const n = `${++round}`; writeFileSync(join(cwd, `${kind}-${n}.txt`), 'Words.\r\n')
    const made = await api('createSession', { provider, connectionId: conn, cwd, approvalMode: 'auto', model: 'gpt-6-luna', reasoningEffort: 'low' }); if (!made.sessionId) throw new Error(JSON.stringify(made))
    log(`round ${n}: ${kind}, then ${after.length > 1 ? 'four more commands' : 'nothing more for 25 s'}`); await api('send', { sessionId: made.sessionId, text: `Walk ${provider}-watched-${n} DO64(${Buffer.from([`run ${kinds[kind](n)}`, ...after, 'say Done.'].join(' ;; ')).toString('base64')})` })
    const answered = () => readFileSync(MODEL_LOG, 'utf8').split('\n').some((l) => l.includes(`"marker":"${provider}-watched-${n}"`) && l.includes('"stage":"answer"')), from = Date.now(); while (Date.now() - from < 90000 && !answered()) await wait(1000)
    await wait(2500); log(`round ${n}: the turn is over`); await api('close', { sessionId: made.sessionId }); log(`round ${n}: its program was closed`); await wait(9000)
  }
  log('what still stands', list())
} catch (error) { failed = true; log('FAILED', String(error?.stack ?? error).slice(0, 700)) }
watching = false; await Promise.race([watch, wait(5000)])
await Promise.race([app.close().catch(() => {}), wait(20000)]); process.exit(failed ? 1 : 0)
