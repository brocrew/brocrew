// A line between BroCrew's ssh and the made-up servers, that can be slow and can break at an exact byte. A test aid, not product code.
// usage: node relay.mjs <control port>; POST /add {where, listen, port}; POST /set {where, up?, rate?, delay?, cut?}; GET /state
// cut: { direction?: 'upload' | 'download', at: bytes on one connection, mode: 'noticed' | 'silent' | 'mute' }. 'mute' lets everything from the server through and nothing back.
import { createServer as http } from 'node:http'
import { createServer, connect } from 'node:net'
const lines = new Map()
const bind = process.argv[3] ?? '0.0.0.0'
let ids = 0
/** One way of a line: strictly in order, each part later by the delay and, from the server, no faster than the rate. */
function queue(line, pass, slow) {
  const parts = []
  let free = 0, timer = null
  const go = () => { timer = null; while (parts.length && parts[0].at <= Date.now()) pass(parts.shift().part); if (parts.length) timer = setTimeout(go, Math.max(1, parts[0].at - Date.now())) }
  return { push(part) { free = Math.max(free, Date.now() + line.delay) + (slow && line.rate ? (part.length / line.rate) * 1000 : 0); parts.push({ at: free, part }); if (!timer) go() }, left: () => Math.max(0, free - Date.now()) }
}
function drop(line, how, direction = 'download') {
  line.cuts.push({ how, direction, at: Date.now(), bytes: Math.max(0, ...line.conns.filter((c) => !c.over).map((c) => direction === 'upload' ? c.back : c.down)) })
  for (const c of line.conns.filter((c) => !c.over)) {
    if (how === 'silent') { c.dead = true; continue }
    c.over = Date.now(); c.a.destroy(); c.b.destroy()
  }
}
function add({ where, listen, port }) {
  const line = { where, up: true, rate: 0, delay: 0, cut: null, conns: [], cuts: [], refused: 0 }
  lines.set(where, line)
  createServer({ noDelay: true }, (a) => {
    if (!line.up) { line.refused += 1; return void a.destroy() }
    const b = connect({ port, host: '127.0.0.1', noDelay: true }), c = { id: ++ids, opened: Date.now(), down: 0, back: 0, bursts: [], a, b }
    line.conns.push(c)
    let held = 0
    const pass = (part) => {
      held -= part.length; if (held < 131072 && !a.writableNeedDrain) b.resume()
      if (c.dead || c.over || c.cutting) return
      const cut = line.cut?.direction === 'upload' ? null : line.cut
      const room = cut ? cut.at - c.down : Infinity
      if (cut && part.length >= room && cut.mode !== 'mute') {
        const last = Math.max(0, room); if (last) a.write(part.subarray(0, last))
        c.down += last; c.cutting = true; line.cut = null; line.up = cut.stay === true
        return void setImmediate(() => drop(line, cut.mode))
      }
      if (cut && part.length >= room && !c.mute) { c.mute = true; line.cuts.push({ how: 'mute', at: Date.now(), bytes: c.down }) }
      if (!a.write(part)) b.pause()
      c.down += part.length
      const last = c.bursts.at(-1), t = Date.now()
      if (last && t - last.to < 400) { last.to = t; last.bytes += part.length } else c.bursts.push({ from: t, to: t, bytes: part.length })
    }
    const down = queue(line, pass, true)
    const up = queue(line, (part) => {
      if (c.dead || c.mute || c.over || c.cutting) return
      const cut = line.cut?.direction === 'upload' ? line.cut : null
      const room = cut ? cut.at - c.back : Infinity
      if (cut && part.length >= room) {
        const last = Math.max(0, room)
        if (last) b.write(part.subarray(0, last))
        c.back += last
        c.cutting = true
        line.cut = null
        line.up = cut.stay === true
        setImmediate(() => drop(line, cut.mode, 'upload'))
        return
      }
      if (!b.write(part)) a.pause()
      c.back += part.length
    }, false)
    b.on('drain', () => a.resume())
    a.on('drain', () => { if (held < 131072 && !a.writableNeedDrain) b.resume() })
    b.on('data', (chunk) => {
      if (c.dead) return
      held += chunk.length
      for (let from = 0; from < chunk.length; from += 4096) down.push(chunk.subarray(from, from + 4096))
      if (held > 262144) b.pause()
    })
    a.on('data', (chunk) => { if (c.dead || c.mute) return; up.push(chunk) })
    // Whoever ends it: the other end hears it once what was on its way has arrived, unless the line is dead.
    b.on('close', () => { if (!c.dead) setTimeout(() => { c.over ??= Date.now(); a.end() }, down.left() + 20) })
    a.on('close', () => { if (!c.dead) { c.over ??= Date.now(); b.destroy() } else c.over ??= Date.now() })
    a.on('error', () => {}); b.on('error', () => {})
  }).listen(listen, bind)
}
const state = () => Object.fromEntries([...lines].map(([where, l]) => [where, { up: l.up, cut: l.cut, cuts: l.cuts, refused: l.refused, conns: l.conns.map(({ a, b, ...c }) => ({ ...c, bursts: c.bursts.filter((one) => one.bytes > 20000).slice(-12) })) }]))
http((req, res) => { let body = ''; req.on('data', (d) => (body += d)); req.on('end', () => {
  const said = body ? JSON.parse(body) : {}
  if (req.url === '/add') add(said)
  if (req.url === '/set') { const { where, drop: how, ...rest } = said, line = lines.get(where); Object.assign(line, rest); if (how) drop(line, how) }
  res.end(JSON.stringify(state()))
}) }).listen(Number(process.argv[2]), bind)
