import Foundation
import SwiftUI
import UIKit

/// 一次對話：早安 → 聽 → 回 → 聽 … 直到你說再見或安靜太久
@MainActor
final class JarvisSession: ObservableObject {
    enum State: Equatable {
        case idle, thinking, speaking, listening
    }

    struct Line: Identifiable {
        let id = UUID()
        let fromJarvis: Bool
        let text: String
    }

    @Published var state: State = .idle
    @Published var lines: [Line] = []
    @Published var partial: String = ""
    @Published var errorMessage: String?

    private let voice = VoiceEngine()
    private var history: [ServerClient.ChatTurn] = []
    private var loopTask: Task<Void, Never>?

    var isActive: Bool { loopTask != nil }

    func startMorning() { start(morning: true) }
    func startChat() { start(morning: false) }

    func stop() {
        loopTask?.cancel()
        loopTask = nil
        voice.stopSpeaking()
        voice.deactivateAudioSession()
        UIApplication.shared.isIdleTimerDisabled = false
        state = .idle
        partial = ""
    }

    private func start(morning: Bool) {
        if loopTask != nil { stop() }
        errorMessage = nil
        lines = []
        history = []
        loopTask = Task { [weak self] in
            await self?.run(morning: morning)
            self?.loopTask = nil
            self?.voice.deactivateAudioSession()
            UIApplication.shared.isIdleTimerDisabled = false
            self?.state = .idle
        }
    }

    private func run(morning: Bool) async {
        guard await VoiceEngine.requestPermissions() else {
            errorMessage = "需要麥克風和語音辨識權限，請到 設定 → Jarvis 打開"
            return
        }
        do { try voice.activateAudioSession() } catch {
            errorMessage = "音訊啟動失敗：\(error.localizedDescription)"
            return
        }
        UIApplication.shared.isIdleTimerDisabled = true

        if morning {
            state = .thinking
            let brief: String
            do {
                brief = try await ServerClient.morningBrief()
            } catch {
                brief = "早安。我現在連不到你的伺服器，\(error.localizedDescription)。先起床喝杯水吧。"
                errorMessage = error.localizedDescription
            }
            await say(brief)
            if Task.isCancelled { return }
            await say("今天想先從哪一件開始？")
        } else {
            await say("我在，你說。")
        }

        var silentRounds = 0
        while !Task.isCancelled {
            state = .listening
            partial = ""
            let heard = await voice.listen(onPartial: { [weak self] text in
                Task { @MainActor in self?.partial = text }
            })
            partial = ""
            if Task.isCancelled { return }

            guard let text = heard else {
                silentRounds += 1
                if silentRounds >= 2 {
                    await say("好，那我先不吵你，有事再叫我。")
                    return
                }
                await say("你還在嗎？")
                continue
            }
            silentRounds = 0
            lines.append(Line(fromJarvis: false, text: text))

            if Self.isGoodbye(text) {
                await say("好，加油，晚點見。")
                return
            }

            state = .thinking
            do {
                let reply = try await ServerClient.chat(text, history: history)
                history.append(.init(role: "user", text: text))
                history.append(.init(role: "model", text: reply))
                if history.count > 12 { history.removeFirst(history.count - 12) }
                await say(reply)
            } catch {
                errorMessage = error.localizedDescription
                await say("我這邊出了點問題，\(error.localizedDescription)。")
            }
        }
    }

    private func say(_ text: String) async {
        guard !Task.isCancelled else { return }
        state = .speaking
        lines.append(Line(fromJarvis: true, text: text))
        await voice.speak(Self.speakable(text))
    }

    /// 去掉 emoji 與項目符號，唸起來比較自然
    static func speakable(_ text: String) -> String {
        let filtered = text.unicodeScalars.filter { s in
            !(s.properties.isEmojiPresentation || (s.properties.isEmoji && s.value > 0x238C))
        }
        return String(String.UnicodeScalarView(filtered))
            .replacingOccurrences(of: "・", with: "")
            .replacingOccurrences(of: "\n", with: "。")
    }

    static func isGoodbye(_ text: String) -> Bool {
        let s = text.replacingOccurrences(of: " ", with: "")
        let words = ["再見", "掰掰", "拜拜", "沒事了", "結束", "先這樣", "不用了", "謝謝就好"]
        return s.count <= 8 && words.contains { s.contains($0) }
    }
}
