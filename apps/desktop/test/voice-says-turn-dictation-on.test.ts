import { expect, it } from 'vitest'
import { VOICE_ERRORS, type VoiceError } from '../src/shared/voice'
import { swiftDriver } from './lib/swift-driver'

/** The Mac helper's reading of a recognition error: one line in, "domain code", one error out. */
const failure = swiftDriver(
  'failure.swift',
  `
import Foundation
while let line = readLine() {
    let parts = line.split(separator: " ")
    print(recognitionFailure(NSError(domain: String(parts[0]), code: Int(parts[1])!)))
}
`,
)
const onMac = process.platform === 'darwin'
const said = (error: string): string => VOICE_ERRORS[failure(error) as VoiceError]

it.runIf(onMac)('says what to turn on when the Mac has Siri and Dictation off', () => {
  expect(said('kLSRErrorDomain 201')).toBe(
    'Turn on Dictation in System Settings → Keyboard, then try again.',
  )
})

it.runIf(onMac).each([
  ['the same recognizer, another reason', 'kLSRErrorDomain 300'],
  ['the same number from elsewhere', 'kAFAssistantErrorDomain 201'],
  ['no speech', 'kAFAssistantErrorDomain 1110'],
])('keeps the general message for %s', (_, error) => {
  expect(said(error)).toBe('Speech could not be transcribed on this Mac. Try again.')
})
