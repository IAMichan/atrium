import XCTest

final class RecentTests: XCTestCase {
    func testTakesOnlyWhatIsAChat() throws {
        let one = try XCTUnwrap(Recent(["id": "c1", "title": "Ada", "unread": 2]))
        XCTAssertEqual([one.id, one.title], ["c1", "Ada"])
        XCTAssertEqual(one.unread, 2)
        XCTAssertNil(Recent(["id": "", "title": "Ada"]))
        XCTAssertNil(Recent(["title": "Ada"]))
        XCTAssertNil(Recent("c1"))
        XCTAssertEqual(Recent(["id": "c1", "title": "Ada", "unread": -4])?.unread, 0)
    }

    func testKeepsTheList() throws {
        let before = Keep.recents
        defer { Keep.recents = before }
        let one = try XCTUnwrap(Recent(["id": "c1", "title": "Ada", "unread": 2]))
        Keep.recents = [one]
        XCTAssertEqual(Keep.recents, [one])
        Keep.recents = []
        XCTAssertEqual(Keep.recents, [])
    }

    func testFindsTheWayBack() {
        XCTAssertEqual(Way.wanted(Way.chat("wa:1 2&x=#?")), ["chat": "wa:1 2&x=#?"])
        XCTAssertEqual(Way.wanted(Way.newChat), ["start": "new-chat"])
        XCTAssertEqual(Way.wanted(Way.search), ["start": "search"])
        XCTAssertNil(Way.wanted(URL(string: "atrium://settings")!))
        XCTAssertNil(Way.wanted(URL(string: "https://chat?id=1")!))
    }
}
