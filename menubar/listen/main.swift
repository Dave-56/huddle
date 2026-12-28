// HuddleListen: on-device speech-to-text for Huddle.
// Listens to the mic, streams JSON lines to --out <file>, stops by itself after a short silence.
// Lines: {"t":"ready"} {"t":"level","v":0..1} {"t":"partial","text":"…"} {"t":"final","text":"…"} {"t":"error","msg":"…"}
import Foundation
import AVFoundation
import Speech

let args = CommandLine.arguments
func arg(_ name: String) -> String? { if let i = args.firstIndex(of: name), i + 1 < args.count { return args[i + 1] }; return nil }
let outPath = arg("--out") ?? NSTemporaryDirectory() + "huddle-listen.jsonl"
let silence = Double(arg("--silence") ?? "2.5") ?? 2.5   // seconds of no new words after speech = done
let noSpeech = 8.0                                         // give up if nothing is said
// --hints <file>: words to expect (session names), one per line. Helps Apple hear names it doesn't know.
let hints: [String] = (arg("--hints").flatMap { try? String(contentsOfFile: $0, encoding: .utf8) } ?? "")
    .split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.prefix(100).map { String($0) }
let maxTotal = silence > 60 ? 300.0 : 60.0                 // hold mode (push-to-talk) may run long
// --audio <file.caf>: also keep the recording, so Huddle can get a better transcript (ElevenLabs) after you let go.
let audioPath = arg("--audio")
var audioFile: AVAudioFile? = nil

FileManager.default.createFile(atPath: outPath, contents: nil)
let out = FileHandle(forWritingAtPath: outPath)!
func emit(_ obj: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: obj) else { return }
    out.write(d); out.write("\n".data(using: .utf8)!)
}
func finish(_ text: String) -> Never { audioFile = nil /* closes the file */; emit(["t": "final", "text": text]); exit(0) }
func fail(_ msg: String) -> Never { emit(["t": "error", "msg": msg]); exit(1) }

// --check: prove the app starts from where it is installed, then quit before asking macOS for anything (release self-test).
if args.contains("--check") { emit(["t": "check", "ok": true]); exit(0) }

let engine = AVAudioEngine()
var request = SFSpeechAudioBufferRecognitionRequest()
request.shouldReportPartialResults = true
request.contextualStrings = hints
var committed = ""   // text from earlier recognizer rounds (Apple ends a round on its own after a pause)
var latest = ""
var spokeAt: Date? = nil
var lastChange = Date()
let started = Date()
var task: SFSpeechRecognitionTask?

func start() {
    guard let rec = SFSpeechRecognizer(locale: Locale(identifier: "en-US")), rec.isAvailable else { fail("speech recognizer unavailable") }
    if rec.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }  // stays on this Mac
    let input = engine.inputNode
    let fmt = input.outputFormat(forBus: 0)
    var lastLevel = Date.distantPast
    if let ap = audioPath { audioFile = try? AVAudioFile(forWriting: URL(fileURLWithPath: ap), settings: fmt.settings) }
    input.installTap(onBus: 0, bufferSize: 1024, format: fmt) { buf, _ in
        request.append(buf)
        try? audioFile?.write(from: buf)
        if Date().timeIntervalSince(lastLevel) > 0.06, let ch = buf.floatChannelData?[0] {
            var sum: Float = 0
            let n = Int(buf.frameLength)
            for i in 0..<n { sum += ch[i] * ch[i] }
            let rms = sqrt(sum / Float(max(n, 1)))
            emit(["t": "level", "v": min(1.0, Double(rms) * 12)])
            lastLevel = Date()
        }
    }
    engine.prepare()
    do { try engine.start() } catch { fail("mic: \(error.localizedDescription)") }
    emit(["t": "ready"])
    // A round can end by itself (isFinal / error after a pause). That is not the user being done:
    // keep its text and start a new round on the same mic stream. Only silence, the stop file or the cap end listening.
    func round() {
        var roundText = ""
        let myRequest = request
        task = rec.recognitionTask(with: myRequest) { result, error in
            guard myRequest === request else { return } // a newer round took over
            if let r = result {
                roundText = r.bestTranscription.formattedString
                let t = [committed, roundText].filter { !$0.isEmpty }.joined(separator: " ")
                if t != latest { latest = t; lastChange = Date(); if spokeAt == nil && !t.isEmpty { spokeAt = Date() }; emit(["t": "partial", "text": t]) }
            }
            if (result?.isFinal ?? false) || error != nil {
                committed = latest
                request = SFSpeechAudioBufferRecognitionRequest()
                request.shouldReportPartialResults = true
                request.contextualStrings = hints
                if rec.supportsOnDeviceRecognition { request.requiresOnDeviceRecognition = true }
                DispatchQueue.main.async { round() }
            }
        }
    }
    round()
    Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
        let now = Date()
        if FileManager.default.fileExists(atPath: outPath + ".stop") { finish(latest) }
        if spokeAt != nil && now.timeIntervalSince(lastChange) > silence { engine.stop(); request.endAudio(); finish(latest) }
        if spokeAt == nil && now.timeIntervalSince(started) > noSpeech { finish("") }
        if now.timeIntervalSince(started) > maxTotal { finish(latest) }
    }
}

SFSpeechRecognizer.requestAuthorization { status in
    guard status == .authorized else { fail("speech permission not granted") }
    AVCaptureDevice.requestAccess(for: .audio) { ok in
        guard ok else { fail("microphone permission not granted") }
        DispatchQueue.main.async { start() }
    }
}
RunLoop.main.run()
