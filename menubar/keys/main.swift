// HuddleKeys: hold Option by itself to talk, let go to send.
// Watches modifier keys (listen-only event tap) and appends JSON lines to --out <file>:
// {"t":"ready"} {"t":"down"} {"t":"up"} {"t":"cancel"} {"t":"error","msg":"…"}
// "down" fires only after Option is held alone for --hold seconds, so ⌥-shortcuts (⌥e, ⌥-click…) still work.
import Foundation
import CoreGraphics

let args = CommandLine.arguments
func arg(_ name: String) -> String? { if let i = args.firstIndex(of: name), i + 1 < args.count { return args[i + 1] }; return nil }
let outPath = arg("--out") ?? NSTemporaryDirectory() + "huddle-keys.jsonl"
let holdDelay = Double(arg("--hold") ?? "0.2") ?? 0.2
let parent = Int32(arg("--parent") ?? "0") ?? 0

if !FileManager.default.fileExists(atPath: outPath) { FileManager.default.createFile(atPath: outPath, contents: nil) }
let out = FileHandle(forWritingAtPath: outPath)!
out.seekToEndOfFile()
func emit(_ obj: [String: Any]) {
    guard let d = try? JSONSerialization.data(withJSONObject: obj) else { return }
    out.write(d); out.write("\n".data(using: .utf8)!)
}

// --check: prove the app starts from where it is installed, then quit before asking macOS for anything (release self-test).
if args.contains("--check") { emit(["t": "check", "ok": true]); exit(0) }

enum State { case idle, armed, holding }
var state = State.idle
var armTimer: Timer?
let others: CGEventFlags = [.maskCommand, .maskControl, .maskShift, .maskSecondaryFn]

func disarm() { armTimer?.invalidate(); armTimer = nil; state = .idle }

func handle(_ type: CGEventType, _ event: CGEvent) {
    if type == .keyDown || type == .leftMouseDown || type == .rightMouseDown { if state == .armed { disarm() }; return } // ⌥+key/click = shortcut
    guard type == .flagsChanged else { return }
    let f = event.flags
    let opt = f.contains(.maskAlternate), extra = !f.intersection(others).isEmpty
    switch state {
    case .idle:
        if opt && !extra {
            state = .armed
            armTimer = Timer.scheduledTimer(withTimeInterval: holdDelay, repeats: false) { _ in
                if state == .armed { state = .holding; emit(["t": "down"]) }
            }
        }
    case .armed:
        if !opt || extra { disarm() }
    case .holding:
        if !opt { state = .idle; emit(["t": "up"]) }
        else if extra { state = .idle; emit(["t": "cancel"]) }
    }
}

if !CGPreflightListenEventAccess() { CGRequestListenEventAccess() }
let mask = (1 << CGEventType.flagsChanged.rawValue) | (1 << CGEventType.keyDown.rawValue)
         | (1 << CGEventType.leftMouseDown.rawValue) | (1 << CGEventType.rightMouseDown.rawValue)
var tapRef: CFMachPort?
guard let tap = CGEvent.tapCreate(tap: .cgSessionEventTap, place: .headInsertEventTap, options: .listenOnly,
                                  eventsOfInterest: CGEventMask(mask),
                                  callback: { _, type, event, _ in
                                      if type == .tapDisabledByTimeout || type == .tapDisabledByUserInput { if let t = tapRef { CGEvent.tapEnable(tap: t, enable: true) } }
                                      else { handle(type, event) }
                                      return Unmanaged.passUnretained(event)
                                  }, userInfo: nil) else { emit(["t": "error", "msg": "permission"]); exit(1) }
tapRef = tap
CFRunLoopAddSource(CFRunLoopGetCurrent(), CFMachPortCreateRunLoopSource(kCFAllocatorDefault, tap, 0), .commonModes)
CGEvent.tapEnable(tap: tap, enable: true)
emit(["t": "ready", "access": CGPreflightListenEventAccess()])
if !CGPreflightListenEventAccess() { emit(["t": "error", "msg": "permission"]) }

// Quit with Huddle.
if parent > 0 { Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in if kill(parent, 0) != 0 { exit(0) } } }
CFRunLoopRun()
