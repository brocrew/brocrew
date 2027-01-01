// browser.mjs hook|last|finish <n>: the app never opens a real browser; the address it would open is kept in a file,
// and "finish" answers Codex's own local callback the way the sign-in page would, with made-up sign-in <n>.
import { existsSync, readFileSync } from 'node:fs'
const [, , step, n] = process.argv, F = `${process.env.OUT}/opened.txt`
if (step === 'hook') {
  const ws = new WebSocket((await (await fetch('http://127.0.0.1:9458/json/list')).json())[0].webSocketDebuggerUrl); await new Promise((r, j) => { ws.onopen = r; ws.onerror = j })
  const done = new Promise((r) => { ws.onmessage = ({ data }) => r(JSON.parse(data)) })
  ws.send(JSON.stringify({ id: 1, method: 'Runtime.evaluate', params: { includeCommandLineAPI: true, returnByValue: true, expression: `(()=>{const{shell}=require('electron'),fs=require('fs');shell.openExternal=async(u)=>{fs.appendFileSync(${JSON.stringify(F)},u+'\\n')};return 'hooked'})()` } }))
  console.log('browser opening', JSON.stringify((await done).result?.result?.value ?? 'NOT HOOKED')); ws.close()
} else {
  const all = existsSync(F) ? readFileSync(F, 'utf8').trim().split('\n') : [], url = all.filter((u) => u.includes('/oauth/authorize')).at(-1)
  console.log('sign-in pages the app asked to open:', all.length, url ? new URL(url).host : 'none')
  if (step === 'finish' && url) { const q = new URL(url).searchParams
    try { const r = await fetch(`${q.get('redirect_uri')}?code=code-made-up-${n}&state=${q.get('state')}`, { signal: AbortSignal.timeout(20000) }); console.log('callback answered', r.status) } catch (e) { console.log('callback could not be reached:', e.cause?.code ?? e.name) } }
}
