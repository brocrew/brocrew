// A made-up ElevenLabs for one throwaway machine. usage: node standin-elevenlabs.mjs <dir> [port=8777]
// Build the plugin against it:
//   sed -i.bak "s#https://api.elevenlabs.io#http://127.0.0.1:8777#" plugins/elevenlabs/src/elevenlabs.ts
// Save any text as the key. <dir>/mode (read at each recording) picks the answer:
//   no-permission | refused | credits | slow (never answers) | anything else or no file: the words.
// "No internet" is this program stopped. Each recording is noted in <dir>/standin.log.
import { createServer } from 'node:http'
import { appendFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
const [dir, port = '8777'] = process.argv.slice(2)
const mode = () => {
  try {
    return readFileSync(join(dir, 'mode'), 'utf8').trim()
  } catch {
    return ''
  }
}
const json = (res, code, value) =>
  res.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(value))
const refuse = (res, status, message = '') => json(res, 401, { detail: { status, message } })
createServer(async (req, res) => {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  if (req.url.startsWith('/v2/voices'))
    return json(res, 200, { voices: [{ voice_id: 'v1', name: 'Birch', labels: {} }], has_more: false })
  if (req.url.startsWith('/v1/user/subscription'))
    return json(res, 200, { tier: 'free', character_count: 0, character_limit: 10000 })
  if (req.url.startsWith('/v1/text-to-speech/')) {
    appendFileSync(join(dir, 'standin.log'), `${new Date().toISOString()} speech asked: ${Buffer.concat(chunks)}\n`)
    // Two seconds of silent MP3.
    const frame = Buffer.concat([Buffer.from([0xff, 0xfb, 0x90, 0xc4]), Buffer.alloc(413)])
    return res.writeHead(200, { 'content-type': 'audio/mpeg' }).end(Buffer.concat(Array(77).fill(frame)))
  }
  if (!req.url.startsWith('/v1/speech-to-text')) return json(res, 404, {})
  const form = await new Response(Buffer.concat(chunks), {
    headers: { 'content-type': req.headers['content-type'] },
  }).formData()
  const bytes = form.get('file').size
  appendFileSync(join(dir, 'standin.log'), `${new Date().toISOString()} recording ${bytes} bytes, ${mode() || 'words'}\n`)
  if (mode() === 'no-permission')
    return refuse(res, 'missing_permissions', 'The API key you used is missing the permission speech_to_text to execute this operation.')
  if (mode() === 'refused') return refuse(res, 'invalid_api_key')
  if (mode() === 'credits') return refuse(res, 'quota_exceeded')
  if (mode() === 'slow') return
  json(res, 200, { language_code: 'en', text: `Made-up words from ${bytes} bytes of sound.`, words: [] })
}).listen(Number(port), '127.0.0.1')
