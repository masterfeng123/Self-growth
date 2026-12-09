import Foundation
import SwiftUI
import AlarmKit
import AppIntents

struct JarvisAlarmMetadata: AlarmMetadata {}

/// 按下鬧鐘按鈕：關掉鬧鐘、打開 App、讓 Jarvis 開口
struct WakeJarvisIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "叫醒 Jarvis"
    static let description = IntentDescription("關掉鬧鐘並開始早安對話")
    static let openAppWhenRun: Bool = true

    @Parameter(title: "alarmID")
    var alarmID: String

    init(alarmID: String) { self.alarmID = alarmID }
    init() { self.alarmID = "" }

    func perform() async throws -> some IntentResult {
        if let id = UUID(uuidString: alarmID) {
            try? AlarmManager.shared.stop(id: id)
        }
        WakeSignal.raise()
        return .result()
    }
}

/// 每 N 天在固定時間排一個 AlarmKit 鬧鐘（一次排未來約 30 天）
enum AlarmScheduler {
    private static let idsKey = "scheduledAlarmIDs"
    private static let lastScheduleKey = "lastScheduleDay"
    private static let horizonDays = 30

    static func requestAuthorization() async -> Bool {
        switch AlarmManager.shared.authorizationState {
        case .authorized: return true
        case .denied: return false
        default:
            do {
                return try await AlarmManager.shared.requestAuthorization() == .authorized
            } catch {
                print("[alarm] 要權限失敗: \(error)")
                return false
            }
        }
    }

    /// 接下來會響的時間點
    static func upcomingDates(from now: Date = Date()) -> [Date] {
        let cal = Calendar.current
        let interval = JarvisSettings.intervalDays
        let anchor = cal.startOfDay(for: JarvisSettings.anchorDate)
        let today = cal.startOfDay(for: now)
        var dates: [Date] = []
        for offset in 0...horizonDays {
            guard let day = cal.date(byAdding: .day, value: offset, to: today) else { continue }
            let diff = cal.dateComponents([.day], from: anchor, to: day).day ?? 0
            guard diff >= 0, diff % interval == 0 else { continue }
            guard let fire = cal.date(bySettingHour: JarvisSettings.wakeHour, minute: JarvisSettings.wakeMinute, second: 0, of: day),
                  fire > now else { continue }
            dates.append(fire)
        }
        return dates
    }

    /// 取消舊的、重排新的。回傳排了幾個。
    @discardableResult
    static func reschedule() async throws -> Int {
        cancelAll()
        guard JarvisSettings.alarmsEnabled else { return 0 }
        guard await requestAuthorization() else {
            throw NSError(domain: "Jarvis", code: 1, userInfo: [NSLocalizedDescriptionKey: "沒有鬧鐘權限，請到 設定 → Jarvis 打開"])
        }

        let wakeButton = AlarmButton(text: "早安 Jarvis", textColor: .white, systemImageName: "waveform")
        let alert = AlarmPresentation.Alert(
            title: "早安，Jarvis 有話跟你說",
            stopButton: wakeButton,
            secondaryButton: nil,
            secondaryButtonBehavior: nil
        )
        let attributes = AlarmAttributes<JarvisAlarmMetadata>(
            presentation: AlarmPresentation(alert: alert),
            metadata: JarvisAlarmMetadata(),
            tintColor: .blue
        )

        var ids: [String] = []
        for date in upcomingDates() {
            let id = UUID()
            let config = AlarmManager.AlarmConfiguration<JarvisAlarmMetadata>.alarm(
                schedule: .fixed(date),
                attributes: attributes,
                stopIntent: WakeJarvisIntent(alarmID: id.uuidString),
                secondaryIntent: WakeJarvisIntent?.none,
                sound: .default
            )
            _ = try await AlarmManager.shared.schedule(id: id, configuration: config)
            ids.append(id.uuidString)
        }
        UserDefaults.standard.set(ids, forKey: idsKey)
        UserDefaults.standard.set(dayStamp(Date()), forKey: lastScheduleKey)
        return ids.count
    }

    /// 每天第一次打開 App 時補排，讓鬧鐘永遠排到 30 天後
    static func rescheduleIfNeeded() async {
        guard JarvisSettings.alarmsEnabled else { return }
        guard UserDefaults.standard.string(forKey: lastScheduleKey) != dayStamp(Date()) else { return }
        do { try await reschedule() } catch { print("[alarm] 補排失敗: \(error)") }
    }

    static func cancelAll() {
        let ids = UserDefaults.standard.stringArray(forKey: idsKey) ?? []
        for raw in ids {
            if let id = UUID(uuidString: raw) { try? AlarmManager.shared.cancel(id: id) }
        }
        UserDefaults.standard.set([String](), forKey: idsKey)
    }

    static var scheduledCount: Int {
        (UserDefaults.standard.stringArray(forKey: idsKey) ?? []).count
    }

    private static func dayStamp(_ date: Date) -> String {
        let f = DateFormatter()
        f.dateFormat = "yyyy-MM-dd"
        return f.string(from: date)
    }
}
