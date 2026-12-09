import Foundation

/// 使用者設定（存在本機 UserDefaults，不寫進程式碼，因為 repo 是公開的）
enum JarvisSettings {
    private static let d = UserDefaults.standard

    static var serverURL: String {
        get { d.string(forKey: "serverURL") ?? "" }
        set { d.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: "serverURL") }
    }

    static var token: String {
        get { d.string(forKey: "token") ?? "" }
        set { d.set(newValue.trimmingCharacters(in: .whitespacesAndNewlines), forKey: "token") }
    }

    static var wakeHour: Int {
        get { d.object(forKey: "wakeHour") as? Int ?? 7 }
        set { d.set(newValue, forKey: "wakeHour") }
    }

    static var wakeMinute: Int {
        get { d.object(forKey: "wakeMinute") as? Int ?? 0 }
        set { d.set(newValue, forKey: "wakeMinute") }
    }

    /// 每幾天叫一次
    static var intervalDays: Int {
        get { d.object(forKey: "intervalDays") as? Int ?? 2 }
        set { d.set(max(1, newValue), forKey: "intervalDays") }
    }

    /// 第一次叫醒的日期（之後每 intervalDays 天一次）
    static var anchorDate: Date {
        get {
            if let t = d.object(forKey: "anchorDate") as? Double { return Date(timeIntervalSince1970: t) }
            let tomorrow = Calendar.current.date(byAdding: .day, value: 1, to: Date()) ?? Date()
            return Calendar.current.startOfDay(for: tomorrow)
        }
        set { d.set(Calendar.current.startOfDay(for: newValue).timeIntervalSince1970, forKey: "anchorDate") }
    }

    static var alarmsEnabled: Bool {
        get { d.bool(forKey: "alarmsEnabled") }
        set { d.set(newValue, forKey: "alarmsEnabled") }
    }

    static var isConfigured: Bool { !serverURL.isEmpty && !token.isEmpty }
}
