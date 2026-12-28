import AVFoundation
import Foundation
import Speech

final class LocalVoice {
    private var recognizer: SFSpeechRecognizer?
    private var request: SFSpeechAudioBufferRecognitionRequest?
    private var task: SFSpeechRecognitionTask?
    private let audio = AVAudioEngine()
    private var tapped = false
    private var listening = false
    private var ended = false
    private var finalLimit: DispatchWorkItem?
    private var transcript = Transcript()
    private var toldSoFar = ""
    /// A recording that is a file, and where its text goes: it can be longer than a line may be.
    private var recording: (file: URL, text: URL)?

    private func emit(_ object: [String: Any]) {
        guard let data = try? JSONSerialization.data(withJSONObject: object),
              data.count <= 16384 else { exit(1) }
        FileHandle.standardOutput.write(data)
        FileHandle.standardOutput.write(Data([10]))
    }

    private func stopAudio() {
        audio.stop()
        if tapped { audio.inputNode.removeTap(onBus: 0); tapped = false }
        listening = false
    }

    private func finish(error: String? = nil, text: String? = nil) {
        guard !ended else { return }
        ended = true
        stopAudio()
        finalLimit?.cancel()
        task?.cancel()
        if let error { emit(["error": error]) }
        else if let recording, let text, !text.isEmpty {
            let written = (try? text.write(to: recording.text, atomically: true, encoding: .utf8)) != nil
            var said = ["state": "written"]
            said["confidence"] = transcript.words.meanConfidence.map { String($0) }
            emit(written ? said : ["error": "protocol"])
        }
        else if let text, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                text.utf8.count <= 8192 { emit(["text": text]) }
        else { emit(["error": "empty"]) }
        exit(0)
    }

    /// All the words so far, whenever they changed.
    private func tellSoFar() {
        let text = transcript.text
        guard listening, text != toldSoFar, text.utf8.count <= 8192 else { return }
        toldSoFar = text
        emit(["heard": text])
    }

    /// Ends with the words heard so far, or with `error` when nothing was heard. Nobody looks over
    /// the text of a file, so a part of it is not passed off as the whole.
    private func deliver(orElse error: String) {
        let text = transcript.text
        if text.isEmpty || recording != nil { finish(error: error) } else { finish(text: text) }
    }

    func stop() {
        guard !ended, listening else { return }
        // No more words so far or loudness, but the sound goes on a little: the last word often
        // ends after the press. Cancel meanwhile ends it without them.
        listening = false
        emit(["state": "transcribing"])
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) {
            guard !self.ended else { return }
            self.stopAudio()
            self.request?.endAudio()
            // The words heard so far must reach the app before its own limit of 15 s from
            // "transcribing" ends this program.
            let timeout = DispatchWorkItem { self.deliver(orElse: "timeout") }
            self.finalLimit = timeout
            DispatchQueue.main.asyncAfter(deadline: .now() + 14, execute: timeout)
        }
    }

    func cancel() { finish(error: "cancelled") }

    private func recognize(_ recognition: SFSpeechRecognitionRequest) {
        guard !ended, let recognizer, recognizer.supportsOnDeviceRecognition else {
            finish(error: "local"); return
        }
        recognition.requiresOnDeviceRecognition = true
        recognition.shouldReportPartialResults = true
        recognition.taskHint = .dictation
        task = recognizer.recognitionTask(with: recognition) { result, error in
            DispatchQueue.main.async {
                guard !self.ended else { return }
                if let result {
                    let segments = result.bestTranscription.segments
                    let confidence = segments.reduce(0) { $0 + Double($1.confidence) }
                    self.transcript.hear(
                        result.bestTranscription.formattedString,
                        from: segments.first?.timestamp ?? 0,
                        to: segments.last.map { $0.timestamp + $0.duration } ?? 0,
                        counted: Words(all: segments.count, confidence: confidence),
                        closesUtterance: result.isFinal || result.speechRecognitionMetadata != nil)
                    self.tellSoFar()
                }
                if let result, result.isFinal {
                    self.finish(text: self.transcript.text)
                } else if let error {
                    let failed = self.recording == nil ? recognitionFailure : fileFailure
                    self.deliver(orElse: failed(error as NSError))
                }
            }
        }
    }

    private func record() {
        guard !ended else { return }
        guard recognizer?.supportsOnDeviceRecognition == true else { finish(error: "local"); return }
        let request = SFSpeechAudioBufferRecognitionRequest()
        request.requiresOnDeviceRecognition = true
        self.request = request
        let input = audio.inputNode
        let format = input.outputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else { finish(error: "audio"); return }
        var loudness = Loudness()
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
            guard let samples = buffer.floatChannelData?[0],
                  let level = loudness.hear(
                    UnsafeBufferPointer(start: samples, count: Int(buffer.frameLength)),
                    rate: format.sampleRate)
            else { return }
            DispatchQueue.main.async { if self.listening { self.emit(["level": level]) } }
        }
        tapped = true
        do {
            audio.prepare()
            try audio.start()
        } catch { finish(error: "audio"); return }
        listening = true
        emit(["state": "listening"])
        recognize(request)
    }

    /// Reads one line at a time from BroCrew: `stop`, or the end of this recording's use.
    private func listenForItsEnd() {
        DispatchQueue.global(qos: .utility).async {
            while let line = readLine() {
                DispatchQueue.main.async {
                    if line == "stop" { self.stop() }
                    else { self.cancel() }
                }
            }
            DispatchQueue.main.async { self.cancel() }
        }
    }

    /// The Mac's own recognition for a language: with its region if that is here, else as the Mac's
    /// own language has it, else any region of it. Without a language, for the Mac's own.
    private func ownRecognizer(_ language: String?) -> SFSpeechRecognizer? {
        let asked = language.map(Locale.init(identifier:)) ?? Locale.current
        for fits in [asked, Locale.current] where fits.languageCode == asked.languageCode {
            if let own = SFSpeechRecognizer(locale: fits), own.supportsOnDeviceRecognition { return own }
        }
        return LocalVoice.ownLanguages().first { $0.languageCode == asked.languageCode }
            .flatMap(SFSpeechRecognizer.init(locale:))
    }
    private static func ownLanguages() -> [Locale] {
        SFSpeechRecognizer.supportedLocales()
            .filter { SFSpeechRecognizer(locale: $0)?.supportsOnDeviceRecognition == true }
            .sorted { $0.identifier < $1.identifier }
    }

    private static func namesOfOwn() -> String {
        ownLanguages().map(\.identifier).joined(separator: " ")
    }

    private func transcribe(_ file: String, to text: String, in language: String?) {
        guard let own = ownRecognizer(language) else {
            ended = true
            emit(["error": "local", "languages": LocalVoice.namesOfOwn()])
            exit(0)
        }
        recognizer = own
        recording = (URL(fileURLWithPath: file), URL(fileURLWithPath: text))
        listenForItsEnd()
        speechPermission()
    }

    /// With the person's leave, begins: with the microphone, or with the file it was given.
    private func begin() {
        guard let recording else { return record() }
        emit(["state": "transcribing", "language": recognizer?.locale.identifier ?? ""])
        recognize(SFSpeechURLRecognitionRequest(url: recording.file))
    }

    private func speechPermission() {
        guard !ended else { return }
        switch SFSpeechRecognizer.authorizationStatus() {
        case .authorized: begin()
        case .notDetermined:
            if recording != nil { emit(["state": "permission"]) }
            SFSpeechRecognizer.requestAuthorization { status in
                DispatchQueue.main.async {
                    guard !self.ended else { return }
                    if status == .authorized { self.begin() }
                    else { self.finish(error: "speech") }
                }
            }
        default: finish(error: "speech")
        }
    }

    func start() {
        let args = Array(CommandLine.arguments.dropFirst())
        if args.count >= 3, args[0] == "--file" {
            return transcribe(args[1], to: args[2], in: args.count > 3 ? args[3] : nil)
        }
        let preflight = args == ["--preflight"]
        guard args.isEmpty || preflight else { finish(error: "protocol"); return }
        recognizer = SFSpeechRecognizer(locale: preflight ? Locale(identifier: "en-US") : Locale.current)
        guard recognizer?.supportsOnDeviceRecognition == true else { finish(error: "local"); return }
        if preflight {
            emit(["authorization": SFSpeechRecognizer.authorizationStatus() == .authorized ? "authorized" : "not-authorized"])
            exit(0)
        }
        emit(["state": "permission"])
        listenForItsEnd()
        switch AVCaptureDevice.authorizationStatus(for: .audio) {
        case .authorized: speechPermission()
        case .notDetermined:
            AVCaptureDevice.requestAccess(for: .audio) { granted in
                DispatchQueue.main.async {
                    guard !self.ended else { return }
                    if granted { self.speechPermission() }
                    else { self.finish(error: "microphone") }
                }
            }
        default: finish(error: "microphone")
        }
    }
}

let voice = LocalVoice()
DispatchQueue.main.async { voice.start() }
RunLoop.main.run()
