import Foundation

/// The recognizer's own confidence in a word, from 0 to 1, from which it counts as sure. Of real
/// people's English it was then unsure of fewer than half the words, and of French and Arabic taken
/// for English nearly always of more (macOS 15 and 26).
let sureFrom: Float = 0.3

/// The recognizer's own words, which not every language parts by spaces, and how many it was sure of.
struct Words {
    var all = 0
    var sure = 0

    /// How many of a hundred it was not sure of.
    var unsureShare: Int { all == 0 ? 0 : (all - sure) * 100 / all }

    static func + (one: Words, other: Words) -> Words {
        Words(all: one.all + other.all, sure: one.sure + other.sure)
    }
}
