import AVFoundation
import Foundation

/// What a recognition error means for the person. macOS refuses every recognition with this one
/// reason while its own Siri and Dictation are both off, though it still reports local support.
func recognitionFailure(_ error: NSError) -> String {
    error.domain == "kLSRErrorDomain" && error.code == 201 ? "dictation" : "recognition"
}

/// The same for a file, which can also be of a kind macOS does not read, or hold no speech.
func fileFailure(_ error: NSError) -> String {
    if error.domain == AVFoundationErrorDomain { return "file" }
    if error.domain == "kAFAssistantErrorDomain" && error.code == 1110 { return "empty" }
    return recognitionFailure(error)
}
