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
    let error = NSError(domain: String(parts[0]), code: Int(parts[1])!)
    print(parts.count > 2 ? fileFailure(error) : recognitionFailure(error))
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

it.runIf(onMac).each([
  ['AVFoundationErrorDomain -11828 file', 'file'],
  ['kAFAssistantErrorDomain 1110 file', 'empty'],
  ['kLSRErrorDomain 201 file', 'dictation'],
  ['kLSRErrorDomain 300 file', 'recognition'],
])('tells a file it cannot read and one without speech apart: %s', (error, means) => {
  expect(failure(error)).toBe(means)
})
