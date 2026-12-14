// Writes the Google client from the GOOGLE_OAUTH_CLIENT secret, a JSON text, to the file named by
// the first argument. A bad or missing value fails with a fixed line: it never prints the value.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const fail = () => {
  throw new Error('GOOGLE_OAUTH_CLIENT must be JSON with a clientId and a clientSecret.')
}
export function writeGoogleClient(env, file) {
  let value
  try {
    value = JSON.parse(env.GOOGLE_OAUTH_CLIENT ?? '')
  } catch {
    return fail()
  }
  const { clientId, clientSecret } = value ?? {}
  if (!/^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/.test(clientId ?? '')) return fail()
  if (!/^[0-9A-Za-z_-]{10,200}$/.test(clientSecret ?? '')) return fail()
  fs.writeFileSync(file, JSON.stringify({ clientId, clientSecret }, null, 2) + '\n', { mode: 0o600 })
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  writeGoogleClient(process.env, path.resolve(process.argv[2]))
