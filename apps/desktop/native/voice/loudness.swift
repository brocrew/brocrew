import Foundation

/// How loud the sound is, one figure for each tenth of a second, from 0 at -60 dB or less to 1.
struct Loudness {
    private var squares = 0.0
    private var count = 0

    /// Takes the next samples, and gives the figure once a tenth of a second is full.
    mutating func hear(_ samples: UnsafeBufferPointer<Float>, rate: Double) -> Double? {
        for sample in samples { squares += Double(sample * sample) }
        count += samples.count
        guard Double(count) >= rate / 10 else { return nil }
        let decibels = 10 * log10(max(squares / Double(count), 1e-12))
        squares = 0
        count = 0
        return min(1, max(0, (decibels + 60) / 60))
    }
}
