import AVFoundation
import UIKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
  var window: UIWindow?

  func application(_ application: UIApplication, didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
    // Video keeps its sound when the switch on the side is set to silent.
    try? AVAudioSession.sharedInstance().setCategory(.playback)
    Node.start()
    let window = UIWindow(frame: UIScreen.main.bounds)
    window.rootViewController = PageController()
    window.makeKeyAndVisible()
    self.window = window
    return true
  }
}

/// Koma's own server, running inside the app.
enum Node {
  static let home = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Koma")
  private static let portFile = home.appendingPathComponent("koma-site.port")

  /// The port, once both servers accept requests.
  static var port: Int? {
    (try? String(contentsOf: portFile, encoding: .utf8)).flatMap { Int($0.trimmingCharacters(in: .whitespacesAndNewlines)) }
  }

  static func start() {
    let files = FileManager.default
    try? files.createDirectory(at: home, withIntermediateDirectories: true)
    try? files.removeItem(at: portFile)
    if let addresses = try? JSONSerialization.data(withJSONObject: [lanAddress()].filter { !$0.isEmpty }) {
      try? addresses.write(to: home.appendingPathComponent("lan-addresses.json"))
    }
    setenv("KOMA_HOME", home.path, 1)
    setenv("KOMA_DOWNLOADS_DIR", Downloads.folder.path, 1)
    let script = Bundle.main.bundlePath + "/nodejs-project/ios.js"
    let thread = Thread {
      // Node wants its arguments behind one another in one piece of memory.
      let bytes = Array("node".utf8CString) + Array(script.utf8CString)
      let memory = UnsafeMutablePointer<CChar>.allocate(capacity: bytes.count)
      memory.initialize(from: bytes, count: bytes.count)
      let list = UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>.allocate(capacity: 3)
      list[0] = memory
      list[1] = memory + 5
      list[2] = nil
      node_start(2, list)
    }
    thread.stackSize = 8 * 1024 * 1024
    thread.start()
  }

  /// This phone's address on the Wi-Fi, or nothing.
  static func lanAddress() -> String {
    var first: UnsafeMutablePointer<ifaddrs>?
    guard getifaddrs(&first) == 0 else { return "" }
    defer { freeifaddrs(first) }
    var next = first
    while let item = next?.pointee {
      next = item.ifa_next
      guard let address = item.ifa_addr, address.pointee.sa_family == UInt8(AF_INET), String(cString: item.ifa_name) == "en0" else { continue }
      var text = [CChar](repeating: 0, count: Int(NI_MAXHOST))
      if getnameinfo(address, socklen_t(address.pointee.sa_len), &text, socklen_t(text.count), nil, 0, NI_NUMERICHOST) == 0 {
        return String(cString: text)
      }
    }
    return ""
  }
}

/// While a TV plays, it fetches the video through this phone. iOS only lets an app
/// go on behind a locked screen while it plays sound, so this plays silence.
final class Awake {
  private var engine: AVAudioEngine?

  func set(_ on: Bool) {
    guard on != (engine != nil) else { return }
    guard on else {
      engine?.stop()
      engine = nil
      try? AVAudioSession.sharedInstance().setCategory(.playback)
      return
    }
    let engine = AVAudioEngine(), player = AVAudioPlayerNode()
    guard let format = AVAudioFormat(standardFormatWithSampleRate: 44100, channels: 1),
          let silence = AVAudioPCMBuffer(pcmFormat: format, frameCapacity: 44100) else { return }
    silence.frameLength = silence.frameCapacity
    try? AVAudioSession.sharedInstance().setCategory(.playback, options: .mixWithOthers)
    try? AVAudioSession.sharedInstance().setActive(true)
    engine.attach(player)
    engine.connect(player, to: engine.mainMixerNode, format: format)
    do { try engine.start() } catch { return }
    player.scheduleBuffer(silence, at: nil, options: .loops)
    player.play()
    self.engine = engine
  }
}
