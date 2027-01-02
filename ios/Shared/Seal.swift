import CryptoKit
import Foundation

/// The keys of this device for notifications. An Atrium seals a message for them
/// (core/internal/push/crypto.go), so that neither the server nor Apple can read it.
struct PushKeys {
    let key: P256.KeyAgreement.PrivateKey
    let auth: Data

    init() {
        key = P256.KeyAgreement.PrivateKey()
        auth = SymmetricKey(size: .bits128).withUnsafeBytes { Data($0) }
    }

    init(raw: Data) throws {
        guard raw.count == 48 else { throw SealError.wrong }
        key = try P256.KeyAgreement.PrivateKey(rawRepresentation: raw.prefix(32))
        auth = Data(raw.suffix(16))
    }

    var raw: Data { key.rawRepresentation + auth }
    var open: Data { key.publicKey.x963Representation }
}

enum SealError: Error { case wrong }

enum Seal {
    /// Opens a message of one record (RFC 8291, aes128gcm of RFC 8188).
    static func open(_ body: Data, with keys: PushKeys) throws -> Data {
        let body = Data(body) // so that it counts from 0
        guard body.count > 21 + 65 + 16, body[20] == 65 else { throw SealError.wrong }
        let salt = body[0..<16], sender = body[21..<86], sealed = body[86...]
        let secret = try keys.key.sharedSecretFromKeyAgreement(
            with: P256.KeyAgreement.PublicKey(x963Representation: sender))
        let input = secret.hkdfDerivedSymmetricKey(
            using: SHA256.self, salt: keys.auth,
            sharedInfo: Data("WebPush: info\0".utf8) + keys.open + sender, outputByteCount: 32)
        func derive(_ what: String, _ count: Int) -> SymmetricKey {
            HKDF<SHA256>.deriveKey(
                inputKeyMaterial: input, salt: salt,
                info: Data("Content-Encoding: \(what)\0".utf8), outputByteCount: count)
        }
        let nonce = derive("nonce", 12).withUnsafeBytes { Data($0) }
        let plain = try AES.GCM.open(
            AES.GCM.SealedBox(
                nonce: AES.GCM.Nonce(data: nonce), ciphertext: sealed.dropLast(16),
                tag: sealed.suffix(16)),
            using: derive("aes128gcm", 16))
        // Zeros can follow the 2 that ends the last record.
        guard let end = plain.lastIndex(where: { $0 != 0 }), plain[end] == 2 else {
            throw SealError.wrong
        }
        return plain[..<end]
    }

    /// Opens a photo that an Atrium left on the server (core/internal/push/picture.go).
    static func openPicture(_ sealed: Data, key: Data) throws -> Data {
        try AES.GCM.open(AES.GCM.SealedBox(combined: sealed), using: SymmetricKey(data: key))
    }
}

extension Data {
    init?(base64URL text: String) {
        var text = text.replacingOccurrences(of: "-", with: "+")
            .replacingOccurrences(of: "_", with: "/")
        text = text.trimmingCharacters(in: CharacterSet(charactersIn: "="))
        text += String(repeating: "=", count: (4 - text.count % 4) % 4)
        self.init(base64Encoded: text)
    }

    var base64URL: String {
        base64EncodedString().replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }
}
