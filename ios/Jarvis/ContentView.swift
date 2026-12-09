import SwiftUI

struct ContentView: View {
    @EnvironmentObject private var session: JarvisSession
    @State private var showSettings = !JarvisSettings.isConfigured

    var body: some View {
        NavigationStack {
            VStack(spacing: 16) {
                ScrollViewReader { proxy in
                    ScrollView {
                        LazyVStack(alignment: .leading, spacing: 10) {
                            ForEach(session.lines) { line in
                                bubble(line).id(line.id)
                            }
                            if !session.partial.isEmpty {
                                Text(session.partial)
                                    .foregroundStyle(.secondary)
                                    .frame(maxWidth: .infinity, alignment: .trailing)
                            }
                        }
                        .padding(.horizontal)
                    }
                    .onChange(of: session.lines.count) { _, _ in
                        if let last = session.lines.last { withAnimation { proxy.scrollTo(last.id, anchor: .bottom) } }
                    }
                }

                if let err = session.errorMessage {
                    Text(err).font(.footnote).foregroundStyle(.red).padding(.horizontal)
                }

                Text(statusText).font(.headline).foregroundStyle(.secondary)

                Button {
                    session.isActive ? session.stop() : session.startChat()
                } label: {
                    Image(systemName: session.isActive ? "stop.fill" : "mic.fill")
                        .font(.system(size: 36, weight: .semibold))
                        .frame(width: 96, height: 96)
                        .background(Circle().fill(session.isActive ? Color.red : Color.blue))
                        .foregroundStyle(.white)
                }
                .padding(.bottom, 8)

                Button("聽今天的早安") { session.startMorning() }
                    .font(.subheadline)
                    .disabled(session.isActive)
                    .padding(.bottom)
            }
            .navigationTitle("Jarvis")
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button { showSettings = true } label: { Image(systemName: "gearshape") }
                }
            }
            .sheet(isPresented: $showSettings) { SettingsView() }
        }
    }

    private var statusText: String {
        switch session.state {
        case .idle: return "按麥克風跟我說話"
        case .thinking: return "想一下…"
        case .speaking: return "說話中"
        case .listening: return "我在聽"
        }
    }

    private func bubble(_ line: JarvisSession.Line) -> some View {
        Text(line.text)
            .padding(10)
            .background(RoundedRectangle(cornerRadius: 12).fill(line.fromJarvis ? Color(.secondarySystemBackground) : Color.blue.opacity(0.15)))
            .frame(maxWidth: .infinity, alignment: line.fromJarvis ? .leading : .trailing)
    }
}

struct SettingsView: View {
    @Environment(\.dismiss) private var dismiss
    @State private var serverURL = JarvisSettings.serverURL
    @State private var token = JarvisSettings.token
    @State private var wakeTime = Calendar.current.date(bySettingHour: JarvisSettings.wakeHour, minute: JarvisSettings.wakeMinute, second: 0, of: Date()) ?? Date()
    @State private var intervalDays = JarvisSettings.intervalDays
    @State private var anchorDate = JarvisSettings.anchorDate
    @State private var alarmsEnabled = JarvisSettings.alarmsEnabled
    @State private var status = ""
    @State private var testing = false

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField("http://192.168.69.135:3000", text: $serverURL)
                        .keyboardType(.URL)
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                    SecureField("APP_API_TOKEN", text: $token)
                    Button(testing ? "測試中…" : "測試連線") { Task { await testConnection() } }
                        .disabled(testing)
                } header: {
                    Text("伺服器")
                }

                Section {
                    Toggle("叫醒我", isOn: $alarmsEnabled)
                    DatePicker("時間", selection: $wakeTime, displayedComponents: .hourAndMinute)
                    Stepper("每 \(intervalDays) 天一次", value: $intervalDays, in: 1...7)
                    DatePicker("從這天開始", selection: $anchorDate, displayedComponents: .date)
                    Button("儲存並排鬧鐘") { Task { await saveAlarms() } }
                } header: {
                    Text("早安鬧鐘")
                } footer: {
                    Text("已排 \(AlarmScheduler.scheduledCount) 個（\(AlarmScheduler.mode == .alarmKit ? "系統鬧鐘" : "通知模式：AlarmKit 不能用，改用一般通知，點通知叫出 Jarvis")）。每天第一次打開 App 會自動補排到 30 天後。")
                }

                if !status.isEmpty {
                    Section { Text(status) }
                }
            }
            .navigationTitle("設定")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button("完成") { saveBasics(); dismiss() }
                }
            }
        }
    }

    private func saveBasics() {
        JarvisSettings.serverURL = serverURL
        JarvisSettings.token = token
        let c = Calendar.current.dateComponents([.hour, .minute], from: wakeTime)
        JarvisSettings.wakeHour = c.hour ?? 7
        JarvisSettings.wakeMinute = c.minute ?? 0
        JarvisSettings.intervalDays = intervalDays
        JarvisSettings.anchorDate = anchorDate
        JarvisSettings.alarmsEnabled = alarmsEnabled
    }

    private func testConnection() async {
        saveBasics()
        testing = true
        defer { testing = false }
        do {
            let brief = try await ServerClient.morningBrief()   // 用快的模板版測連線
            status = "連線成功 ✅\n\(brief.prefix(80))…"
        } catch {
            status = "連線失敗：\(error.localizedDescription)"
        }
    }

    private func saveAlarms() async {
        saveBasics()
        do {
            let n = try await AlarmScheduler.reschedule()
            if alarmsEnabled, let first = AlarmScheduler.upcomingDates().first {
                let f = DateFormatter()
                f.dateFormat = "M/d（EEE）HH:mm"
                f.locale = Locale(identifier: "zh_TW")
                let how = AlarmScheduler.mode == .alarmKit ? "系統鬧鐘" : "通知（AlarmKit 不能用）"
                status = "排好 \(n) 個\(how)，下一次：\(f.string(from: first))"
            } else {
                status = "鬧鐘已全部取消"
            }
        } catch {
            status = "排鬧鐘失敗：\(error.localizedDescription)"
        }
    }
}
