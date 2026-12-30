import CryptoKit
import UserNotifications
import XCTest

final class NotifyTests: XCTestCase {
    private var before: (PushKeys?, String?, Int) = (nil, nil, 0)
    private let keys = PushKeys()

    override func setUp() {
        before = (Keep.keys, Keep.quiet, Keep.badge)
        Keep.keys = keys
        Keep.quiet = nil
        Keep.badge = 2
    }
    override func tearDown() {
        Keep.keys = before.0
        Keep.quiet = before.1
        Keep.badge = before.2
    }

    /// Seals as core/internal/push/crypto.go.
    private func seal(_ note: String, for keys: PushKeys) throws -> String {
        let once = P256.KeyAgreement.PrivateKey()
        let from = once.publicKey.x963Representation
        let input = try once.sharedSecretFromKeyAgreement(with: keys.key.publicKey)
            .hkdfDerivedSymmetricKey(
                using: SHA256.self, salt: keys.auth,
                sharedInfo: Data("WebPush: info\0".utf8) + keys.open + from, outputByteCount: 32)
        let salt = Data((0..<16).map { _ in UInt8.random(in: 0...255) })
        func derive(_ what: String, _ count: Int) -> SymmetricKey {
            HKDF<SHA256>.deriveKey(
                inputKeyMaterial: input, salt: salt,
                info: Data("Content-Encoding: \(what)\0".utf8), outputByteCount: count)
        }
        let nonce = try AES.GCM.Nonce(data: derive("nonce", 12).withUnsafeBytes { Data($0) })
        let box = try AES.GCM.seal(
            Data(note.utf8) + [2], using: derive("aes128gcm", 16), nonce: nonce)
        let head = salt + Data([0, 0, 16, 0, 65]) + from
        return (head + box.ciphertext + box.tag).base64EncodedString()
    }

    private func shown(_ note: String, for other: PushKeys? = nil) async throws
        -> UNNotificationContent
    {
        let old = UNMutableNotificationContent()
        old.title = "Atrium"
        old.body = "Something new"
        old.userInfo = ["m": try seal(note, for: other ?? keys)]
        let request = UNNotificationRequest(identifier: "1", content: old, trigger: nil)
        let service = NotificationService()
        return await withCheckedContinuation { done in
            service.didReceive(request) { done.resume(returning: $0) }
        }
    }

    func testShowsWhoWroteAndWhat() async throws {
        let one = try await shown(#"{"title":"Ada","body":"Hello","chat":"c","message":"m","batch":5}"#)
        XCTAssertEqual(one.title, "Ada")
        XCTAssertEqual(one.body, "Hello")
        XCTAssertEqual(one.threadIdentifier, "c")
        XCTAssertEqual(one.userInfo["tag"] as? String, "c#m")
        XCTAssertNil(one.userInfo["m"])
        XCTAssertEqual(one.badge, 3)
    }

    func testACallRingsAndDoesNotCount() async throws {
        let one = try await shown(#"{"title":"Ada","body":"Call","chat":"c","ring":true,"loose":true}"#)
        XCTAssertEqual(one.sound, UNNotificationSound(named: .init("ring.wav")))
        XCTAssertEqual(one.interruptionLevel, .timeSensitive)
        XCTAssertEqual(one.badge, 2)
        XCTAssertNotNil(Bundle.main.url(forResource: "ring", withExtension: "wav"))
    }

    func testSaysNothingWithAPasscode() async throws {
        Keep.quiet = "Unlock to see what is new"
        let one = try await shown(
            #"{"title":"Ada","body":"Hello","chat":"c","join":"https://meet.example"}"#)
        XCTAssertEqual(one.title, "Atrium")
        XCTAssertEqual(one.body, "Unlock to see what is new")
        XCTAssertNil(one.userInfo["join"])
    }

    func testKeepsTheWordsOfTheAppWhenItCannotOpen() async throws {
        let one = try await shown(#"{"title":"Ada"}"#, for: PushKeys())
        XCTAssertEqual(one.title, "Atrium")
        XCTAssertEqual(one.body, "Something new")
    }
}
