import XCTest

final class NoteTests: XCTestCase {
    private func note(_ json: String) throws -> Note {
        try JSONDecoder().decode(Note.self, from: Data(json.utf8))
    }
    private func shown(_ json: String) throws -> Shown {
        Shown(id: "1", info: try note(json).info)
    }

    func testTagsAreThoseOfTheServiceWorker() throws {
        XCTAssertEqual(try note(#"{"chat":"c","message":"m"}"#).tag, "c#m")
        XCTAssertEqual(try note(#"{"chat":"c"}"#).tag, "c")
        XCTAssertEqual(try note(#"{"mail":"mail:1"}"#).tag, "mail:1")
        XCTAssertEqual(try note(#"{"event":"event:1"}"#).tag, "event:1")
        XCTAssertEqual(try note("{}").tag, "atrium")
    }

    func testAReadTakesTheChatAwayUpToItsBatch() throws {
        let one = try shown(#"{"chat":"c","message":"m","batch":5}"#)
        XCTAssertTrue(one.goes(with: try note(#"{"chat":"c","read":true,"batch":5}"#)))
        XCTAssertFalse(one.goes(with: try note(#"{"chat":"c","read":true,"batch":4}"#)))
        XCTAssertFalse(one.goes(with: try note(#"{"chat":"other","read":true,"batch":9}"#)))
        XCTAssertFalse(one.goes(with: try note(#"{"chat":"c","message":"n","batch":6}"#)))
        let loose = try shown(#"{"chat":"c","message":"m","loose":true}"#)
        XCTAssertFalse(loose.goes(with: try note(#"{"chat":"c","read":true,"batch":5}"#)))
    }

    func testMailGoesByItsTag() throws {
        let mail = try shown(#"{"mail":"mail:1","ids":["1"],"batch":3}"#)
        XCTAssertTrue(mail.goes(with: try note(#"{"mail":"mail:1","read":true}"#)))
        XCTAssertFalse(mail.goes(with: try note(#"{"mail":"mail:2","read":true}"#)))
    }

    func testANewerNotificationClearsWhatWasRead() throws {
        let one = try shown(#"{"chat":"c","message":"m","batch":5}"#)
        XCTAssertTrue(one.goes(with: try note(#"{"chat":"d","message":"x","cleared":[4,5]}"#)))
        XCTAssertFalse(one.goes(with: try note(#"{"chat":"d","message":"x","cleared":[4]}"#)))
    }

    func testOnlyTheRingingStops() throws {
        let over = try note(#"{"chat":"c","read":true,"ring":true,"batch":-1}"#)
        XCTAssertTrue(try shown(#"{"chat":"c","ring":true,"loose":true}"#).goes(with: over))
        XCTAssertFalse(try shown(#"{"chat":"c","loose":true}"#).goes(with: over))
        XCTAssertFalse(try shown(#"{"chat":"c","message":"m"}"#).goes(with: over))
    }

    func testOnlySafeLinksToMeetings() throws {
        XCTAssertNil(try note(#"{"event":"e","join":"javascript:1"}"#).info["join"])
        XCTAssertNotNil(try note(#"{"event":"e","join":"https://meet.example"}"#).info["join"])
    }
}

final class SharedTests: XCTestCase {
    override func tearDown() { Shared.drop() }

    func testAFileComesBackInParts() throws {
        let folder = try Shared.start()
        let data = Data((0..<(Shared.part + 10)).map { UInt8($0 % 251) })
        try data.write(to: folder.appending(path: "0"))
        var shared = Shared()
        shared.files = [.init(name: "a.bin", type: "a/b", size: data.count, place: "0")]
        try shared.save()
        let waiting = try XCTUnwrap(Shared.waiting())
        let first = try waiting.read(file: 0, from: 0)
        XCTAssertEqual(first.count, Shared.part)
        XCTAssertEqual(first + (try waiting.read(file: 0, from: first.count)), data)
        XCTAssertThrowsError(try waiting.read(file: 1, from: 0))
        XCTAssertNil(Shared.waiting(now: Date(timeIntervalSinceNow: Shared.keep + 1)))
        XCTAssertNil(Shared.waiting())
    }
}
