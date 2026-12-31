// A made-up ElevenLabs. <folder>/words is what it "hears" in the next recording; speech is about 20 seconds of silence.
import { createServer } from 'node:http'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { hear } from './tones.mjs'
const [folder, port] = process.argv.slice(2), note = (l) => appendFileSync(`${folder}/service.log`, `${Date.now()} ${l}\n`), json = (res, v) => res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(v))
createServer(async (req, res) => {
  // The app breaks off an upload when the person lets go: that one is over, the service goes on.
  const parts = []; try { for await (const p of req) parts.push(p) } catch { return note('BROKEN OFF') } const body = Buffer.concat(parts)
  if (req.url.startsWith('/v2/voices')) return json(res, { voices: [{ voice_id: 'v1', name: 'Birch', labels: {} }], has_more: false })
  if (req.url.startsWith('/v1/user/subscription')) return json(res, { tier: 'free', character_count: 0, character_limit: 10000 })
  if (req.url.startsWith('/v1/text-to-speech/') && existsSync(`${folder}/fail-speech`)) {
    note('SPEECH REFUSED quota_exceeded')
    return res.writeHead(429, { 'content-type': 'application/json' }).end('{"detail":{"status":"quota_exceeded"}}')
  }
  if (req.url.startsWith('/v1/text-to-speech/')) { note(`SPEECH ${body.toString().slice(0, 200)}`); return res.writeHead(200, { 'content-type': 'audio/mpeg' }).end(process.env.VOICE_SAMPLE ? readFileSync(process.env.VOICE_SAMPLE) : Buffer.concat(Array(760).fill(Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0xc4]), Buffer.alloc(413)])))) }
  if (!req.url.startsWith('/v1/speech-to-text')) return res.writeHead(404).end('{}')
  let words = ''; try { words = readFileSync(`${folder}/words`, 'utf8') } catch {}
  // Sound of a recording that still goes on comes raw: half of the words were said by then. While <folder>/fail is there, every recording is refused.
  const soFar = body.includes('pcm_s16le_16'); if (soFar) words = words.split(' ').slice(0, Math.ceil(words.split(' ').length / 2)).join(' ')
  if (existsSync(`${folder}/fail`)) { note(`REFUSED ${body.length} bytes`); return res.writeHead(500).end('{}') }
  // While <folder>/listen is there, it reads the made-up words out of the sound itself.
  if (existsSync(`${folder}/listen`)) {
    const head = body.indexOf('\r\n\r\n', body.indexOf('filename=')) + 4, sound = body.subarray(head, body.indexOf(body.subarray(0, body.indexOf('\r\n')), head) - 2)
    let raw = sound; if (!soFar) { writeFileSync(`${folder}/whole.webm`, sound); raw = spawnSync(process.env.FFMPEG, ['-v', 'error', '-i', `${folder}/whole.webm`, '-f', 's16le', '-ac', '1', '-ar', '16000', '-'], { maxBuffer: 1e8 }).stdout ?? Buffer.alloc(0) }
    words = hear(raw).join(' '); note(`LISTENED${soFar ? ' SO FAR' : ' WHOLE'} ${(raw.length / 32000).toFixed(2)} s: ${words}`); return json(res, { language_code: 'en', text: soFar || !words ? words : `SAY ${words}`, words: [] })
  }
  note(`HEARD${soFar ? ' SO FAR' : ''} ${body.length} bytes: ${words}`); json(res, { language_code: 'en', text: words, words: [] })
}).listen(Number(port), '127.0.0.1', () => note('ready'))
