// What each stop really ends: six conversations with work that writes a beat every second, a stop, then which beats go on. A test aid, nothing real.
// The machine the agents run on is behind `m`: beats() -> { name: age in seconds }, asked() -> lines the stand-in model logged, tidy(), and for a server goes() and comes().
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
export const BEAT = `#!/bin/bash
mkdir -p beats; i=0; while [ "$i" -lt "\${2:-900}" ] && [ ! -e "beats/$1.stop" ]; do date +%s > "beats/$1"; sleep 1; i=$((i+1)); done; echo ended > "beats/$1.ended"
`
export async function whatEnds({ page, m, provider, connectionId, cwd, model, out, cases, reopen }) {
  let window = page
  const wait = (ms) => new Promise((r) => setTimeout(r, ms)), t0 = Date.now()
  const log = (...said) => { const line = `${new Date().toISOString().slice(11, 19)} ${String(Math.round((Date.now() - t0) / 1000)).padStart(5)}s ${said.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`; console.log('ENDS', provider, line); appendFileSync(join(out, `${provider}.log`), line + '\n') }
  const api = (call, input) => window.evaluate(([call, input]) => window.api.runtime[call](input).then((x) => ({ ok: x ?? true }), (e) => ({ no: String(e?.message ?? e).slice(0, 300) })), [call, input])
  const press = (sel) => window.evaluate((sel) => { const e = [...document.querySelectorAll(sel)].find((x) => x.offsetParent) ?? document.querySelector(sel); if (!e) return 'none'; if (e.disabled) return 'disabled'; e.click(); return 'ok' }, sel)
  const shot = (name) => window.screenshot({ path: join(out, `${provider}-${name}.png`) }).catch(() => {})
  const words = async () => (await window.locator('[data-cy=transcript]').first().innerText({ timeout: 5000 }).catch(() => '')).replace(/DO64\([^)]*\)/g, 'DO64(…)').replace(/\s+/g, ' ').trim().slice(-330)
  const script = (tag, steps) => `Walk ${tag} DO64(${Buffer.from(steps.join(' ;; ')).toString('base64')})`
  const open = async (id) => { await press('[data-cy=new-conversation]'); await wait(700); let did = await press(`[data-cy="open-session-${id}"]`); if (did === 'none') did = await press(`[data-cy="recent-conversation-${id}"]`); await wait(1200); return did }
  const alive = async (tag) => Object.fromEntries(Object.entries(await m.beats()).filter(([name]) => name.startsWith(tag + '.')).map(([name, age]) => [name.slice(tag.length + 1), age === 'ended' ? 'done' : age <= 5 ? 'goes on' : `quiet ${age}s`]))
  const own = `perl -e 'use POSIX; exit if fork; POSIX::setsid(); exec @ARGV' bash beat.sh`
  const within = (asked) => Promise.race([asked, wait(6000).then(() => 'no answer in 6 s')])
  const results = {}
  const begin = async (tag, steps) => {
    const made = await api('createSession', { provider, connectionId, cwd, approvalMode: 'auto', model, ...(provider === 'codex' ? { reasoningEffort: 'low' } : {}) }), id = made.ok?.sessionId
    if (!id) throw new Error(`no conversation: ${JSON.stringify(made)}`)
    const sent = await api('send', { sessionId: id, text: script(tag, steps) }); if (sent.no) log('send', tag, sent); return id
  }
  for (const label of cases) {
    const [stop, away] = label.split('/'), tag = `${provider}-${label.replace('/', '-')}`, one = { }
    results[label] = one; log('== ', label)
    try {
      const due = new Date(Date.now() + 100000).toISOString(), ids = {}
      const b = (name, seconds = 900) => (m.beat ? m.beat(`${tag}.${name}`, seconds) : `bash beat.sh ${tag}.${name} ${seconds}`)
      ids.turn = await begin(`${tag}-turn`, [`back ${b('turn-background')}`, `run ${b('turn-command')}`, 'say The turn is done.'])
      ids.rest = await begin(`${tag}-rest`, [`back ${b('rest-background')}`, `run ${m.leave_ ? m.leave_(`${tag}.rest-nohup`) : `nohup ${b('rest-nohup')} > /dev/null 2>&1 < /dev/null &`}`, `run ${m.beat ? `${b('rest-own')} own` : `${own} ${tag}.rest-own 900 > /dev/null 2>&1 < /dev/null`}`, ...(m.opens?.(`${tag}.rest-opened`) ?? []).map((one) => `run ${one}`), 'say At rest.'])
      ids.soon = await begin(`${tag}-soon`, [`back ${b('soon-background')}`, 'say It ends soon.'])
      ids.helper = await begin(`${tag}-helper`, [`helper ${script(`${tag}-child`, [`run ${b('helper-command')}`, 'say The helper is done.'])}`, 'say The helper works.'])
      ids.giver = await begin(`${tag}-giver`, [`call give_work ${JSON.stringify({ to: 'new', profile: 'brobot', title: `Given ${label}`, conversation_title: `Given ${label}`, brief: `[case:${tag}-given] ${script(`${tag}-given`, [`run ${b('given-command')}`, 'say Given work is done.'])}`, definition_of_done: 'It beat.', folder: cwd, connectionId, model })}`, 'say Given.'])
      ids.plan = await begin(`${tag}-plan`, [`call schedule_work ${JSON.stringify({ kind: 'work', to: 'this-conversation', title: `Due ${label}`, text: `The time has come. ${script(`${tag}-due`, [`run ${b('due-command', 20)}`, 'say Due work is done.'])}`, at: due })}`, 'say Planned.'])
      const want = ['turn-background', 'turn-command', 'rest-background', 'rest-nohup', 'rest-own', 'soon-background', 'given-command']
      const from = Date.now(); while (Date.now() - from < 70000) { const now = await alive(tag); if (want.every((name) => now[name] === 'goes on')) break; await wait(1500) }
      await wait(4000); one.before = await alive(tag); log('before', one.before)
      if (stop === 'one-stop') {
        one.canStop = {}
        for (const which of ['rest', 'helper', 'giver']) { await open(ids[which]); one.canStop[which] = await window.evaluate(() => [...document.querySelectorAll('[data-cy=interrupt-session]')].some((e) => e.checkVisibility())) }
        await open(ids.turn); await shot(`${label.replace('/', '-')}-0-before`)
      } else await open(ids.rest)
      if (away) { one.went = await m.goes(); await wait(/^just|atonce/.test(away) ? 2000 : 25000) }
      if (away === 'reopened') { window = await reopen(); await wait(5000); await open(stop === 'one-stop' ? ids.turn : ids.rest) }
      const at = Date.now(), pressedAt = new Date().toISOString(); one.pressedAt = pressedAt.slice(11, 19)
      if (stop === 'one-stop') one.pressed = [await press('[data-cy=interrupt-session]')]
      else if (stop === 'archive') { one.pressed = []; for (const which of Object.keys(ids)) { await open(ids[which]); one.pressed.push(await press('[data-cy=archive-conversation]')); await wait(400) } }
      else if (stop === 'close') { one.pressed = []; for (const id of Object.values(ids)) one.pressed.push(await api('close', { sessionId: id })) }
      else if (stop === 'quit') { window = await reopen(async () => { for (const s of [5, 20, 40]) { await wait(s === 5 ? 5000 : 17000); one[`closed${s}`] = await alive(tag); log(`BroCrew closed, about ${s} s`, one[`closed${s}`]) } }); await wait(5000); one.pressed = ['BroCrew was quit and opened again'] }
      else { if (stop !== 'pause') { await press('[data-cy=pause-more]'); await wait(500) } const first = await press(`[data-cy=${stop}]`); await wait(600); if (stop !== 'pause') await shot(`${label.replace('/', '-')}-1-menu`); one.pressed = [first, await press(`[data-cy=${stop}]`)] }
      if (away === 'justcut' && stop !== 'pause') { // what the button and the strip say, from the press on
        one.button = []; for (const until = Date.now() + 14000; Date.now() < until; await wait(100)) { const now = await window.evaluate(() => [document.querySelector('[data-cy=pause]')?.innerText.trim(), document.querySelector('[data-cy=paused-strip]')?.innerText.replace(/\s+/g, ' ').trim() ?? '', [...document.querySelectorAll('main .liveness')].map((e) => e.textContent.trim()).join(' ')].join(' | ')); if (one.button.at(-1)?.[1] !== now) { one.button.push([((Date.now() - at) / 1000).toFixed(1), now]); await shot(`${label.replace('/', '-')}-button-${one.button.length}`) } }
        log('the button', one.button)
      }
      log('pressed', one.pressed); if (away === 'quit-atonce') { window = await reopen(); await wait(4000); await open(ids.rest); log('quit at once and opened again') } const since = () => Math.round((Date.now() - at) / 1000)
      for (const s of [5, 20, 45]) { if (s === 45) { while (since() < 25) await wait(200); if (!away) await m.end(`${tag}.soon-background`); one.itsCommandEnded = new Date().toISOString().slice(11, 19); log('its command in the background was let end') }; while (since() < s) await wait(300); one[`after${s}`] = await alive(tag); log(`after ${s} s`, one[`after${s}`]) }
      const header = () => window.evaluate(() => [...document.querySelectorAll('main *')].filter((e) => e.children.length === 0 && e.checkVisibility() && /^(Idle|Active|Stop requested|Disconnected\.?|Working.*)$/i.test(e.textContent.trim())).map((e) => e.textContent.trim()).join(' | '))
      for (const which of ['turn', 'rest']) { await open(ids[which]); one[`header-${which}`] = await header(); one[`says-${which}`] = await words(); log('header', which, one[`header-${which}`]); await shot(`${label.replace('/', '-')}-2-${which}`) }
      if (/^just/.test(away ?? '')) while (since() < 130) await wait(500) // longer than the connection survives by itself, which is about a minute
      const news = script(`${tag}-new`, [`back ${b('rest-new-background')}`, `run ${b('rest-new-command')}`, 'say The new work is done.'])
      if (/^quit/.test(away ?? '')) {
        if (away === 'quit-written') { // after the stop, while its server is away and everything is paused
          one.wrote = await within(api('queueMessage', { sessionId: ids.rest, text: news })); log('written', one.wrote); await shot(`${label.replace('/', '-')}-2-rest-written`)
        }
        if (away !== 'quit-atonce') { window = await reopen(); await wait(5000); log('quit and opened again') }
        for (const which of ['turn', 'rest']) { await open(ids[which]); one[`header-opened-${which}`] = await header(); log('header, opened again', which, one[`header-opened-${which}`]); await shot(`${label.replace('/', '-')}-2-${which}-opened`) }
      }
      if (away) { one.backAfter = since(); one.came = await m.comes(away === 'justlost'); const back = Date.now(); while (Date.now() - back < 60000) await wait(1000); one.back60 = await alive(tag); log('back for 60 s', one.back60); for (const which of ['turn', 'rest']) { await open(ids[which]); one[`header-back-${which}`] = await header(); one[`says-back-${which}`] = await words(); log('header once back', which, one[`header-back-${which}`]) } }
      if (away === 'quit-written') { // its server goes away once more, and BroCrew is opened again: the new work is nobody's to end
        await open(ids.rest); one.resumedThen = await press('[data-cy=resume]'); await wait(1500); one.wentOn = await within(api('send', { sessionId: ids.rest, text: news })); await wait(20000); one.new20 = await alive(tag); log('resumed, and the person writes', one.resumedThen, one.wentOn, one.new20)
        one.wentAgain = await m.goes(); await wait(25000); window = await reopen(); await wait(5000); await open(ids.rest); one['header-again-rest'] = await header(); one.cameAgain = await m.comes(); await wait(45000); one.again45 = await alive(tag); one['header-again-back-rest'] = await header(); log('away, opened and back once more', one.again45, one['header-again-rest'], one['header-again-back-rest']); await shot(`${label.replace('/', '-')}-3-rest-again`)
      }
      if (m.other) { one.other = await m.other(); log('the other BroCrew', one.other) }
      while (since() < 95) await wait(500) // the command that ends by itself has ended, the planned work was due
      one.ninetyFive = await alive(tag); one.newRequests = (await m.asked()).filter((l) => l > pressedAt && /WALK_RECEIPT .*"stage":"started"|NOTICE/.test(l)).map((l) => l.slice(11, 19) + ' ' + (/"marker":"([^"]*)"/.exec(l)?.[1] ?? l.slice(25, 260))); log('95 s', one.ninetyFive, 'asked since', one.newRequests)
      if (!['one-stop', 'archive', 'quit', 'close'].includes(stop)) { const then = new Date().toISOString(); one.resumed = await press('[data-cy=resume]'); await wait(25000); one.afterResume = await alive(tag); one.requestsAfterResume = (await m.asked()).filter((l) => l > then && /WALK_RECEIPT .*"stage":"started"|NOTICE/.test(l)).map((l) => l.slice(11, 19) + ' ' + (/"marker":"([^"]*)"/.exec(l)?.[1] ?? l.slice(25, 260))); log('resumed', one.resumed, one.afterResume, one.requestsAfterResume); await open(ids.rest); one['says-rest-resumed'] = await words(); await shot(`${label.replace('/', '-')}-3-resumed`) }
      for (const id of Object.values(ids)) await api('close', { sessionId: id })
      await wait(8000); one.afterClose = await alive(tag); log('each closed', one.afterClose)
    } catch (error) { one.error = String(error?.stack ?? error).slice(0, 500); log('FAILED', one.error); await shot(`${label.replace('/', '-')}-failed`) }
    await m.tidy(); await wait(2000)
  }
  return results
}
