// Local OCR for NTA image-only booklets. Emits one JSON page per input image.
import Foundation
import Vision
import ImageIO

struct Word: Encodable {
    let x0: Double
    let y0: Double
    let x1: Double
    let y1: Double
    let text: String
    let confidence: Float
}

let encoder = JSONEncoder()
for path in CommandLine.arguments.dropFirst() {
    let url = URL(fileURLWithPath: path)
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    request.recognitionLanguages = ["en-US"]
    request.usesLanguageCorrection = false
    try VNImageRequestHandler(url: url).perform([request])
    var words: [Word] = []
    for result in request.results ?? [] {
        guard let candidate = result.topCandidates(1).first else { continue }
        let text = candidate.string
        let ranges = text.rangesOfWords()
        for range in ranges {
            guard let rect = try candidate.boundingBox(for: range)?.boundingBox else { continue }
            words.append(Word(x0: rect.minX, y0: 1 - rect.maxY,
                              x1: rect.maxX, y1: 1 - rect.minY,
                              text: String(text[range]), confidence: candidate.confidence))
        }
    }
    let value = try encoder.encode(words)
    print(String(decoding: value, as: UTF8.self))
}

extension String {
    func rangesOfWords() -> [Range<String.Index>] {
        var ranges: [Range<String.Index>] = []
        var start: String.Index? = nil
        for index in indices {
            if self[index].isWhitespace {
                if let first = start { ranges.append(first..<index) }
                start = nil
            } else if start == nil {
                start = index
            }
        }
        if let first = start { ranges.append(first..<endIndex) }
        return ranges
    }
}
