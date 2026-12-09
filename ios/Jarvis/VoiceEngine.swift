import Foundation
import AVFoundation
import Speech

/// 說（AVSpeechSynthesizer）與聽（SFSpeechRecognizer，zh-TW）
final class VoiceEngine: NSObject, AVSpeechSynthesizerDelegate {
    private let synthesizer = AVSpeechSynthesizer()
    private var speakContinuation: CheckedContinuation<Void, Never>?

    private let recognizer = SFSpeechRecognizer(locale: Locale(identifier: "zh-TW"))
    private let audioEngine = AVAudioEngine()

    override init() {
        super.init()
        synthesizer.delegate = self
    }

    // MARK: 權限

    static func requestPermissions() async -> Bool {
        let speechOK = await withCheckedContinuation { (c: CheckedContinuation<Bool, Never>) in
            SFSpeechRecognizer.requestAuthorization { c.resume(returning: $0 == .authorized) }
        }
        let micOK = await AVAudioApplication.requestRecordPermission()
        return speechOK && micOK
    }

    func activateAudioSession() throws {
        let s = AVAudioSession.sharedInstance()
        try s.setCategory(.playAndRecord, mode: .default, options: [.defaultToSpeaker, .allowBluetooth,.duckOthers])
        try s.setActive(true, options: [])
    }

    func deactivateAudioSession() {
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }

    // MARK: 說

    func speak(_ text: String) async {
        let utterance = AVSpeechUtterance(string: text)
        utterance.voice = Self.bestVoice()
        utterance.rate = AVSpeechUtteranceDefaultSpeechRate * 1.02
        utterance.postUtteranceDelay = 0.2
        await withCheckedContinuation { (c: CheckedContinuation<Void, Never>) in
            speakContinuation = c
            synthesizer.speak(utterance)
        }
    }

    func stopSpeaking() {
        synthesizer.stopSpeaking(at: .immediate)
    }

    private static func bestVoice() -> AVSpeechSynthesisVoice? {
        let voices = AVSpeechSynthesisVoice.speechVoices().filter { $0.language == "zh-TW" }
        // 有下載「加強版 / 高品質」語音就用那個
        return voices.max(by: { $0.quality.rawValue < $1.quality.rawValue })
            ?? AVSpeechSynthesisVoice(language: "zh-TW")
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        finishSpeaking()
    }

    func speechSynthesizer(_ synthesizer: AVSpeechSynthesizer, didCancel utterance: AVSpeechUtterance) {
        finishSpeaking()
    }

    private func finishSpeaking() {
        let c = speakContinuation
        speakContinuation = nil
        c?.resume()
    }

    // MARK: 聽

    /// 聽一句話。停頓 `silence` 秒視為說完；`startTimeout` 秒內都沒開口回傳 nil。
    func listen(startTimeout: TimeInterval = 12, silence: TimeInterval = 1.6,
                onPartial: @escaping (String) -> Void = { _ in }) async -> String? {
        guard let recognizer, recognizer.isAvailable else { return nil }

        let request = SFSpeechAudioBufferRecognitionRequest()
        request.shouldReportPartialResults = true
        if recognizer.supportsOnDeviceRecognition {
            request.requiresOnDeviceRecognition = true
        }

        let input = audioEngine.inputNode
        let format = input.outputFormat(forBus: 0)
        input.removeTap(onBus: 0)
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { buffer, _ in
            request.append(buffer)
        }

        return await withCheckedContinuation { (c: CheckedContinuation<String?, Never>) in
            // 狀態放在 class 裡（只在主執行緒讀寫），避免在並行 closure 改捕獲的 var
            let box = ListenState()
            let engine = audioEngine

            let finish: () -> Void = {
                guard !box.finished else { return }
                box.finished = true
                box.silenceTimer?.invalidate()
                box.startTimer?.invalidate()
                engine.stop()
                input.removeTap(onBus: 0)
                request.endAudio()
                box.task?.cancel()
                let text = box.latest.trimmingCharacters(in: .whitespacesAndNewlines)
                c.resume(returning: text.isEmpty ? nil : text)
            }

            DispatchQueue.main.async {
                box.startTimer = Timer.scheduledTimer(withTimeInterval: startTimeout, repeats: false) { _ in
                    if box.latest.isEmpty { finish() }
                }
            }

            box.task = recognizer.recognitionTask(with: request) { result, error in
                let text = result?.bestTranscription.formattedString
                let isFinal = result?.isFinal ?? false
                let failed = error != nil
                DispatchQueue.main.async {
                    if let text {
                        box.latest = text
                        onPartial(text)
                        box.silenceTimer?.invalidate()
                        box.silenceTimer = Timer.scheduledTimer(withTimeInterval: silence, repeats: false) { _ in finish() }
                        if isFinal { finish() }
                    }
                    if failed { finish() }
                }
            }

            do {
                engine.prepare()
                try engine.start()
            } catch {
                print("[voice] 麥克風啟動失敗: \(error)")
                DispatchQueue.main.async { finish() }
            }
        }
    }
}

private final class ListenState {
    var latest = ""
    var finished = false
    var silenceTimer: Timer?
    var startTimer: Timer?
    var task: SFSpeechRecognitionTask?
}
