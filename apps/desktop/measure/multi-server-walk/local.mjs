// The stops on this computer: the built app from source, the programs beside it, the stand-in model on this machine. Nothing real.
// usage: node local.mjs <folder of the built version> <claude|codex>   env: OUT, MODEL_LOG, CASES
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, statSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { copyFileSync } from 'node:fs'
import { whatEnds } from './ends.mjs'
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
console.log('KEY', JSON.stringify(made).slice(0, 260))
// Windows that a command opened for the person: programs with a window of their own.
const opened = () => { if (!win) return {}; try { return Object.fromEntries([...execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='wscript.exe'\" | ForEach-Object { $w = (Get-Process -Id $_.ProcessId -ErrorAction SilentlyContinue).MainWindowHandle; \"$($_.CommandLine) window=$w\" }"], { encoding: 'utf8' }).matchAll(/popup[.]vbs"? "?([\w.-]+)"?.*?window=(\d+)/g)].map(([, name, w]) => [`${name}${w === '0' ? '-without-window' : ''}`, 0])) } catch { return {} } }
const m = {
  ...(win ? { opens: (name) => provider === 'codex' ? [`Start-Process wscript -ArgumentList 'popup.vbs','${name}-start'`, `wscript popup.vbs ${name}-direct`] : [`start wscript popup.vbs ${name}-start`, `wscript popup.vbs ${name}-direct > /dev/null 2>&1 &`] } : {}),
  beats: () => { try { return { ...opened(), ...Object.fromEntries(readdirSync(join(cwd, 'beats')).filter((f) => !/\.(ended|stop)$/.test(f)).map((f) => { let ended = false; try { statSync(join(cwd, 'beats', f + '.ended')); ended = true } catch { /* it still goes on */ } return [f, ended ? 'ended' : Math.round((Date.now() - statSync(join(cwd, 'beats', f)).mtimeMs) / 1000)] })) } } catch { return {} } },
  end: (name) => writeFileSync(join(cwd, 'beats', `${name}.stop`), ''),
  asked: () => readFileSync(MODEL_LOG, 'utf8').split('\n'),
  tidy: () => { try { if (win) execFileSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | Where-Object { $_.Name -match 'node|wscript' -and $_.CommandLine -match 'beat[.]mjs|popup[.]vbs' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"]); else execFileSync('pkill', ['-f', 'beat.mjs']) } catch { /* none was left */ } },
  beat: (name, seconds) => `node beat.mjs ${name} ${seconds}`,
  // Left running by the shell itself, as with nohup.
  leave_: (name) => (win && provider === 'codex' ? `Start-Process -WindowStyle Hidden node -ArgumentList 'beat.mjs','${name}','900'` : `nohup node beat.mjs ${name} 900 > /dev/null 2>&1 < /dev/null &`),
}
let failed = false
try {
  const results = await whatEnds({ page, m, provider, connectionId: made.connection?.id, cwd, model: provider === 'claude' ? 'haiku' : 'gpt-6-luna', out: OUT, cases: (process.env.CASES ?? 'one-stop stop-now pause emergency-stop').split(' '), reopen: async (look) => {
    // Playwright waits for every program that still holds the app's output, so the app's own exit counts here.
    const from = Date.now(), gone = new Promise((r) => app.process().once('exit', () => r(`BroCrew was gone after ${((Date.now() - from) / 1000).toFixed(1)} s`)))
    void app.close().catch(() => {}); const how = await Promise.race([gone, new Promise((r) => setTimeout(() => r('BroCrew still ran 60 s after its quit'), 60000))])
    console.log('QUIT', provider, how); appendFileSync(join(OUT, `${provider}.log`), `quit: ${how}\n`); await new Promise((r) => setTimeout(r, 3000)); await look?.(); return launch() } })
  writeFileSync(join(OUT, `${provider}.json`), JSON.stringify(results, null, 1)); failed = Object.values(results).some((one) => one.error)
} catch (error) { failed = true; console.log('FAILED', String(error?.stack ?? error).slice(0, 800)); await page.screenshot({ path: join(OUT, `${provider}-failed.png`) }).catch(() => {}) }
m.tidy(); await Promise.race([app.close().catch(() => {}), new Promise((r) => setTimeout(r, 20000))]); process.exit(failed ? 1 : 0)
