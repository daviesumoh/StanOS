// Free local OCR with Apple's Vision framework (macOS only).
//   swift scripts/ocr.swift <image>
// Prints one JSON array: [{"text","x","y","w","h","confidence"}], top-to-bottom, with
// coordinates as fractions of the image, origin at the top-left.

import Foundation
import Vision
import AppKit

guard CommandLine.arguments.count > 1 else {
  FileHandle.standardError.write("usage: swift ocr.swift <image>\n".data(using: .utf8)!)
  exit(2)
}
let url = URL(fileURLWithPath: CommandLine.arguments[1])
guard let image = NSImage(contentsOf: url),
      let cg = image.cgImage(forProposedRect: nil, context: nil, hints: nil) else {
  FileHandle.standardError.write("cannot read image\n".data(using: .utf8)!)
  exit(1)
}

let request = VNRecognizeTextRequest()
request.recognitionLevel = .accurate
request.usesLanguageCorrection = false // names and @handles aren't dictionary words
let handler = VNImageRequestHandler(cgImage: cg, options: [:])
do { try handler.perform([request]) } catch {
  FileHandle.standardError.write("vision failed: \(error)\n".data(using: .utf8)!)
  exit(1)
}

var rows: [[String: Any]] = []
for obs in request.results ?? [] {
  guard let top = obs.topCandidates(1).first else { continue }
  let b = obs.boundingBox // origin bottom-left
  rows.append([
    "text": top.string,
    "x": b.minX, "y": 1 - b.maxY, "w": b.width, "h": b.height,
    "confidence": top.confidence,
  ])
}
rows.sort { ($0["y"] as! CGFloat, $0["x"] as! CGFloat) < ($1["y"] as! CGFloat, $1["x"] as! CGFloat) }
let data = try! JSONSerialization.data(withJSONObject: rows, options: [])
print(String(data: data, encoding: .utf8)!)
