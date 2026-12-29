import XCTest

final class SwipeTest: XCTestCase {
  func testSwipeFromTheLeftOpensTheMenu() {
    continueAfterFailure = false
    let app = XCUIApplication()
    app.launch()
    let web = app.webViews.firstMatch
    let inMenu = web.links["Schedule"], back = named(web, "Back")
    let latest = web.links["View all"].firstMatch
    XCTAssert(named(web, "Menu").waitForExistence(timeout: 90), "Koma opens")
    XCTAssert(latest.waitForExistence(timeout: 60), "the home page fills")

    swipe(app)
    XCTAssert(inMenu.waitForExistence(timeout: 5), "the swipe opens the menu")
    XCTAssertFalse(back.exists, "there is nothing to go back to yet")
    keep(app, "menu-on-home")
    inMenu.tap()
    XCTAssert(latest.waitForNonExistence(timeout: 20), "the schedule opens")

    swipe(app)
    XCTAssert(back.waitForExistence(timeout: 5), "the menu has a way back")
    keep(app, "menu-with-back")
    back.tap()
    XCTAssert(latest.waitForExistence(timeout: 20), "back goes to the home page")

    // Once more from the first page: there must be no splash behind it.
    swipe(app)
    XCTAssert(back.waitForExistence(timeout: 5), "the menu opens again")
    back.tap()
    sleep(3)
    XCTAssert(latest.exists && named(web, "Menu").exists, "the splash does not come back")
    keep(app, "still-home")
  }

  /// WebKit does not call every button a button.
  private func named(_ web: XCUIElement, _ label: String) -> XCUIElement {
    web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label)).firstMatch
  }

  private func swipe(_ app: XCUIApplication) {
    app.coordinate(withNormalizedOffset: CGVector(dx: 0.01, dy: 0.6))
      .press(forDuration: 0.05, thenDragTo: app.coordinate(withNormalizedOffset: CGVector(dx: 0.7, dy: 0.6)))
  }

  private func keep(_ app: XCUIApplication, _ name: String) {
    let picture = XCTAttachment(screenshot: app.screenshot())
    picture.name = name
    picture.lifetime = .keepAlways
    add(picture)
  }
}
