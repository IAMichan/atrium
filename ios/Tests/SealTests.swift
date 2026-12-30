import CryptoKit
import XCTest

final class SealTests: XCTestCase {
    /// The example of RFC 8291, appendix A, as in core/internal/push/push_test.go.
    private let key = "q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94"
    private let auth = "BTBZMqHH6r4Tts7J_aSIgg"
    private let sealed =
        "DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN"

    private func keys() throws -> PushKeys {
        try PushKeys(raw: XCTUnwrap(Data(base64URL: key)) + XCTUnwrap(Data(base64URL: auth)))
    }

    func testOpensTheExampleOfTheStandard() throws {
        let body = try XCTUnwrap(Data(base64URL: sealed))
        let plain = try Seal.open(body, with: keys())
        XCTAssertEqual(
            String(decoding: plain, as: UTF8.self), "When I grow up, I want to be a watermelon")
    }

    func testRefusesWhatWasChangedOrIsForAnotherDevice() throws {
        var body = try XCTUnwrap(Data(base64URL: sealed))
        XCTAssertThrowsError(try Seal.open(body, with: PushKeys()))
        XCTAssertThrowsError(try Seal.open(body.prefix(60), with: keys()))
        body[100] ^= 1
        XCTAssertThrowsError(try Seal.open(body, with: keys()))
    }

    func testKeysComeBackTheSame() throws {
        let made = PushKeys()
        let again = try PushKeys(raw: made.raw)
        XCTAssertEqual(again.open, made.open)
        XCTAssertEqual(again.auth, made.auth)
        XCTAssertEqual(made.open.count, 65)
        XCTAssertEqual(made.auth.count, 16)
    }

    func testOpensAPicture() throws {
        let key = SymmetricKey(size: .bits256)
        let sealed = try XCTUnwrap(AES.GCM.seal(Data("jpeg".utf8), using: key).combined)
        let raw = key.withUnsafeBytes { Data($0) }
        XCTAssertEqual(try Seal.openPicture(sealed, key: raw), Data("jpeg".utf8))
    }

    func testBase64OfAddresses() {
        for count in 0..<9 {
            let data = Data((0..<count).map { UInt8(250 + $0 % 6) })
            XCTAssertEqual(Data(base64URL: data.base64URL), data)
        }
    }
}
