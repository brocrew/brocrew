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
case "accept-safari-loopback-download", "open-verified-download", "replace-older-brocrew":
    guard args.count == 2 else { fatalError("Give the current native screenshot path.") }
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    let path = URL(fileURLWithPath: args[1])
    try VNImageRequestHandler(url: path).perform([request])
    let observations = request.results ?? []
    let words = observations.compactMap { $0.topCandidates(1).first?.string }
    let visible = words.joined(separator: " ").lowercased()
    let button: String
    if args.first == "accept-safari-loopback-download" {
        guard NSWorkspace.shared.frontmostApplication?.bundleIdentifier == "com.apple.Safari",
              visible.contains("allow downloads"), visible.contains("127.0.0.1") else { exit(2) }
        button = "Allow"
    } else if args.first == "replace-older-brocrew" {
        guard visible.contains("an older item named"), visible.contains("brocrew"),
              visible.contains("replace it with the newer one") else { exit(2) }
        button = "Replace"
    } else {
        guard visible.contains("brocrew"), visible.contains("downloaded from the internet"),
              visible.contains("are you sure you want to open") else { exit(2) }
        button = "Open"
    }
    let matches = observations.filter { $0.topCandidates(1).first?.string == button }
    guard matches.count == 1, let match = matches.first else { exit(2) }
    let bounds = CGDisplayBounds(CGMainDisplayID())
    let rect = match.boundingBox
    print(words.joined(separator: "\n"))
    click(CGPoint(x: bounds.minX + rect.midX * bounds.width,
                  y: bounds.minY + (1 - rect.midY) * bounds.height))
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
