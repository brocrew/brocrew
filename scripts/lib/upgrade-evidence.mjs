import { createHash } from 'node:crypto'

export function requireEvidence(condition, message) {
  if (!condition) throw new Error(message)
}

export function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}
