import { expect, it } from 'vitest'
import { swiftDriver } from './lib/swift-driver'

/**
 * Steps as "text|closes|start|end|words|sure ones", and of how many of a hundred words of the whole
 * text the recognizer was unsure.
 */
const unsure = swiftDriver(
  ['transcript.swift', 'sureness.swift'],
  `
import Foundation
var transcript = Transcript()
while let line = readLine() {
    let parts = line.components(separatedBy: "|")
    transcript.hear(
        parts[0], from: Double(parts[2])!, to: Double(parts[3])!,
        counted: Words(all: Int(parts[4])!, sure: Int(parts[5])!),
        closesUtterance: parts[1] == "closes")
}
print(transcript.words.unsureShare)
`,
)

it.runIf(process.platform === 'darwin').each([
  [
    'adds up the utterances',
    '50',
    ['Hello there|closes|0.4|1.3|2|2', 'old friend|closes|2.2|2.9|2|0'],
  ],
  // The same audio heard again takes the place of what was kept, and of its count.
  [
    'counts words heard again once',
    '66',
    ['Hello there|closes|0.4|1.3|2|2', 'Hello there friend|closes|0.4|1.7|3|1'],
  ],
  [
    'counts an utterance closed without words by those before',
    '100',
    ['Hello there||0.4|1.3|2|0', '|closes|0|0|0|0'],
  ],
  [
    'goes by the recognizer’s words, not by spaces',
    '75',
    ['紫色的机器人在唱歌|closes|0.4|2.1|4|1'],
  ],
  ['has nothing to say of no words', '0', ['|closes|0|0|0|0']],
])('%s', (_, share, steps) => {
  expect(unsure(steps.join('\n'))).toBe(share)
})
