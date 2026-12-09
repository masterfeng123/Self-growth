import SwiftUI

@main
struct JarvisApp: App {
    @StateObject private var session = JarvisSession()
    @Environment(\.scenePhase) private var scenePhase

    var body: some Scene {
        WindowGroup {
            ContentView()
                .environmentObject(session)
                .onChange(of: scenePhase) { _, phase in
                    guard phase == .active else { return }
                    // 從鬧鐘按鈕打開 App → 直接開始早安對話
                    if WakeSignal.consume() {
                        session.startMorning()
                    }
                    Task { await AlarmScheduler.rescheduleIfNeeded() }
                }
                .onReceive(NotificationCenter.default.publisher(for: WakeSignal.notification)) { _ in
                    if WakeSignal.consume() {
                        session.startMorning()
                    }
                }
        }
    }
}

/// 鬧鐘 intent 與 App 畫面之間的訊號（intent 可能比畫面先跑）
enum WakeSignal {
    static let notification = Notification.Name("JarvisWake")
    private static let key = "pendingWake"

    static func raise() {
        UserDefaults.standard.set(true, forKey: key)
        NotificationCenter.default.post(name: notification, object: nil)
    }

    static func consume() -> Bool {
        let pending = UserDefaults.standard.bool(forKey: key)
        if pending { UserDefaults.standard.set(false, forKey: key) }
        return pending
    }
}
