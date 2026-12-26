import XCTest

/// Uses the website in Safari on an iPhone, with the pickers and questions that iOS itself shows.
final class PhoneTests: XCTestCase {
    private let safari = XCUIApplication(bundleIdentifier: "com.apple.mobilesafari")
    private var web: XCUIElement { safari.webViews.firstMatch }
    private let site: String = {
        let address = ProcessInfo.processInfo.environment["SITE"] ?? "https://020zero.github.io/drop/"
        return address.hasSuffix("/") ? address : address + "/"
    }()

    override func setUp() { continueAfterFailure = false }
    override func tearDown() { safari.terminate() } // a menu that is still open would be in the way of the next test

    private func say(_ text: String) { print("SAY \(name.split(separator: " ").last ?? "") \(text)") }

    private func shot(_ title: String) {
        let picture = XCTAttachment(screenshot: XCUIScreen.main.screenshot())
        picture.name = "\(name.split(separator: " ").last?.dropLast() ?? "")-\(title)"
        picture.lifetime = .keepAlways
        add(picture)
    }

    /// What is on screen, for finding out why something is missing.
    private func outline(_ element: XCUIElement, _ most: Int = 6000) {
        for line in element.debugDescription.split(separator: "\n").filter({ $0.contains("label:") || $0.contains("identifier:") || $0.contains("Button") }).map({ $0.trimmingCharacters(in: .whitespaces) }).joined(separator: "\n").prefix(most).split(separator: "\n") { print("   . \(line)") }
    }

    private func open(_ path: String = "") {
        XCUIDevice.shared.system.open(URL(string: site + path)!)
        XCTAssertTrue(safari.wait(for: .runningForeground, timeout: 90))
        if !web.buttons["Choose files"].waitForExistence(timeout: 60) { shot("not-open"); outline(safari); XCTFail("the page did not open") }
        sleep(1)
    }

    private func first(_ elements: [XCUIElement], within seconds: TimeInterval) -> XCUIElement? {
        let until = Date().addingTimeInterval(seconds)
        repeat {
            if let found = elements.first(where: { $0.exists && $0.isHittable }) { return found }
            usleep(300_000)
        } while Date() < until
        return nil
    }

    /// A control of the page by its whole name. iOS calls a button that stays pressed a switch.
    private func control(_ name: String) -> XCUIElement {
        let kinds: [XCUIElement.ElementType] = [.button, .switch, .toggle, .checkBox, .radioButton, .comboBox, .popUpButton, .menuButton]
        return web.descendants(matching: .any).matching(NSPredicate(format: "label == %@ AND elementType IN %@", name, kinds.map { NSNumber(value: $0.rawValue) })).firstMatch
    }

    /// Every part of the page with its words and its place, asked for in one go. Asking iOS for one after the other can take minutes.
    private func parts() -> [XCUIElementSnapshot] {
        guard let page = try? web.snapshot() else { return [] }
        var all: [XCUIElementSnapshot] = []
        func add(_ part: XCUIElementSnapshot) { all.append(part); part.children.forEach(add) }
        add(page)
        return all
    }

    private func words() -> String { parts().filter { $0.elementType == .staticText && !$0.label.isEmpty }.prefix(40).map(\.label).joined(separator: " | ").prefix(500).description }

    private func named(_ start: String) -> [XCUIElement] {
        let wanted = NSPredicate(format: "label BEGINSWITH %@ OR identifier BEGINSWITH %@", start, start)
        return [safari.cells.matching(wanted).firstMatch, safari.staticTexts.matching(wanted).firstMatch]
    }

    /// Opens the page's menu for choosing files. On a slow Mac the page can be seen before its buttons work.
    private func askForFiles(_ ways: [XCUIElement]) -> XCUIElement? {
        for _ in 1...3 {
            web.buttons["Choose files"].tap()
            if let way = first(ways, within: 10) { return way }
        }
        shot("no-menu"); outline(safari); XCTFail("no menu for choosing files")
        return nil
    }

    /// Opens iOS' list of files at the place where the test's files are.
    private func openFiles(with file: String) -> XCUIElement? {
        guard let menu = askForFiles([safari.buttons["Choose Files"], safari.buttons["Choose File"], safari.buttons["Browse"]]) else { return nil }
        menu.tap()
        for _ in 0..<8 {
            if let hit = first(named(file), within: 3) { return hit }
            guard let next = first([safari.cells["On My iPhone"], safari.cells.staticTexts["On My iPhone"], safari.tabBars.buttons["Browse"], safari.buttons["Browse"]], within: 2) else { continue }
            usleep(700_000) // the list may still be moving
            if next.exists && next.isHittable { next.tap() }
        }
        shot("no-file"); outline(safari); XCTFail("\(file) is not in the list")
        return nil
    }

    private func pickFile(_ file: String) {
        openFiles(with: String(file.split(separator: ".").first!))?.tap()
        for press in 1...4 { // iOS 26.5 ignores these presses at times
            guard let done = first([safari.buttons["Open"], safari.navigationBars.buttons["Open"]], within: press == 1 ? 20 : 3) else {
                if press == 1 { shot("no-open"); outline(safari); XCTFail("iOS does not let \(file) be chosen") } else if press > 2 { say("opened with press \(press - 1)") }
                return
            }
            if press == 1 { shot("file-picked") }
            done.tap(); sleep(2)
        }
        XCTFail("iOS does not open \(file)")
    }

    /// Which kinds iOS lets the reader choose. It greys out what it does not know, unless the page takes everything.
    func test1Kinds() {
        for page in ["", "audio-converter/"] {
            open(page)
            guard let folder = openFiles(with: "kinds") else { return }
            folder.tap(); sleep(6)
            var seen: [String: Bool] = [:]
            for part in 1...4 {
                for cell in safari.cells.allElementsBoundByIndex { seen[String(cell.label.split(separator: ",").first ?? "")] = cell.isEnabled }
                shot("kinds-\(page.isEmpty ? "start" : "audio")-\(part)")
                safari.swipeUp(); sleep(1)
            }
            say("\(page) can be chosen: \(seen.filter(\.value).keys.sorted()), greyed out: \(seen.filter { !$0.value }.keys.sorted())")
            XCTAssertTrue(seen.count > 20 && !seen.values.contains(false), "iOS greys out some files")
            safari.terminate()
        }
    }

    /// kind is "Video" or "Photo", as iOS describes what is in the library. There is one video of eight seconds and a longer one.
    private func pickFromPhotos(_ kind: String, long: Bool = false) {
        guard let menu = askForFiles([safari.buttons["Photo Library"]]) else { return }
        menu.tap()
        let grid = safari.images.matching(NSPredicate(format: kind == "Photo" ? "label BEGINSWITH 'Photo'" : "label BEGINSWITH 'Video' AND \(long ? "NOT " : "")label CONTAINS 'eight seconds'"))
        guard grid.firstMatch.waitForExistence(timeout: 120) else { shot("no-photos"); outline(safari); return XCTFail("the photo library shows nothing") }
        sleep(2)
        say("library: \(grid.allElementsBoundByIndex.map(\.label).prefix(8))")
        grid.firstMatch.coordinate(withNormalizedOffset: CGVector(dx: 0.5, dy: 0.5)).tap()
        shot("photo-picked")
        if let done = first([safari.buttons["Add"], safari.buttons["Done"], safari.navigationBars.buttons["Add"]], within: 4) { done.tap() }
    }

    /// iOS converts a video from the library before it hands it over. A simulator needs the better part of a minute for that, and minutes the first time.
    private func waitForChoices(_ seconds: TimeInterval = 300) {
        let start = Date()
        if !control("Video").waitForExistence(timeout: seconds) { shot("not-read"); say("page: \(words())"); outline(web); XCTFail("the file was not read") }
        say(String(format: "read after %.1f s: %@", Date().timeIntervalSince(start), words()))
    }

    private func choose(_ label: String, _ value: String) {
        let named = web.descendants(matching: .any).matching(NSPredicate(format: "label == %@", label))
        guard let box = control(label).waitForExistence(timeout: 5) ? control(label) : first(named.allElementsBoundByIndex, within: 2) else { shot("no-choice"); outline(web); return XCTFail("no choice of \(label)") }
        box.tap()
        usleep(900_000)
        // The list lies over the page and comes last in it, so a link below with the same beginning cannot be meant.
        let screen = safari.frame
        guard let place = parts().last(where: { $0.label.hasPrefix(value) && $0.elementType != .link && screen.contains($0.frame) && !$0.frame.isEmpty })?.frame else { shot("no-option"); outline(web); return XCTFail("no \(value)") }
        safari.coordinate(withNormalizedOffset: .zero).withOffset(CGVector(dx: place.midX, dy: place.midY)).tap()
        usleep(600_000)
    }

    private var submit: XCUIElement { web.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Convert' OR label BEGINSWITH 'Download '")).firstMatch }

    /// Safari lays tips of its own over the page, and a press that closes one of them does not reach the button.
    private func begin() {
        for press in 1...3 {
            submit.tap()
            if web.staticTexts.matching(NSPredicate(format: "label BEGINSWITH 'Queue'")).firstMatch.waitForExistence(timeout: 15) { return }
            shot("no-start-\(press)")
        }
        XCTFail("nothing started")
    }

    /// Safari asks before it keeps a file.
    @discardableResult private func finish(within seconds: TimeInterval) -> Bool {
        let start = Date()
        let ask = safari.buttons["Download"]
        while Date().timeIntervalSince(start) < seconds {
            if ask.exists && ask.isHittable {
                say(String(format: "Safari asks after %.1f s: %@", Date().timeIntervalSince(start), safari.staticTexts.matching(NSPredicate(format: "label CONTAINS 'download'")).allElementsBoundByIndex.map(\.label).description))
                shot("asks")
                ask.tap()
                sleep(4)
                shot("saved")
                return true
            }
            if web.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Retry'")).firstMatch.exists { shot("failed"); XCTFail("the row says: \(words())"); return false }
            usleep(400_000)
        }
        shot("nothing")
        say("page: \(words())")
        outline(safari, 2500)
        XCTFail("Safari did not ask to save anything within \(Int(seconds)) s")
        return false
    }

    func test1Facts() {
        XCUIDevice.shared.system.open(URL(string: "http://localhost:8140/facts.html")!)
        XCTAssertTrue(safari.wait(for: .runningForeground, timeout: 90))
        _ = web.staticTexts["done"].waitForExistence(timeout: 60)
        say(web.staticTexts.allElementsBoundByIndex.map(\.label).joined(separator: " "))
    }

    func test2FirstLook() { open(); shot("start"); outline(web, 3000) }

    func test3VideoFromLibraryToMP3() {
        open(); pickFromPhotos("Video"); waitForChoices(); shot("chosen")
        control("Audio").tap(); choose("Format", "MP3"); shot("ready")
        begin(); finish(within: 240)
    }

    func test4VideoCompressed() { open("video-compressor/"); pickFromPhotos("Video"); waitForChoices(); shot("chosen"); begin(); finish(within: 300) }

    // DROP remembers what was chosen last, so each of these says again that it wants a video.
    func test4VideoTo360p() { open(); pickFromPhotos("Video"); waitForChoices(); control("Video").tap(); choose("Quality", "360p"); begin(); finish(within: 300) }

    /// iPhones do not play these, and do not know what they are.
    func test4Mkv() { open(); pickFile("a-film.mkv"); waitForChoices(); shot("chosen"); control("Video").tap(); choose("Format", "MP4"); begin(); finish(within: 180) }

    func test4Song() { open("audio-converter/"); pickFile("a-song.mp3"); waitForChoices(); shot("chosen"); choose("Format", "WAV"); begin(); finish(within: 120) }

    func test5HeicFromLibrary() { open(); pickFromPhotos("Photo"); waitForChoices(); shot("chosen"); choose("Format", "JPG"); begin(); finish(within: 90) }

    func test5HeicFromFiles() { open(); pickFile("heic12.HEIC"); waitForChoices(); shot("chosen"); choose("Format", "JPG"); begin(); finish(within: 90) }

    func test6LargePhoto() { open(); pickFile("photo48.jpg"); waitForChoices(); shot("chosen"); choose("Format", "JPG"); begin(); finish(within: 120) }

    func test6PhotoToWebp() { open(); pickFile("photo12.jpg"); waitForChoices(); choose("Format", "WEBP"); begin(); finish(within: 120) }

    func test7CancelAndRetry() {
        open(); pickFromPhotos("Video", long: true); waitForChoices(); control("Video").tap(); choose("Quality", "480p"); begin()
        let cancel = web.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Cancel'")).firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 10)); sleep(1); cancel.tap()
        let retry = web.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Retry'")).firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 10)); say("cancelled: \(words())"); sleep(2)
        XCTAssertFalse(safari.buttons["Download"].exists, "a cancelled conversion was saved")
        retry.tap(); finish(within: 300)
    }

    func test8InTheBackground() {
        open(); pickFromPhotos("Video", long: true); waitForChoices(); control("Video").tap(); choose("Quality", "480p"); begin(); sleep(2)
        say("before: \(words())")
        XCUIDevice.shared.press(.home); sleep(25); safari.activate(); sleep(1)
        say("after 25 s elsewhere: \(words())"); shot("back")
        finish(within: 420)
    }

    func test9LargeVideoToMP3() { open(); pickFile("huge.mp4"); waitForChoices(); control("Audio").tap(); choose("Format", "MP3"); begin(); finish(within: 600) }

    func testALink() {
        open()
        let field = web.textViews.firstMatch, link = "https://bsky.app/profile/blender.org/post/3n2lt5lsynl2b"
        field.tap(); field.typeText(link)
        for _ in 0..<60 where !(field.value as? String ?? "").contains(link) { sleep(1) } // a slow Mac is still typing
        if let done = first([safari.toolbars.buttons["Done"], safari.buttons["Done"]], within: 5) { done.tap(); sleep(2) } // or the keyboard's suggestions lie where the button was
        waitForChoices(); shot("read"); begin(); finish(within: 120)
    }

    // -- the website with a DROP server behind the same address

    private let small = "https://download.blender.org/durian/trailer/sintel_trailer-480p.mp4" // Sintel, (c) Blender Foundation, CC BY 3.0

    private func enter(_ link: String) {
        open()
        let field = web.textViews.firstMatch
        field.tap(); field.typeText(link)
        for _ in 0..<60 where !(field.value as? String ?? "").contains(link) { sleep(1) } // a slow Mac is still typing
        if let done = first([safari.toolbars.buttons["Done"], safari.buttons["Done"]], within: 5) { done.tap(); sleep(2) }
    }
    private func save(_ link: String, as mode: String, _ format: String, _ quality: String? = nil) {
        enter(link)
        let start = Date(), read = web.buttons["Clear"], again = web.buttons["Try again"]
        while !read.exists && !again.exists && Date().timeIntervalSince(start) < 150 { usleep(400_000) }
        say(String(format: "read after %.1f s: %@", Date().timeIntervalSince(start), words()))
        if !read.exists { shot("not-read"); return XCTFail("the link was not read") }
        control(mode).tap(); choose("Format", format)
        if let quality { choose("Quality", quality) }
        shot("ready"); begin()
    }
    func testSLinkToMP4() { save(small, as: "Video", "MP4"); finish(within: 240) }
    func testSLinkToMP3() { save(small, as: "Audio", "MP3"); finish(within: 240) }
    func testSCancelAndRetry() {
        save(small.replacingOccurrences(of: "480p", with: "1080p"), as: "Video", "WEBM", "Up to 360p")
        let cancel = web.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Cancel'")).firstMatch
        XCTAssertTrue(cancel.waitForExistence(timeout: 20))
        for _ in 1...4 { say("progress: \(words().suffix(220))"); usleep(700_000) }
        shot("progress"); cancel.tap()
        let retry = web.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Retry'")).firstMatch
        XCTAssertTrue(retry.waitForExistence(timeout: 20)); shot("cancelled"); sleep(3)
        XCTAssertFalse(safari.buttons["Download"].exists, "a cancelled download was saved")
        retry.tap(); sleep(2); finish(within: 420)
    }
    func testSYouTubeShort() { save("https://www.youtube.com/shorts/MT8tg5b3b8E", as: "Video", "MP4"); finish(within: 240) }
    func testSReel() { save("https://www.instagram.com/reel/DhDcixoBYKn/", as: "Video", "MP4"); finish(within: 240) }

    func testBYouTube() {
        open()
        let field = web.textViews.firstMatch
        field.tap(); field.typeText("https://www.youtube.com/watch?v=aqz-KE-bpKQ"); sleep(3); shot("youtube"); say("page: \(words())")
    }
}
