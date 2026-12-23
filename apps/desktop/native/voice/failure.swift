import Foundation

/// What a recognition error means for the person. macOS refuses every recognition with this one
/// reason while its own Siri and Dictation are both off, though it still reports local support.
func recognitionFailure(_ error: NSError) -> String {
    error.domain == "kLSRErrorDomain" && error.code == 201 ? "dictation" : "recognition"
}
