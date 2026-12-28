import { expect, it } from 'vitest'
import { swiftDriver } from './lib/swift-driver'

/** Steps as "text|closes|start|end|words|their confidence added up", and the mean over the whole text. */
const mean = swiftDriver(
  ['transcript.swift', 'words.swift'],
  `
import Foundation
var transcript = Transcript()
while let line = readLine() {
    let parts = line.components(separatedBy: "|")
    transcript.hear(
        parts[0], from: Double(parts[2])!, to: Double(parts[3])!,
        counted: Words(all: Int(parts[4])!, confidence: Double(parts[5])!),
        closesUtterance: parts[1] == "closes")
}
print(transcript.words.meanConfidence.map { String($0) } ?? "none")
`,
)

it.runIf(process.platform === 'darwin').each([
  [
    'adds up the utterances',
    '0.5',
    ['Hello there|closes|0.4|1.3|2|1.5', 'old friend|closes|2.2|2.9|2|0.5'],
  ],
  // The same audio heard again takes the place of what was kept, and of its words.
  [
    'counts words heard again once',
    '0.25',
    ['Hello there|closes|0.4|1.3|2|2', 'Hello there friend|closes|0.4|1.7|3|0.75'],
  ],
  [
    'gives an utterance closed without words the confidence of those before',
    '0.125',
    ['Hello there||0.4|1.3|2|0.25', '|closes|0|0|0|0'],
  ],
  [
    'goes by the recognizer’s words, not by spaces',
    '0.75',
    ['紫色的机器人在唱歌|closes|0.4|2.1|4|3'],
  ],
  ['is not rounded', '0.3333333333333333', ['One two three|closes|0.4|1.3|3|1']],
  ['has none without words', 'none', ['|closes|0|0|0|0']],
])('%s', (_, expected, steps) => {
  expect(mean(steps.join('\n'))).toBe(expected)
})
