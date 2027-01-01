import AppKit
import CoreGraphics
import Foundation
import Vision

guard ProcessInfo.processInfo.environment["GITHUB_ACTIONS"] == "true",
      ProcessInfo.processInfo.environment["RUNNER_ENVIRONMENT"] == "github-hosted" else {
    fatalError("This helper is only for a disposable hosted runner.")
}

let args = Array(CommandLine.arguments.dropFirst())
func click(_ point: CGPoint) {
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseDown, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
    CGEvent(mouseEventSource: nil, mouseType: .leftMouseUp, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
}

switch args.first {
case "foremost":
    print(NSWorkspace.shared.frontmostApplication?.localizedName ?? "unknown")
case "escape":
    CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: true)?.post(tap: .cghidEventTap)
    CGEvent(keyboardEventSource: nil, virtualKey: 53, keyDown: false)?.post(tap: .cghidEventTap)
case "control-center":
    let bounds = CGDisplayBounds(CGMainDisplayID())
    click(CGPoint(x: bounds.maxX - 172, y: bounds.minY + 11))
case "press-label":
    guard args.count == 3 else { fatalError("Give a screenshot path and the exact visible label.") }
    let path = URL(fileURLWithPath: args[1])
    let label = args[2]
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    try VNImageRequestHandler(url: path).perform([request])
    let matches = (request.results ?? []).filter {
        $0.topCandidates(1).first?.string.localizedCaseInsensitiveCompare(label) == .orderedSame
    }
    let bounds = CGDisplayBounds(CGMainDisplayID())
    guard let match = matches.first(where: { $0.boundingBox.midX > 0.65 && $0.boundingBox.midY > 0.35 }) else {
        fatalError("The expected Control Center label was not visible.")
    }
    let rect = match.boundingBox
    click(CGPoint(x: bounds.minX + rect.midX * bounds.width,
                  y: bounds.minY + (1 - rect.midY) * bounds.height))
default:
    fatalError("Unknown native control action.")
}
