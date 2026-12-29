import UIKit
import UniformTypeIdentifiers
import WebKit

/// Shows Koma's pages and does for them what a page cannot do by itself.
final class PageController: UIViewController {
  private var web: WKWebView!
  private var port = 0
  private var immersive = false
  /// On Koma's own pages a swipe from the left opens the menu. The sign-in pages have only Apple's way back.
  private var signingIn = false { didSet { web.allowsBackForwardNavigationGestures = signingIn } }
  private var savingBackup = false
  private var windowed: [NSLayoutConstraint] = []
  private var full: [NSLayoutConstraint] = []
  private let awake = Awake()
  private let downloads = Downloads()

  override func viewDidLoad() {
    super.viewDidLoad()
    view.backgroundColor = .black
    let settings = WKWebViewConfiguration()
    settings.allowsInlineMediaPlayback = true
    settings.mediaTypesRequiringUserActionForPlayback = []
    settings.userContentController.add(self, name: "koma")
    settings.userContentController.addUserScript(WKUserScript(source: bridge, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    web = WKWebView(frame: .zero, configuration: settings)
    web.navigationDelegate = self
    web.uiDelegate = self
    web.isOpaque = false
    web.backgroundColor = .black
    web.scrollView.backgroundColor = .black
    web.scrollView.contentInsetAdjustmentBehavior = .never
    web.translatesAutoresizingMaskIntoConstraints = false
    view.addSubview(web)
    let safe = view.safeAreaLayoutGuide
    windowed = [web.topAnchor.constraint(equalTo: safe.topAnchor), web.bottomAnchor.constraint(equalTo: safe.bottomAnchor),
                web.leadingAnchor.constraint(equalTo: safe.leadingAnchor), web.trailingAnchor.constraint(equalTo: safe.trailingAnchor)]
    full = [web.topAnchor.constraint(equalTo: view.topAnchor), web.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            web.leadingAnchor.constraint(equalTo: view.leadingAnchor), web.trailingAnchor.constraint(equalTo: view.trailingAnchor)]
    NSLayoutConstraint.activate(windowed)

    if let splash = Bundle.main.url(forResource: "splash", withExtension: "html") {
      web.loadFileURL(splash, allowingReadAccessTo: splash.deletingLastPathComponent())
    }
    downloads.tell = { [weak self] event in
      if event["mb"] == nil { UIApplication.shared.isIdleTimerDisabled = false }
      self?.call("window.__komaDownload && window.__komaDownload(event)", ["event": event])
    }
    NotificationCenter.default.addObserver(self, selector: #selector(cameBack), name: UIApplication.willEnterForegroundNotification, object: nil)
    waitForServer(until: Date().addingTimeInterval(60))
  }

  private func waitForServer(until limit: Date) {
    // A page asked for while the splash is still on its way in is dropped without a word.
    if let port = Node.port, !web.isLoading {
      self.port = port
      // `-path /watch/1?ep=2` on the command line opens that page, for trying things out.
      let start = UserDefaults.standard.string(forKey: "path").flatMap { URL(string: $0, relativeTo: home) }
      show(start ?? home)
    } else if Date() < limit {
      DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [weak self] in self?.waitForServer(until: limit) }
    } else {
      web.loadHTMLString("<body style='background:#000;color:#fff;font:17px -apple-system;padding:80px 24px;text-align:center'>Koma could not start. Close the app and open it again.", baseURL: nil)
    }
  }

  /// Koma's first page takes the splash's place, so that going back never ends up there.
  private func show(_ page: URL) {
    if web.url?.isFileURL == true { call("location.replace(page)", ["page": page.absoluteString]) }
    else { web.load(URLRequest(url: page)) }
  }

  private var home: URL { URL(string: "http://127.0.0.1:\(port)/")! }

  /// The Wi-Fi may be another one by now.
  @objc private func cameBack() {
    call("window.__komaLan = lan", ["lan": Node.lanAddress()])
  }

  private func call(_ script: String, _ values: [String: Any]) {
    web.callAsyncJavaScript(script, arguments: values, in: nil, in: .page)
  }

  /* ---------- what the page can ask for ---------- */

  /// The page knows the phone app by this object, on Android and here.
  private var bridge: String {
    let version = Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "dev"
    return """
    if (location.hostname === '127.0.0.1') {
      const ask = (name, value) => webkit.messageHandlers.koma.postMessage({ name, value });
      window.__komaLan = '\(Node.lanAddress())';
      window.KomaAndroid = {
        ios: true, version: () => '\(version)', isTv: () => false, lanAddress: () => window.__komaLan,
        immersive: on => ask('immersive', Boolean(on)), casting: on => ask('casting', Boolean(on)),
        download: files => { ask('download', String(files)); return true; }, stopDownload: () => ask('stopDownload', ''),
        pickBackup: text => ask('pickBackup', String(text || '')),
      };
    }
    """
  }

  private func setImmersive(_ on: Bool) {
    guard on != immersive else { return }
    immersive = on
    NSLayoutConstraint.deactivate(on ? windowed : full)
    NSLayoutConstraint.activate(on ? full : windowed)
    setNeedsStatusBarAppearanceUpdate()
    setNeedsUpdateOfHomeIndicatorAutoHidden()
    setNeedsUpdateOfSupportedInterfaceOrientations()
    guard UIDevice.current.userInterfaceIdiom == .phone else { return }
    view.window?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: on ? .landscapeRight : .portrait))
  }

  override var prefersStatusBarHidden: Bool { immersive }
  override var prefersHomeIndicatorAutoHidden: Bool { immersive }
  override var preferredStatusBarStyle: UIStatusBarStyle { .lightContent }
  override var supportedInterfaceOrientations: UIInterfaceOrientationMask {
    if UIDevice.current.userInterfaceIdiom == .pad { return .all }
    return immersive ? .landscape : .allButUpsideDown
  }

  private func pickBackup(_ text: String) {
    let picker: UIDocumentPickerViewController
    savingBackup = !text.isEmpty
    if savingBackup {
      let file = FileManager.default.temporaryDirectory.appendingPathComponent("Koma-backup.json")
      guard (try? text.write(to: file, atomically: true, encoding: .utf8)) != nil else {
        return backupDone("", "Could not read or write this Koma backup.")
      }
      picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
    } else {
      picker = UIDocumentPickerViewController(forOpeningContentTypes: [.json], asCopy: true)
    }
    picker.delegate = self
    present(picker, animated: true)
  }

  private func backupDone(_ text: String, _ reason: String) {
    call("window.komaBackupResult && window.komaBackupResult(text, reason)", ["text": text, "reason": reason])
  }
}

extension PageController: WKScriptMessageHandler {
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard message.frameInfo.isMainFrame, message.frameInfo.securityOrigin.host == "127.0.0.1",
          let body = message.body as? [String: Any], let name = body["name"] as? String else { return }
    let text = body["value"] as? String ?? "", on = body["value"] as? Bool ?? false
    switch name {
    case "immersive": setImmersive(on)
    case "casting": awake.set(on)
    case "stopDownload": downloads.stop()
    case "pickBackup": pickBackup(text)
    case "download":
      guard let list = try? JSONSerialization.jsonObject(with: Data(text.utf8)) as? [[String]] else { return }
      UIApplication.shared.isIdleTimerDisabled = true
      downloads.start(list, port: port)
    default: break
    }
  }
}

extension PageController: UIDocumentPickerDelegate {
  func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { backupDone("", "canceled") }

  func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
    if savingBackup { return backupDone("", "") }
    guard let file = urls.first, let text = try? String(contentsOf: file, encoding: .utf8), !text.isEmpty else {
      return backupDone("", "Could not read or write this Koma backup.")
    }
    backupDone(text, "")
  }
}

extension PageController: WKNavigationDelegate, WKUIDelegate {
  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
    guard let url = action.request.url, action.targetFrame?.isMainFrame != false else { return decisionHandler(.allow) }
    let host = url.host ?? ""
    // AniList and MyAnimeList send you back to the address of the desktop app.
    if host == "localhost", url.path.hasPrefix("/auth/"), var back = URLComponents(url: url, resolvingAgainstBaseURL: false) {
      back.host = "127.0.0.1"
      back.port = port
      decisionHandler(.cancel)
      if let page = back.url { webView.load(URLRequest(url: page)) }
      return
    }
    if host == "127.0.0.1" || !["http", "https"].contains(url.scheme ?? "") {
      if host == "127.0.0.1" { signingIn = false }
      return decisionHandler(.allow)
    }
    // Signing in happens here, so that the answer comes back to Koma. Any other site opens in Safari.
    let known = ["anilist.co", "myanimelist.net"].contains { host == $0 || host.hasSuffix(".\($0)") }
    if known, url.path.contains("/oauth") { signingIn = true }
    if signingIn { return decisionHandler(.allow) }
    decisionHandler(.cancel)
    UIApplication.shared.open(url)
  }

  /// Koma's own server can be a moment late, right after the start or after the phone was locked.
  func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
    NSLog("Koma page: %@", error.localizedDescription)
    let failed = (error as NSError).userInfo[NSURLErrorFailingURLErrorKey] as? URL
    guard let failed, failed.host == "127.0.0.1", (error as NSError).code != NSURLErrorCancelled else { return }
    DispatchQueue.main.asyncAfter(deadline: .now() + 1) { [weak self] in self?.show(failed) }
  }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction,
               windowFeatures: WKWindowFeatures) -> WKWebView? {
    if let url = action.request.url, ["http", "https"].contains(url.scheme ?? "") { UIApplication.shared.open(url) }
    return nil
  }

  /// iOS throws a page away when memory runs out.
  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    setImmersive(false)
    if port > 0 { webView.load(URLRequest(url: home)) }
  }
}
