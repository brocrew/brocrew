import CoreGraphics
import Foundation
import Vision

guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true",
      ProcessInfo.processInfo.environment["RUNNER_ENVIRONMENT"] == "github-hosted" else {
    fatalError("Only run this input helper on the disposable hosted machine.")
}

func click(_ point: CGPoint) {
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
}

let args = Array(CommandLine.arguments.dropFirst())
if args == ["switch-menu"] {
    let bounds = CGDisplayBounds(CGMainDisplayID())
    guard bounds.width == 1024 else { exit(2) }
    click(CGPoint(x: bounds.maxX - 217, y: bounds.minY + 11))
} else if args.count == 3 && ["click", "see", "choose-user"].contains(args[0]) {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    try VNImageRequestHandler(url: URL(fileURLWithPath: args[1])).perform([request])
    let label = args[2]
    guard let match = request.results?.first(where: { observation in
        observation.topCandidates(1).first?.string.trimmingCharacters(in: .whitespaces)
            .localizedCaseInsensitiveCompare(label) == .orderedSame
    }) else { exit(2) }
    if args[0] == "see" { exit(0) }
    let bounds = CGDisplayBounds(CGMainDisplayID())
    let point = CGPoint(x: bounds.minX + match.boundingBox.midX * bounds.width,
                        y: bounds.minY + (1 - match.boundingBox.midY) * bounds.height)
    if args[0] == "choose-user" {
        guard point.y - bounds.minY < 160 else { exit(2) }
        click(CGPoint(x: point.x, y: point.y - 34))
    } else {
        click(point)
    }
} else if args == ["type-login-password"] {
    guard let password = readLine(), !password.isEmpty else { exit(2) }
    let characters = Array(password.utf16)
    for pressed in [true, false] {
        let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: pressed)
        event?.keyboardSetUnicodeString(stringLength: characters.count, unicodeString: characters)
        event?.post(tap: .cghidEventTap)
    }
    for pressed in [true, false] {
        CGEvent(keyboardEventSource: nil, virtualKey: 36, keyDown: pressed)?.post(tap: .cghidEventTap)
    }
} else {
    exit(2)
}
