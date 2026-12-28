import Foundation

/// The recognizer's own words, which not every language parts by spaces, and its confidence in each,
/// from 0 to 1, added up.
struct Words {
    var all = 0
    var confidence = 0.0

    var meanConfidence: Double? { all == 0 ? nil : confidence / Double(all) }

    static func + (one: Words, other: Words) -> Words {
        Words(all: one.all + other.all, confidence: one.confidence + other.confidence)
    }
}
