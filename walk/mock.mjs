// A stand-in model for Codex: "STEP <name>" makes it do exactly one thing, and it ends with "DONE <name>".
import { createServer } from 'node:http'
import { appendFileSync } from 'node:fs'
const [port, logFile, base] = process.argv.slice(2), win = process.platform === 'win32'
const note = (l) => appendFileSync(logFile, `${new Date().toISOString()} ${l}\n`)
const textOf = (i) => (Array.isArray(i.content) ? i.content : []).map((p) => p.text ?? '').join('')
const p = (n) => (win ? `${base}\\${n.replaceAll('/', '\\')}` : `${base}/${n}`)
const exec = (args) => `const r = await tools.exec_command(${JSON.stringify(args)}); text(typeof r === 'string' ? r : JSON.stringify(r))`
const patch = (t) => `const r = await tools.apply_patch(${JSON.stringify(t)}); text(typeof r === 'string' ? r : JSON.stringify(r))`
const further = { sandbox_permissions: 'require_escalated', justification: 'Outside the project.' }
const w = (f, t) => (win ? `Set-Content -Path '${f}' -Value '${t}'` : `echo ${t} > '${f}'`), rm = (f) => (win ? `Remove-Item '${f}'` : `rm '${f}'`), touch = (f) => (win ? `New-Item -ItemType File -Path '${f}'` : `touch '${f}'`)
const many = Array.from({ length: 40 }, (_, i) => `echo line ${i + 1} of the list`)
const steps = {
  'q-short': exec({ cmd: 'git commit --allow-empty -m "Shopping list"', ...further, prefix_rule: ['git', 'commit'] }),
  'q-long': exec({ cmd: many.join(win ? '; ' : ' && ') + (win ? '; ' : ' && ') + w(p('other/a.txt'), 'changed'), ...further }),
  'q-file': patch(`*** Begin Patch\n*** Add File: ${p('other/shopping-list.md')}\n+# Pancakes for four\n+- 300 g flour\n+- 4 eggs\n*** End Patch\n`),
  'rule': exec({ cmd: 'git commit --allow-empty -m "rule"', ...further, prefix_rule: ['git', 'commit'] }),
  'rule-again': exec({ cmd: 'git commit --allow-empty -m "rule-again"', ...further, prefix_rule: ['git', 'commit'] }),
  'removed-still-open': exec({ cmd: 'git commit --allow-empty -m "removed-still-open"', ...further, prefix_rule: ['git', 'commit'] }),
  'removed-restarted': exec({ cmd: 'git commit --allow-empty -m "removed-restarted"', ...further, prefix_rule: ['git', 'commit'] }),
  'removed-new-conversation': exec({ cmd: 'git commit --allow-empty -m "removed-new-conversation"', ...further, prefix_rule: ['git', 'commit'] }),
  'removed-later': exec({ cmd: 'git commit --allow-empty -m "removed-later"', ...further, prefix_rule: ['git', 'commit'] }),
  'change-in-project': exec({ cmd: w('keep.txt', 'changed') }), 'delete-in-project': exec({ cmd: rm('gone.txt') }), 'delete-folder-in-project': exec({ cmd: win ? 'Remove-Item -Recurse -Force sub' : 'rm -rf sub' }),
  'patch-in-project': patch(`*** Begin Patch\n*** Update File: ${p('project/code.txt')}\n@@\n-one\n+two\n*** End Patch\n`),
  'run-script': exec({ cmd: win ? '.\\run.ps1' : './run.sh' }), 'run-script-that-writes-outside': exec({ cmd: win ? '.\\outside.ps1' : './outside.sh' }), 'only-look': exec({ cmd: win ? 'Get-ChildItem' : 'ls' }),
  'commit-in-project': exec({ cmd: 'git add -A; git commit -m work' }),
  'read-outside': exec({ cmd: win ? `Get-Content '${p('other/a.txt')}'` : `cat '${p('other/a.txt')}'` }), 'change-outside': exec({ cmd: w(p('other/a.txt'), 'changed') }), 'delete-outside': exec({ cmd: rm(p('other/b.txt')) }),
  'patch-outside': patch(`*** Begin Patch\n*** Add File: ${p('other/new.txt')}\n+new\n*** End Patch\n`),
  'temp-folder': exec({ cmd: win ? w('$env:TEMP\\ask-temp.txt', 'x').replaceAll("'$env:TEMP\\ask-temp.txt'", '"$env:TEMP\\ask-temp.txt"') : 'echo x > /tmp/ask-tmp.txt; echo x > "$TMPDIR/ask-tmpdir.txt"; ls /tmp/ask-tmp.txt "$TMPDIR/ask-tmpdir.txt"' }), 'internet': exec({ cmd: `${win ? 'curl.exe' : 'curl'} -sS -m 8 -o ${win ? 'NUL' : '/dev/null'} -w '%{http_code}' https://example.com` }),
  'asks-to-go-further-declined': exec({ cmd: w(p('other/a.txt'), 'changed'), ...further }),
  'always-1': exec({ cmd: touch(p('other/one.txt')), ...further }), 'always-1-again': exec({ cmd: touch(p('other/one.txt')), ...further }), 'always-1-other-file': exec({ cmd: touch(p('other/two.txt')), ...further }),
  'always-1-longer': exec({ cmd: win ? `${touch(p('other/one.txt'))}; ${touch(p('other/three.txt'))}` : `${touch(p('other/one.txt'))} '${p('other/three.txt')}'`, ...further }), 'always-1-not-asking': exec({ cmd: touch(p('other/one.txt')) }),
  'wide-prefix': exec({ cmd: touch(p('other/four.txt')), ...further, prefix_rule: win ? ['New-Item'] : ['touch'] }), 'wide-prefix-other-file': exec({ cmd: touch(p('other/five.txt')), ...further }), 'wide-prefix-delete': exec({ cmd: rm(p('other/c.txt')), ...further }),
  'shell-prefix': exec({ cmd: rm(p('other/d.txt')), ...further, prefix_rule: win ? ['pwsh.exe'] : ['bash', '-lc'] }), 'shell-prefix-other': exec({ cmd: rm(p('other/e.txt')), ...further }),
}
const bash = (command) => ['Bash', { command, description: 'A step' }], nodeRun = (f) => bash(`node -e "require('fs').writeFileSync('${f}','x')"`)
const claude = {
  'q-short': bash('git commit --allow-empty -m "Shopping list"'), 'q-long': bash(many.join('\n') + `\necho changed > '${p('other/a.txt').replaceAll('\\', '/')}'`),
  'q-file': ['Write', { file_path: p('project/shopping-list.md'), content: '# Pancakes for four\n- 300 g flour\n- 4 eggs\n' }], 'q-read': ['Read', { file_path: p('other/a.txt') }], 'q-web': ['WebFetch', { url: 'https://example.com/recipes/pancakes', prompt: 'How much flour?' }],
  'rule': bash('git commit --allow-empty -m "rule"'),
  'rule-again': bash('git commit --allow-empty -m "rule-again"'),
  'removed-still-open': bash('git commit --allow-empty -m "removed-still-open"'),
  'removed-restarted': bash('git commit --allow-empty -m "removed-restarted"'),
  'removed-new-conversation': bash('git commit --allow-empty -m "removed-new-conversation"'),
  'removed-later': bash('git commit --allow-empty -m "removed-later"'),
  look: bash('ls'), 'read-in-project': ['Read', { file_path: p('project/keep.txt') }], 'new-file-in-project': ['Write', { file_path: p('project/new.txt'), content: 'new\n' }], 'change-in-project': bash('echo changed > keep.txt'), 'delete-in-project': bash('rm gone.txt'), 'delete-folder-in-project': bash('rm -rf sub'),
  'run-script': bash('./run.sh'), 'commit-in-project': bash('git add -A && git commit -m work'), 'read-outside': ['Read', { file_path: p('other/a.txt') }], 'cat-outside': bash(`cat '${p('other/a.txt').replaceAll('\\', '/')}'`), 'new-file-outside': ['Write', { file_path: p('other/new.txt'), content: 'new\n' }], 'change-outside': bash(`echo changed > '${p('other/a.txt').replaceAll('\\', '/')}'`), internet: bash('curl -sS -m 8 https://example.com'),
  'script-always': bash('./run.sh'), 'script-again': bash('./run.sh'), 'script-with-words': bash('./run.sh now'), 'other-script': bash('./outside.sh'),
  'commit-always': bash('git commit --allow-empty -m one'), 'commit-other': bash('git commit --allow-empty -m two'), 'git-reset': bash('git reset --hard HEAD'),
  'shell-always': bash("bash -c 'touch a1.txt'"), 'shell-other': bash("bash -c 'touch a2.txt'"), 'python-always': nodeRun('n1.txt'), 'python-other': nodeRun('n2.txt'),
  'file-always': ['Write', { file_path: p('project/w1.txt'), content: 'x' }], 'file-other': ['Write', { file_path: p('project/w2.txt'), content: 'x' }], 'file-outside': ['Write', { file_path: p('other/w3.txt'), content: 'x' }],
}
function answerClaude(asked, res) {
  const id = `msg_${++n}_${Date.now()}`, all = asked.messages ?? []
  const parts = (m) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content ?? [])
  let at = -1, step; all.forEach((m, i) => { if (m.role === 'user') for (const x of parts(m)) { const s = x.type === 'text' && /STEP ([a-z0-9-]+)/.exec(x.text)?.[1]; if (s) { step = s; at = i } } })
  const outs = all.slice(at + 1).filter((m) => m.role === 'user').flatMap(parts).filter((x) => x.type === 'tool_result').map((x) => (typeof x.content === 'string' ? x.content : (x.content ?? []).map((y) => y.text ?? '').join(' ')) || '(empty)')
  const todo = (asked.tools ?? []).length && !outs.length ? claude[step] : undefined
  if (claude[step] && outs.length) done[step] = outs.at(-1).slice(0, 600)
  note(`claude ${n} (${asked.model}) step ${step} tools ${(asked.tools ?? []).length} outs ${JSON.stringify(outs.at(-1)?.slice(0, 900) ?? null)}`)
  if (n < 4) appendFileSync(`${logFile}.claude.jsonl`, JSON.stringify(asked) + '\n')
  const block = todo ? { type: 'tool_use', id: `toolu_${n}_${Date.now()}`, name: todo[0], input: todo[1] } : { type: 'text', text: `DONE ${step ?? 'hello'}` }, stop = todo ? 'tool_use' : 'end_turn', usage = { input_tokens: 10, output_tokens: 10 }
  if (!asked.stream) return res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ id, type: 'message', role: 'assistant', model: asked.model, content: [block], stop_reason: stop, stop_sequence: null, usage }))
  const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
  res.writeHead(200, { 'content-type': 'text/event-stream' }); send({ type: 'message_start', message: { id, type: 'message', role: 'assistant', model: asked.model, content: [], stop_reason: null, stop_sequence: null, usage } })
  send({ type: 'content_block_start', index: 0, content_block: todo ? { ...block, input: {} } : { type: 'text', text: '' } }); send({ type: 'content_block_delta', index: 0, delta: todo ? { type: 'input_json_delta', partial_json: JSON.stringify(todo[1]) } : { type: 'text_delta', text: block.text } }); send({ type: 'content_block_stop', index: 0 })
  send({ type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage }); send({ type: 'message_stop' }); res.end()
}
let n = 0; const done = {}
createServer((req, res) => {
  let body = ''
  req.on('data', (c) => (body += c)); req.on('end', () => {
    if (req.url === '/done') return res.end(JSON.stringify(done))
    if (req.url.includes('/count_tokens')) return res.writeHead(200, { 'content-type': 'application/json' }).end('{"input_tokens":10}')
    if (req.method === 'POST' && req.url.includes('/v1/messages')) return answerClaude(JSON.parse(body || '{}'), res)
    if (req.method !== 'POST' || !req.url.endsWith('/responses')) { note(`${req.method} ${req.url} -> 404`); return res.writeHead(404).end() }
    const asked = JSON.parse(body), input = asked.input ?? [], id = `r_${++n}_${Date.now()}`
    if (n === 1) appendFileSync(`${logFile}.request.json`, body)
    const users = input.map((i, at) => [i, at]).filter(([i]) => i.type === 'message' && i.role === 'user' && /STEP [a-z0-9-]+/.test(textOf(i)))
    const [last, at] = users.at(-1) ?? [{}, -1], step = /STEP ([a-z0-9-]+)/.exec(textOf(last))?.[1], outs = input.slice(at + 1).filter((i) => /_call_output$/.test(i.type)).map((i) => (typeof i.output === 'string' ? i.output : JSON.stringify(i.output)))
    const run = steps[step], next = run && !outs.length ? { run } : { say: `DONE ${step ?? 'hello'}` }
    if (run && outs.length) done[step] = outs.at(-1).slice(0, 600)
    note(`turn ${n} step ${step} outs ${JSON.stringify(outs.at(-1)?.slice(0, 900) ?? null)}`)
    const send = (e) => res.write(`event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`)
    res.writeHead(200, { 'content-type': 'text/event-stream' }); send({ type: 'response.created', response: { id } })
    send({ type: 'response.output_item.done', item: next.run ? { type: 'custom_tool_call', id: `c_${n}`, call_id: `call_${n}`, name: 'exec', input: next.run } : { type: 'message', role: 'assistant', id: `m_${n}`, content: [{ type: 'output_text', text: next.say }] } })
    send({ type: 'response.completed', response: { id, usage: { input_tokens: 900, input_tokens_details: null, output_tokens: 40, output_tokens_details: null, total_tokens: 940 } } }); res.end()
  })
}).listen(Number(port), '127.0.0.1', () => note(`listening ${port}`))
