// What Codex and Claude Code end when they are stopped, by themselves in an ordinary terminal, without BroCrew. The stand-in model answers. A test aid.
// usage: node alone.mjs <claude|codex>   env: OUT, KIT (folder with node-pty and @xterm/headless), ROUNDS, WAYS
// Each round is one terminal: a shell, the program started in it with one message. rest: the answer is there. busy: a command still runs. waits: a command still waits for the document it opened.
import { createRequire } from 'node:module'
import { execFileSync, spawn } from 'node:child_process'
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, statSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
const [who] = process.argv.slice(2), MORE = process.env.MORE ? process.env.MORE + ' ' : '', { OUT, KIT, MODEL_LOG, ROUNDS = '1', WAYS = 'rest-quit rest-close rest-kill busy-quit busy-leave busy-close busy-kill busy-interrupt waits-quit waits-close waits-kill waits-interrupt' } = process.env
const need = createRequire(join(KIT, 'x.js')), pty = need('node-pty'), { Terminal } = need('@xterm/headless')
const win = process.platform === 'win32', claude = who === 'claude', wait = (ms) => new Promise((r) => setTimeout(r, ms))
mkdirSync(OUT, { recursive: true }); const log = (...x) => { const line = `${new Date().toISOString().slice(11, 19)} ${x.map((o) => (typeof o === 'string' ? o : JSON.stringify(o))).join(' ')}`; console.log('ALONE', who, line); appendFileSync(join(OUT, `${who}.log`), line + '\n') }
const cwd = realpathSync(mkdtempSync(join(tmpdir(), 'w-'))), beats = join(cwd, 'beats'); copyFileSync(new URL('./beat.mjs', import.meta.url), join(cwd, 'beat.mjs')); mkdirSync(beats)
const KEY = claude ? 'sk-ant-fictional-walk-not-a-real-key-0001' : 'sk-fictional-walk-not-a-real-key-0001'
// What a person has answered once already: the look, the trust in this folder, the key; and that commands may run.
if (claude) {
  mkdirSync(join(homedir(), '.claude'), { recursive: true })
  const file = join(homedir(), '.claude.json'), had = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}, trust = { hasTrustDialogAccepted: true, hasCompletedProjectOnboarding: true, projectOnboardingSeenCount: 9 }
  writeFileSync(file, JSON.stringify({ ...had, hasCompletedOnboarding: true, theme: 'dark', numStartups: 20, customApiKeyResponses: { approved: [KEY.slice(-20)], rejected: [] }, projects: { [cwd]: trust, [cwd.replaceAll('\\', '/')]: trust } }))
  writeFileSync(join(homedir(), '.claude', 'settings.json'), JSON.stringify({ permissions: { allow: ['Bash', 'PowerShell', 'Read'] } }))
} else {
  mkdirSync(join(homedir(), '.codex'), { recursive: true })
  writeFileSync(join(homedir(), '.codex', 'config.toml'), `openai_base_url = "http://127.0.0.1:8765/v1"\nmodel = "gpt-6-luna"\nmodel_reasoning_effort = "low"\napproval_policy = "never"\nsandbox_mode = "danger-full-access"\ncheck_for_update_on_startup = false\n[notice]\nhide_full_access_warning = true\n[projects.'${cwd}']\ntrust_level = "trusted"\n`)
  execFileSync(win ? 'codex.cmd' : 'codex', ['login', '--with-api-key'], { input: KEY, shell: win, stdio: ['pipe', 'ignore', 'inherit'] })
}
// The shell gets what a person's shell has: nothing that says it runs on a build machine.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CI|GITHUB_|RUNNER_|ACTIONS_|OUT|KIT|WAYS|ROUNDS|MORE|MODEL_LOG|NODE_OPTIONS)/.test(k)))
Object.assign(env, { TERM: 'xterm-256color' }, claude ? { ANTHROPIC_API_KEY: KEY, ANTHROPIC_BASE_URL: 'http://127.0.0.1:8765', DISABLE_AUTOUPDATER: '1', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' } : {})
const run = (file, args) => { try { return execFileSync(file, args, { encoding: 'utf8', timeout: 60000, windowsHide: true }) } catch (e) { return String(e.stdout ?? '') } }
/** Names and numbers only. */
const pidsOf = (name) => (win ? run('tasklist', ['/FO', 'CSV', '/NH', '/FI', `IMAGENAME eq ${name}.exe`]).split(/\r?\n/).map((l) => /^"[^"]+","(\d+)"/.exec(l)?.[1]) : run('ps', ['-axo', 'pid=,comm=']).split('\n').map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((m) => m && m[2].split('/').at(-1) === name).map((m) => m[1])).filter(Boolean).map(Number)
const doc = win ? 'wordpad' : 'TextEdit', app = win ? 'C:\\Program Files\\Windows NT\\Accessories\\wordpad.exe' : 'TextEdit', ext = win ? 'rtf' : 'txt'
const ps = (command) => (win && claude ? `powershell -NoProfile -Command "${command}"` : command)
const opens = (file) => (win ? ps(`Start-Process -FilePath '${app}' -ArgumentList '${file}'`) : `open -n -a TextEdit ${file}`)
const waits = (file) => (win ? ps(`Start-Process -Wait -FilePath '${app}' -ArgumentList '${file}'`) : `open -n -W -a TextEdit ${file}`)
const direct = (file) => (win ? (claude ? `'${app}' ${file}` : `& '${app}' ${file} | Out-Null`) : `/System/Applications/TextEdit.app/Contents/MacOS/TextEdit ${file}`)
const beating = (tag) => readdirSync(beats).filter((f) => f.startsWith(tag + '.') && !/\.(ended|stop)$/.test(f) && Date.now() - statSync(join(beats, f)).mtimeMs < 4000).map((f) => f.slice(tag.length + 1)).sort()
const total = {}; let failed = 0
for (let round = 1; round <= Number(ROUNDS); round++) for (const way of WAYS.split(' ')) {
  const [state, stop] = way.split('-'), tag = `${state}${stop}${round}`, name = (n) => `${tag}-${n}.${ext}`, docs = {}
  for (const n of ['opened', 'waited', 'direct', 'front']) writeFileSync(join(cwd, name(n)), win ? '{\\rtf1 Words of a person.}' : 'Words of a person.')
  // The documents come up one after another, in this order, each with a program of its own.
  const steps = [['opened', `run ${opens(name('opened'))}`], [null, `back node beat.mjs ${tag}.behind 900`]]
  if (state === 'rest') steps.push(['waited', `back ${waits(name('waited'))}`], ['direct', `back ${direct(name('direct'))}`])
  if (state === 'busy') steps.push([null, `run node beat.mjs ${tag}.front 900`])
  if (state === 'waits') steps.push(['front', `run ${waits(name('front'))}`])
  const order = steps.map((s) => s[0]).filter(Boolean), wantBeats = state === 'busy' ? 6 : 3, hadDocs = new Set(pidsOf(doc)), hadWho = new Set(pidsOf(who))
  const prompt = `Walk ${who}-${tag} DO64(${Buffer.from([...steps.map((s) => s[1]), 'say Finished.'].join(' ;; ')).toString('base64')})`
  const screen = new Terminal({ cols: 150, rows: 45, allowProposedApi: true, scrollback: 200 }), t = pty.spawn(win ? 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' : 'zsh', win ? ['-NoLogo'] : ['-il'], { name: 'xterm-256color', cols: 150, rows: 45, cwd, env })
  const piped = stop.startsWith('piped'); let child
  let open = true, shellGone = false; t.onData((d) => screen.write(d)); t.onExit(() => { shellGone = true }); screen.onData((d) => { if (open) t.write(d) })
  const shot = (label, lines = 14) => { const b = screen.buffer.active, all = []; for (let i = 0; i < b.length; i++) all.push(b.getLine(i)?.translateToString(true) ?? ''); const said = all.filter((l) => l.trim()); appendFileSync(join(OUT, `${who}-${tag}.screens.txt`), `\n=== ${label}\n${said.slice(-45).join('\n')}\n`); return said.slice(-lines).join('\n') }
  const keys = async (words) => { if (open && !shellGone) { t.write(words); await wait(400) } }
  try {
    if (piped) {
      child = spawn(win ? 'claude.exe' : 'claude', ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose', '--model', 'haiku', '--permission-mode', 'default'], { cwd, env, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }); child.stdout.on('data', (d) => appendFileSync(join(OUT, `${who}-${tag}.piped.txt`), d)); child.on('error', (e) => log(way, String(e)))
      child.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: prompt }] }, parent_tool_use_id: null, session_id: '' }) + '\n')
    } else { await wait(win ? 5000 : 2500); await keys(`${win ? `${who}${claude ? '' : '.cmd'}` : who} ${claude ? '--model haiku --permission-mode default ' : ''}${MORE}"${prompt}"`); await wait(700); await keys('\r') }
    const at0 = Date.now(); let main, asked = false
    const seen = () => { for (const p of pidsOf(doc)) if (!hadDocs.has(p) && !Object.values(docs).includes(p) && Object.keys(docs).length < order.length) docs[order[Object.keys(docs).length]] = p }
    while (Date.now() - at0 < 100000) {
      main ??= pidsOf(who).find((p) => !hadWho.has(p)); seen()
      if (Object.keys(docs).length === order.length && beating(tag).length >= wantBeats) break
      if (!asked && Date.now() - at0 > 45000) { asked = true; log(way, 'not there after 45 s, the screen says:\n' + shot('after 45 s', 30)) }
      await wait(700)
    }
    // At rest: the answer has really ended.
    const ended = () => readFileSync(MODEL_LOG, 'utf8').split('\n').some((l) => l.includes(`Walk ${who}-${tag} `) && l.includes('-> say Finished'))
    for (let n = 0; state === 'rest' && n < 60 && !ended(); n++) await wait(1000)
    const atRest = state === 'rest' ? ended() : undefined; await wait(4000)
    const before = { commands: beating(tag), docs: Object.keys(docs) }; shot('before the ending'); if (!claude && way === WAYS.split(' ')[0]) log('the shared background server:', run(win ? 'cmd' : 'codex', win ? ['/c', 'codex.cmd app-server daemon version'] : ['app-server', 'daemon', 'version']).trim().slice(0, 400) || 'none')
    if (before.commands.length < wantBeats || before.docs.length < order.length) { failed++; log(way, 'NOT READY', before, shot('not ready', 30)); throw new Error('not ready') }
    const running = () => pidsOf(who).includes(main), at = Date.now(); let presses = ''
    if ((stop === 'quit' || stop === 'leave') && (state === 'rest' || claude)) {
      if (state !== 'rest') { await keys('\x03'); await wait(2500); presses = 'ctrl-c, then ' }
      await keys(claude ? '/exit' : '/quit'); await wait(900); await keys('\r'); presses += claude ? '/exit' : '/quit'
      for (let n = 0; n < 3; n++) { await wait(3500); if (!running()) break; log(way, `after ${presses} it is still there and says:\n` + shot(`after ${presses}`, 22)); if (stop === 'leave' && n === 0) { await keys('\x1b[B'); presses += ' + second choice' } await keys('\r'); presses += ' + Enter' }
    } else if (stop === 'quit' || stop === 'leave') for (let n = 0; n < 6 && running(); n++) { await keys('\x03'); presses += ' ctrl-c'; await wait(700); const said = shot(`after${presses}`, 22); if (/Choose what happens|background (work|task)|still running|1\. /i.test(said)) { if (n === 0) log(way, 'it asks:\n' + said); const lines = said.split('\n').filter((l) => /^\W*\d\. /.test(l)), want = lines.findIndex((l) => (stop === 'leave' ? /background|keep|leave/i : /\d\. (Exit|Quit|Stop)/i).test(l)); if (want >= 0) { for (let d = 0; d < want; d++) await keys('\x1b[B'); await keys('\r'); presses += ` + "${lines[want].trim().slice(0, 40)}"`; await wait(3000) } } await wait(700); if (n === 3) log(way, 'after four ctrl-c it says:\n' + shot('after four', 22)) }
    else if (stop === 'pipedstop' || stop === 'pipedend') { // Claude's own requests: to stop each of its tasks, or to end the session because the program that drives it closes
      const file = join(OUT, `${who}-${tag}.piped.txt`), said = () => readFileSync(file, 'utf8').split('\n').flatMap((l) => { try { return [JSON.parse(l)] } catch { return [] } })
      const tasks = said().filter((o) => o.type === 'system' && o.subtype === 'task_started').map((o) => ({ id: o.task_id, behind: o.is_backgrounded })), ask = (id, request) => child.stdin.write(JSON.stringify({ request_id: id, type: 'control_request', request }) + '\n')
      if (stop === 'pipedstop') for (const one of tasks) ask(`stop-${one.id}`, { subtype: 'stop_task', task_id: one.id }); else ask('end-1', { subtype: 'end_session', reason: 'host_closing' })
      const seen = []; for (let n = 1; n <= 8; n++) { await wait(500); seen.push(beating(tag).length) }
      presses = `asked to ${stop === 'pipedstop' ? `stop ${tasks.filter((x) => x.behind).length} tasks behind and ${tasks.filter((x) => !x.behind).length} in front` : 'end the session'}; commands each half second ${seen.join(',')}; it answered ${said().filter((o) => o.type === 'control_response').map((o) => `${o.response?.subtype}${o.response?.error ? ' ' + o.response.error : ''}`).join(', ').slice(0, 200) || 'nothing'}`
    }
    else if (piped) { child.stdin.end(); presses = 'its input closed'; if (stop === 'pipedkill') { for (let n = 0; n < 20 && running(); n++) await wait(100); presses += running() ? ', ended from outside after 2 s' : ', gone by itself'; try { process.kill(main, 'SIGTERM') } catch {} } }
    else if (stop === 'interrupt') { await keys('\x1b'); presses = 'esc'; await wait(3000); log(way, 'after esc it says:\n' + shot('after esc', 12)) }
    else if (stop === 'close') { if (win) { open = false; t._agent._ptyNative.kill(t._agent._pty, false) } else { open = false; t.destroy() } presses = 'the window closed' }
    else { process.kill(main, 'SIGTERM'); presses = 'ended from outside' }
    let gone = null; while (Date.now() - at < 20000) { if (!running()) { gone = Date.now() - at; break } await wait(300) }
    const counts = []; for (const s of [5, 15, 30]) { while (Date.now() - at < s * 1000) await wait(200); counts.push(beating(tag).length) }
    const now = pidsOf(doc), left = beating(tag), stand = Object.fromEntries(order.map((n) => [n, now.includes(docs[n])])); shot('at the end')
    const mine = (total[way] ??= { rounds: 0, programGone: 0 }); mine.rounds++; if (gone !== null) mine.programGone++
    const add = (k, on) => { (mine[k] ??= [0, 0])[0] += on ? 1 : 0; mine[k][1]++ }
    log(way, `${who} programs left: ${pidsOf(who).filter((x) => !hadWho.has(x)).length}${atRest === undefined ? '' : `; the answer had ended: ${atRest}`}`); add('behind goes on', left.some((x) => x.startsWith('behind'))); if (state === 'busy') add('front goes on', left.some((x) => x.startsWith('front'))); for (const n of order) add(`document ${n} stays`, stand[n])
    log(way, `(${round}) ${presses.trim()}; program gone ${gone === null ? 'NO' : `after ${gone} ms`}; commands before ${before.commands.length}, after 5, 15, 30 s ${counts.join(', ')}: ${left.join(' ') || 'none'}; documents still there`, stand)
  } catch (error) { log(way, 'FAILED', String(error?.message ?? error).slice(0, 300)) }
  for (const n of ['behind', 'front']) writeFileSync(join(beats, `${tag}.${n}.stop`), '')
  for (const p of [...pidsOf(who).filter((x) => !hadWho.has(x)), ...pidsOf(doc).filter((x) => !hadDocs.has(x))]) try { process.kill(p, 'SIGKILL') } catch {}
  if (open && !shellGone) { open = false; try { if (win) t._agent._ptyNative.kill(t._agent._pty, false); else t.destroy() } catch {} }
  await wait(2500)
}
for (const [way, one] of Object.entries(total)) log('TOTAL', way, one)
process.exit(failed ? 1 : 0)
