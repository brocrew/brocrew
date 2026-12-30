import { expect, it } from 'vitest'
import { swiftDriver } from './lib/swift-driver'

/** The Mac helper's loudness, compiled with a driver that feeds it one steady sound at a time. */
const figures = swiftDriver(
  'loudness.swift',
  `
var loudness = Loudness()
while let line = readLine() {
    let parts = line.split(separator: " ")
    let samples = [Float](repeating: Float(parts[0])!, count: Int(parts[1])!)
    let figure = samples.withUnsafeBufferPointer { loudness.hear($0, rate: 48000) }
    print(figure.map { String(format: "%.2f", $0) } ?? "-")
}
`,
)
const onMac = process.platform === 'darwin'

it.runIf(onMac)('gives one figure for each tenth of a second, however short the pieces are', () => {
  expect(figures(Array(6).fill('0.1 2400').join('\n')).split('\n')).toEqual([
    '-',
    '0.67',
    '-',
    '0.67',
    '-',
    '0.67',
  ])
})

it.runIf(onMac)('goes from 0 for silence to 1 for the loudest sound', () => {
  expect(figures('0 4800\n0.001 4800\n0.0316 4800\n1 4800\n0 4800').split('\n')).toEqual([
    '0.00',
    '0.00',
    '0.50',
    '1.00',
    '0.00',
  ])
})
