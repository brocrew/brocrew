import { constants, createCipheriv, publicEncrypt, randomBytes } from 'node:crypto'
import {
  createReadStream,
  createWriteStream,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'

const [dmg, output] = process.argv.slice(2)
const recipient = readFileSync(new URL('./preview-recipient.pem', import.meta.url))
const key = randomBytes(32)
const iv = randomBytes(12)
const cipher = createCipheriv('aes-256-gcm', key, iv)
const sealedKey = publicEncrypt(
  { key: recipient, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
  key,
)

mkdirSync(output, { mode: 0o700 })
await pipeline(
  createReadStream(dmg),
  cipher,
  createWriteStream(join(output, 'preview.dmg.enc'), { flags: 'wx', mode: 0o600 }),
)
writeFileSync(
  join(output, 'envelope.json'),
  JSON.stringify({
    version: 1,
    cipher: 'aes-256-gcm',
    wrapping: 'rsa-oaep-sha256',
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    key: sealedKey.toString('base64'),
  }),
  { flag: 'wx', mode: 0o600 },
)
