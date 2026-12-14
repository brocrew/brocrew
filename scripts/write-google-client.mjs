// Writes the Google client from the GOOGLE_OAUTH_CLIENT secret to the file named by the first
// argument. The secret is the JSON file Google's console gives for a Desktop app (client_id and
// client_secret, under "installed"), or the same two values as clientId and clientSecret. A bad or
// missing value fails with a fixed line: it never prints the value.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const fail = () => {
  throw new Error('GOOGLE_OAUTH_CLIENT must be the Desktop app client JSON from Google.')
}
export function writeGoogleClient(env, file) {
  let value
  try {
    value = JSON.parse(env.GOOGLE_OAUTH_CLIENT ?? '')
  } catch {
    return fail()
  }
  const found = value?.installed ?? value ?? {}
  const clientId = found.client_id ?? found.clientId
  const clientSecret = found.client_secret ?? found.clientSecret
  if (!/^[0-9]+-[0-9a-z]+\.apps\.googleusercontent\.com$/.test(clientId ?? '')) return fail()
  if (!/^[0-9A-Za-z_-]{10,200}$/.test(clientSecret ?? '')) return fail()
  fs.writeFileSync(file, JSON.stringify({ clientId, clientSecret }, null, 2) + '\n', { mode: 0o600 })
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
  writeGoogleClient(process.env, path.resolve(process.argv[2]))
