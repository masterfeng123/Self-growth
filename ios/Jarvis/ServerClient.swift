import Foundation

/// 跟 Self-growth 伺服器溝通（經 Tailscale 內網）
struct ServerClient {
    struct ChatTurn: Codable {
        let role: String   // "user" | "model"（跟伺服器的 ChatMessage 一致）
        let text: String
    }

    enum ClientError: LocalizedError {
        case notConfigured
        case badStatus(Int)
        case badResponse

        var errorDescription: String? {
            switch self {
            case .notConfigured: return "還沒設定伺服器網址或 token"
            case .badStatus(let code): return code == 401 ? "token 不對" : "伺服器回應錯誤（\(code)）"
            case .badResponse: return "伺服器回傳的內容看不懂"
            }
        }
    }

    private static func baseURL() throws -> URL {
        var raw = JarvisSettings.serverURL
        while raw.hasSuffix("/") { raw.removeLast() }
        guard !raw.isEmpty, !JarvisSettings.token.isEmpty, let url = URL(string: raw) else {
            throw ClientError.notConfigured
        }
        return url
    }

    private static let session: URLSession = {
        let config = URLSessionConfiguration.default
        // claude -p 有時要 20~60 秒
        config.timeoutIntervalForRequest = 120
        config.timeoutIntervalForResource = 150
        return URLSession(configuration: config)
    }()

    /// Jarvis 早安：AI 依今天資料寫的一段話（已經會以問句結尾）。
    /// 回傳 (內容, 是否為 AI 版)；AI 版失敗就退回固定模板。
    static func jarvisMorning() async throws -> (text: String, isAI: Bool) {
        do {
            return (try await fetchText(path: "api/brief/jarvis"), true)
        } catch {
            return (try await morningBrief(), false)
        }
    }

    /// 今天的早安內容（固定模板，純文字，可直接唸）
    static func morningBrief() async throws -> String {
        try await fetchText(path: "api/brief/today")
    }

    private static func fetchText(path: String) async throws -> String {
        var comps = URLComponents(url: try baseURL().appendingPathComponent(path), resolvingAgainstBaseURL: false)!
        comps.queryItems = [URLQueryItem(name: "token", value: JarvisSettings.token)]
        let (data, response) = try await session.data(from: comps.url!)
        try check(response)
        guard let text = String(data: data, encoding: .utf8), !text.isEmpty else { throw ClientError.badResponse }
        return text
    }

    /// 跟助理說一句話（伺服器會順便幫你記帳、記行程、打卡…）
    static func chat(_ message: String, history: [ChatTurn]) async throws -> String {
        var request = URLRequest(url: try baseURL().appendingPathComponent("api/ai/chat"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue(JarvisSettings.token, forHTTPHeaderField: "x-app-token")
        struct Body: Encodable { let message: String; let history: [ChatTurn] }
        request.httpBody = try JSONEncoder().encode(Body(message: message, history: history))

        let (data, response) = try await session.data(for: request)
        try check(response)
        struct Reply: Decodable {
            struct Payload: Decodable { let reply: String }
            let success: Bool
            let data: Payload?
            let message: String?
        }
        let decoded = try JSONDecoder().decode(Reply.self, from: data)
        guard decoded.success, let reply = decoded.data?.reply else { throw ClientError.badResponse }
        return reply
    }

    private static func check(_ response: URLResponse) throws {
        guard let http = response as? HTTPURLResponse else { throw ClientError.badResponse }
        guard (200..<300).contains(http.statusCode) else { throw ClientError.badStatus(http.statusCode) }
    }
}
