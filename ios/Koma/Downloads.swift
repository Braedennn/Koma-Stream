import Foundation

/// Saves episodes from Koma's own server where the Files app shows them.
final class Downloads: NSObject, URLSessionDataDelegate {
  static let folder = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]

  /// What the page hears: how far it is, where the files are, or what went wrong.
  var tell: ([String: Any]) -> Void = { _ in }

  private lazy var session: URLSession = {
    let settings = URLSessionConfiguration.ephemeral
    settings.timeoutIntervalForRequest = 120
    settings.timeoutIntervalForResource = 6 * 60 * 60
    return URLSession(configuration: settings, delegate: self, delegateQueue: .main)
  }()
  private var queue: [(from: URL, to: URL)] = []
  private var saved: [String] = []
  private var output: FileHandle?
  private var task: URLSessionDataTask?
  private var total = 0, told = 0

  private var free: Int {
    let values = try? Self.folder.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey])
    return Int(values?.volumeAvailableCapacityForImportantUsage ?? Int64.max)
  }

  /// `list` is [[path, name], ...]: the video, and its subtitles if it has them.
  func start(_ list: [[String]], port: Int) {
    guard task == nil else { return tell(["error": "Another episode is still being saved."]) }
    saved = []
    queue = list.compactMap { pair in
      guard pair.count == 2, pair[0].hasPrefix("/api/download/"), let from = URL(string: "http://127.0.0.1:\(port)\(pair[0])") else { return nil }
      return (from, Self.folder.appendingPathComponent((pair[1] as NSString).lastPathComponent))
    }
    next()
  }

  func stop() { task?.cancel() }

  private func next() {
    guard let item = queue.first else {
      task = nil
      return tell(["done": "the Files app, under Koma", "files": saved])
    }
    FileManager.default.createFile(atPath: item.to.path, contents: nil)
    output = try? FileHandle(forWritingTo: item.to)
    total = 0
    told = 0
    task = session.dataTask(with: item.from)
    task?.resume()
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                  completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
    completionHandler((response as? HTTPURLResponse)?.statusCode == 200 && output != nil ? .allow : .cancel)
  }

  func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
    do { try output?.write(contentsOf: data) } catch { return dataTask.cancel() }
    total += data.count
    if total - told >= 5_000_000 {
      told = total
      tell(["mb": total / 1_000_000, "free": free])
    }
  }

  func urlSession(_ session: URLSession, task finished: URLSessionTask, didCompleteWithError error: Error?) {
    try? output?.close()
    output = nil
    var file = queue.removeFirst().to
    guard error == nil else {
      // Half an episode is no use to anyone, and it takes up space.
      try? FileManager.default.removeItem(at: file)
      queue = []
      task = nil
      // The video itself is there when only its subtitles failed.
      if !saved.isEmpty { return next() }
      return tell(["error": "The download stopped. Check your connection, then try again.", "full": free < 20_000_000])
    }
    var values = URLResourceValues()
    values.isExcludedFromBackup = true
    try? file.setResourceValues(values)
    saved.append(file.path)
    next()
  }
}
