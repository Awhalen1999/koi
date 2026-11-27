#!/usr/bin/env swift
// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.

// Exports Apple's SF Symbols as Koi's chrome icons (src/koi/icons/) and
// folder glyphs (src/koi/folders/icons/): one path in an 18-unit square,
// filled with context-fill as Firefox's own icons are. Run on a Mac:
//
//   swift scripts/sf-icons.swift <dir>                 re-export every icon in <dir>
//   swift scripts/sf-icons.swift <dir> chevron.left    add or re-export a symbol
//   swift scripts/sf-icons.swift <dir> home=house      under a file name of its own
//
// A file is named after its symbol with hyphens for dots (chevron-left.svg)
// unless given a name, and its first line names the symbol, so a folder
// re-exports from what it holds. Options:
//   --weight <name>   the symbol weight (default regular: Koi's text weight)
//   --mask            fill black, for a glyph used as a CSS mask (the folders)
//   --verbose         print how each symbol was rebuilt
//
// Sizes keep Apple's proportions: gearshape spans the square and every other
// symbol is scaled with it, so a plus stays smaller than a gear, as in macOS.
// The outline comes from private AppKit and CoreSVG calls (loadSymbol,
// layerStructure), which a new macOS can break. A symbol drawn in layers (a
// badge knocked out of a lock) is rebuilt from the outline, checked against
// Apple's own rendering, and its knock-outs become SVG masks.

import AppKit
import Foundation

// MARK: - Configuration

var weightName = "regular"
let referenceSymbol = "gearshape"
let viewBox = 18.0
let samplePointSize = 100.0
let rasterScale = 4.0
let outlineUnitsPerPoint = 2.0
let mismatchWarning = 0.1

let weights: [String: NSFont.Weight] = [
  "ultralight": .ultraLight,
  "thin": .thin,
  "light": .light,
  "regular": .regular,
  "medium": .medium,
  "semibold": .semibold,
  "bold": .bold,
  "heavy": .heavy,
  "black": .black,
]

// MARK: - Arguments

var verbose = false
var fill = "context-fill"
var positional: [String] = []
var args = Array(CommandLine.arguments.dropFirst())
while !args.isEmpty {
  let flag = args.removeFirst()
  switch flag {
  case "--weight":
    weightName = args.removeFirst()
  case "--mask":
    fill = "#000"
  case "--verbose":
    verbose = true
  default:
    if flag.hasPrefix("--") { fail("unknown argument \(flag)") }
    positional.append(flag)
  }
}

func fail(_ message: String) -> Never {
  FileHandle.standardError.write("error: \(message)\n".data(using: .utf8)!)
  exit(1)
}

func warn(_ message: String) {
  FileHandle.standardError.write("warning: \(message)\n".data(using: .utf8)!)
}

// MARK: - Symbol access

struct Symbol {
  let outline: NSBezierPath
  let image: NSImage
  let layers: [Layer]?
}

struct Layer {
  let index: Int
  let position: Int
  let erases: Bool
  let hidden: Bool
  let subpaths: Int
}

dlopen("/System/Library/PrivateFrameworks/CoreSVG.framework/CoreSVG", RTLD_NOW)
typealias SVGWriteFunction = @convention(c) (AnyObject?, CFMutableData, CFDictionary?) -> Void
let svgWrite: SVGWriteFunction? = {
  guard let symbol = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "CGSVGDocumentWriteToData")
  else { return nil }
  return unsafeBitCast(symbol, to: SVGWriteFunction.self)
}()

func attribute(_ name: String, in tag: String) -> String? {
  guard let range = tag.range(of: " \(name)=\"") else { return nil }
  let rest = tag[range.upperBound...]
  guard let end = rest.firstIndex(of: "\"") else { return nil }
  return String(rest[..<end])
}

func matches(_ pattern: String, in text: String) -> [[String]] {
  let regex = try! NSRegularExpression(pattern: pattern)
  return regex.matches(in: text, range: NSRange(text.startIndex..., in: text)).map { match in
    (0..<match.numberOfRanges).map { String(text[Range(match.range(at: $0), in: text)!]) }
  }
}

func layerStructure(of rep: NSImageRep) -> [Layer]? {
  guard let write = svgWrite,
    let glyph = rep.value(forKey: "vectorGlyph") as? NSObject,
    let rendition = glyph.value(forKey: "_rendition") as? NSObject
  else { return nil }
  let selector = NSSelectorFromString("svgDocument")
  guard rendition.responds(to: selector),
    let document = rendition.perform(selector)?.takeUnretainedValue()
  else { return nil }
  let data = CFDataCreateMutable(nil, 0)!
  write(document, data, nil)
  guard let text = String(data: data as Data, encoding: .utf8) else { return nil }

  var erases = [Int: Bool]()
  for match in matches("\\.monochrome-(\\d+)\\{([^}]*)\\}", in: text) {
    erases[Int(match[1])!] =
      match[2].contains("clear-behind:true") && match[2].contains("opacity:0.0")
  }
  var layers: [Layer] = []
  for (position, match) in matches("<path\\b[^>]*>", in: text).enumerated() {
    guard let classes = attribute("class", in: match[0]), let d = attribute("d", in: match[0])
    else { continue }
    let contours = d.filter { $0 == "M" || $0 == "m" }.count
    let hidden = attribute("opacity", in: match[0]).flatMap(Double.init) == 0
    for name in classes.split(separator: " ") where name.hasPrefix("monochrome-") {
      guard let index = Int(name.dropFirst("monochrome-".count)) else { continue }
      layers.append(
        Layer(
          index: index, position: position, erases: erases[index] ?? false, hidden: hidden,
          subpaths: contours))
    }
  }
  if layers.isEmpty { return nil }
  return layers.sorted { ($0.index, $0.position) < ($1.index, $1.position) }
}

func roles(from layers: [Layer], count: Int) -> (erasers: Set<Int>, hidden: Set<Int>)? {
  var erasers = Set<Int>()
  var hidden = Set<Int>()
  var next = 0
  for layer in layers {
    let range = next..<(next + layer.subpaths)
    if layer.hidden && layer.erases {
      erasers.formUnion(range)
    } else if layer.hidden {
      hidden.formUnion(range)
    }
    next += layer.subpaths
  }
  return next == count ? (erasers, hidden) : nil
}

func symbolWeight(_ name: String) -> NSFont.Weight {
  if let weight = weights[name] { return weight }
  if let value = Double(name) { return NSFont.Weight(rawValue: value) }
  fail("unknown weight \(name)")
}

func loadSymbol(_ name: String, weight weightName: String) -> Symbol? {
  let weight = symbolWeight(weightName)
  guard let image = NSImage(systemSymbolName: name, accessibilityDescription: nil) else {
    return nil
  }
  let configuration = NSImage.SymbolConfiguration(
    pointSize: samplePointSize, weight: weight, scale: .medium)
  guard let configured = image.withSymbolConfiguration(configuration),
    let rep = configured.representations.first
  else { return nil }
  let selector = NSSelectorFromString("outlinePath")
  guard rep.responds(to: selector),
    let outline = rep.perform(selector)?.takeUnretainedValue() as? NSBezierPath
  else { return nil }
  return Symbol(outline: outline, image: configured, layers: layerStructure(of: rep))
}

// MARK: - Geometry

struct Subpath {
  let path: CGPath
  let area: Double
}

func subpaths(of outline: NSBezierPath) -> [Subpath] {
  var result: [Subpath] = []
  var current: CGMutablePath?
  var polygon: [CGPoint] = []

  func flush() {
    guard let path = current, !polygon.isEmpty else { return }
    path.closeSubpath()
    var area = 0.0
    for i in 0..<polygon.count {
      let p = polygon[i]
      let q = polygon[(i + 1) % polygon.count]
      area += p.x * q.y - q.x * p.y
    }
    result.append(Subpath(path: path, area: area / 2))
    current = nil
    polygon = []
  }

  var points = [NSPoint](repeating: .zero, count: 3)
  for index in 0..<outline.elementCount {
    switch outline.element(at: index, associatedPoints: &points) {
    case .moveTo:
      flush()
      current = CGMutablePath()
      current!.move(to: points[0])
      polygon = [points[0]]
    case .lineTo:
      current?.addLine(to: points[0])
      polygon.append(points[0])
    case .curveTo:
      current?.addCurve(to: points[2], control1: points[0], control2: points[1])
      polygon.append(points[2])
    case .closePath:
      flush()
    default:
      current?.addQuadCurve(to: points[1], control: points[0])
      polygon.append(points[1])
    }
  }
  flush()
  return result
}

// MARK: - Rasters

struct Raster {
  let width: Int
  let height: Int
  let alpha: [UInt8]

  func inked(_ x: Int, _ y: Int) -> Bool {
    guard x >= 0, y >= 0, x < width, y < height else { return false }
    return alpha[y * width + x] >= 128
  }

  /// Centre of mass of the inked pixels.
  var centroid: CGPoint {
    var sumX = 0.0, sumY = 0.0, count = 0.0
    for y in 0..<height {
      for x in 0..<width where inked(x, y) {
        sumX += Double(x)
        sumY += Double(y)
        count += 1
      }
    }
    return count == 0 ? .zero : CGPoint(x: sumX / count, y: sumY / count)
  }

  /// Bounding box of the inked pixels.
  var inkBounds: CGRect {
    var minX = width, minY = height, maxX = -1, maxY = -1
    for y in 0..<height {
      for x in 0..<width where inked(x, y) {
        minX = min(minX, x)
        maxX = max(maxX, x)
        minY = min(minY, y)
        maxY = max(maxY, y)
      }
    }
    return CGRect(x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1)
  }
}

/// Rasterises the official symbol image. Row 0 is the top row.
func officialRaster(_ image: NSImage) -> Raster {
  let width = Int((image.size.width * rasterScale).rounded(.up))
  let height = Int((image.size.height * rasterScale).rounded(.up))
  guard
    let rep = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height, bitsPerSample: 8,
      samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
      bytesPerRow: 0, bitsPerPixel: 0)
  else { fail("cannot create bitmap") }
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
  image.draw(in: NSRect(x: 0, y: 0, width: width, height: height))
  NSGraphicsContext.restoreGraphicsState()
  var alpha = [UInt8](repeating: 0, count: width * height)
  let data = rep.bitmapData!
  for y in 0..<height {
    for x in 0..<width {
      alpha[y * width + x] = data[y * rep.bytesPerRow + x * 4 + 3]
    }
  }
  return Raster(width: width, height: height, alpha: alpha)
}

func candidateRaster(
  _ parts: [Subpath], erasers: Set<Int>, hidden: Set<Int>, fillRule: CGPathFillRule,
  transform: CGAffineTransform, width: Int, height: Int
) -> Raster {
  guard
    let context = CGContext(
      data: nil, width: width, height: height, bitsPerComponent: 8, bytesPerRow: 0,
      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.alphaOnly.rawValue)
  else { fail("cannot create context") }
  context.translateBy(x: 0, y: CGFloat(height))
  context.scaleBy(x: 1, y: -1)
  context.concatenate(transform)
  context.setFillColor(CGColor(gray: 0, alpha: 1))

  var pending = CGMutablePath()
  func flushPending() {
    if !pending.isEmpty {
      context.addPath(pending)
      context.fillPath(using: fillRule)
      pending = CGMutablePath()
    }
  }
  for (index, part) in parts.enumerated() where !hidden.contains(index) {
    if erasers.contains(index) {
      flushPending()
      context.setBlendMode(.clear)
      context.addPath(part.path)
      context.fillPath()
      context.setBlendMode(.normal)
    } else {
      pending.addPath(part.path)
    }
  }
  flushPending()

  let data = context.data!.assumingMemoryBound(to: UInt8.self)
  var alpha = [UInt8](repeating: 0, count: width * height)
  for y in 0..<height {
    for x in 0..<width {
      alpha[y * width + x] = data[y * context.bytesPerRow + x]
    }
  }
  return Raster(width: width, height: height, alpha: alpha)
}

/// Share of pixels that are inked in only one of the two rasters.
func mismatch(_ a: Raster, _ b: Raster) -> Double {
  var differing = 0
  var inked = 0
  for i in 0..<a.alpha.count {
    let x = a.alpha[i] >= 128
    let y = b.alpha[i] >= 128
    if x || y { inked += 1 }
    if x != y { differing += 1 }
  }
  return inked == 0 ? 0 : Double(differing) / Double(inked)
}

// MARK: - Classification

struct Interpretation {
  let source: String
  let fillRule: CGPathFillRule
  let erasers: Set<Int>
  let hidden: Set<Int>
  let mismatch: Double
  let raster: Raster
}

func classify(_ parts: [Subpath], transform: CGAffineTransform, official: Raster) -> [Bool] {
  var transform = transform
  let inset = 2.0  // pixels away from the contour, to stay clear of anti-aliasing
  let paths = parts.map { $0.path.copy(using: &transform)! }
  let boxes = paths.map { $0.boundingBoxOfPath }
  var additive: [Bool] = []
  for (index, path) in paths.enumerated() {
    let box = boxes[index]
    let overlapping = paths.indices.filter { $0 != index && !boxes[$0].contains(box) }
    let steps = 24
    var inkedExclusive = 0
    var exclusive = 0
    var inkedAll = 0
    var all = 0
    for i in 0...steps {
      for j in 0...steps {
        let p = CGPoint(
          x: box.minX + box.width * Double(i) / Double(steps),
          y: box.minY + box.height * Double(j) / Double(steps))
        let neighbours = [
          CGPoint(x: p.x - inset, y: p.y), CGPoint(x: p.x + inset, y: p.y),
          CGPoint(x: p.x, y: p.y - inset), CGPoint(x: p.x, y: p.y + inset),
        ]
        guard path.contains(p, using: .evenOdd),
          neighbours.allSatisfy({ path.contains($0, using: .evenOdd) })
        else { continue }
        let inked = official.inked(Int(p.x), Int(p.y))
        all += 1
        if inked { inkedAll += 1 }
        let covered = overlapping.contains { paths[$0].contains(p, using: .evenOdd) }
        if !covered {
          exclusive += 1
          if inked { inkedExclusive += 1 }
        }
      }
    }
    if exclusive >= 10 {
      additive.append(inkedExclusive * 2 >= exclusive)
    } else {
      additive.append(all == 0 || inkedAll * 2 >= all)
    }
  }
  return additive
}

func erasers(in parts: [Subpath], additive: [Bool]) -> Set<Int> {
  var positive = 0.0
  var negative = 0.0
  for (index, part) in parts.enumerated() where additive[index] {
    if part.area >= 0 { positive += part.area } else { negative -= part.area }
  }
  let additiveSign: Double = positive >= negative ? 1 : -1
  var result = Set<Int>()
  for (index, part) in parts.enumerated()
  where !additive[index] && (part.area >= 0 ? 1.0 : -1.0) == additiveSign {
    result.insert(index)
  }
  return result
}

func interpret(_ parts: [Subpath], symbol: Symbol, official: Raster) -> Interpretation {
  var candidates: [(String, CGPathFillRule, Set<Int>, Set<Int>)] = []
  if let layers = symbol.layers {
    let orders = [
      ("layers", layers),
      ("document order", layers.sorted { ($0.position, $0.index) < ($1.position, $1.index) }),
    ]
    for (name, ordered) in orders {
      guard let roles = roles(from: ordered, count: parts.count) else { continue }
      for (hiddenName, hidden) in [("", roles.hidden), (", visible", Set<Int>())] {
        if hiddenName == ", visible" && roles.hidden.isEmpty { continue }
        for (ruleName, rule) in [("", CGPathFillRule.winding), (", evenodd", CGPathFillRule.evenOdd)] {
          let label = name + hiddenName + ruleName
          if candidates.contains(where: { $0.1 == rule && $0.2 == roles.erasers && $0.3 == hidden }) {
            continue
          }
          candidates.append((label, rule, roles.erasers, hidden))
        }
      }
    }
  }

  let scale = rasterScale / outlineUnitsPerPoint
  let bounds = symbol.outline.bounds
  let ink = official.inkBounds
  let initial = CGPoint(x: ink.midX - bounds.midX * scale, y: ink.midY - bounds.midY * scale)
  func transform(_ offset: CGPoint) -> CGAffineTransform {
    CGAffineTransform(translationX: offset.x, y: offset.y).scaledBy(x: scale, y: scale)
  }
  func registered(_ erased: Set<Int>, _ hidden: Set<Int>, _ rule: CGPathFillRule) -> Raster {
    var offset = initial
    var raster: Raster
    var attempts = 0
    repeat {
      raster = candidateRaster(
        parts, erasers: erased, hidden: hidden, fillRule: rule, transform: transform(offset),
        width: official.width, height: official.height)
      let shift = CGPoint(
        x: official.centroid.x - raster.centroid.x, y: official.centroid.y - raster.centroid.y)
      offset.x += shift.x
      offset.y += shift.y
      attempts += 1
      if abs(shift.x) < 0.25 && abs(shift.y) < 0.25 { break }
    } while attempts < 4
    return raster
  }
  if candidates.isEmpty {
    let additive = classify(parts, transform: transform(initial), official: official)
    candidates.append(("sampled", .winding, erasers(in: parts, additive: additive), []))
  }
  candidates.append(("evenodd", .evenOdd, [], []))
  candidates.append(("nonzero", .winding, [], []))

  var best: Interpretation?
  for (source, rule, erased, hidden) in candidates {
    let raster = registered(erased, hidden, rule)
    let score = mismatch(raster, official)
    if verbose {
      print(
        "  \(source): erasers=\(erased.sorted()) hidden=\(hidden.sorted()) "
          + "mismatch=\(String(format: "%.1f%%", score * 100))")
    }
    if best == nil || score < best!.mismatch {
      best = Interpretation(
        source: source, fillRule: rule, erasers: erased, hidden: hidden, mismatch: score,
        raster: raster)
    }
  }
  return best!
}

// MARK: - SVG output

func format(_ value: Double) -> String {
  var text = String(format: "%.3f", value)
  while text.hasSuffix("0") { text.removeLast() }
  if text.hasSuffix(".") { text.removeLast() }
  if text == "-0" { text = "0" }
  return text
}

/// Scales the outline by gearshape's measure, so the gear spans the square,
/// and centres it.
func placement(for outline: NSBezierPath, unitsPerPixel: Double) -> CGAffineTransform {
  let bounds = outline.bounds
  var scale = 1 / unitsPerPixel
  let largest = max(bounds.width, bounds.height) * scale
  if largest > viewBox {
    scale *= viewBox / largest
  }
  let offsetX = (viewBox - bounds.width * scale) / 2 - bounds.minX * scale
  let offsetY = (viewBox - bounds.height * scale) / 2 - bounds.minY * scale
  return CGAffineTransform(translationX: offsetX, y: offsetY).scaledBy(x: scale, y: scale)
}

func pathData(_ path: CGPath, transform: CGAffineTransform) -> String {
  var data = ""
  func point(_ p: CGPoint) -> String {
    let q = p.applying(transform)
    return "\(format(q.x)) \(format(q.y))"
  }
  path.applyWithBlock { element in
    let e = element.pointee
    switch e.type {
    case .moveToPoint: data += "M\(point(e.points[0]))"
    case .addLineToPoint: data += "L\(point(e.points[0]))"
    case .addQuadCurveToPoint: data += "Q\(point(e.points[0])) \(point(e.points[1]))"
    case .addCurveToPoint:
      data += "C\(point(e.points[0])) \(point(e.points[1])) \(point(e.points[2]))"
    case .closeSubpath: data += "Z"
    @unknown default: break
    }
  }
  return data
}

func svg(_ name: String, _ parts: [Subpath], interpretation: Interpretation, transform: CGAffineTransform)
  -> String
{
  let size = format(viewBox)
  let rule = interpretation.fillRule == .evenOdd ? " fill-rule=\"evenodd\"" : ""
  var defs = ""
  var body = ""
  var pending = ""
  var masks = 0
  func flushPending() {
    if !pending.isEmpty {
      body += "<path\(rule) d=\"\(pending)\"/>"
      pending = ""
    }
  }
  for (index, part) in parts.enumerated() where !interpretation.hidden.contains(index) {
    let data = pathData(part.path, transform: transform)
    if interpretation.erasers.contains(index) {
      flushPending()
      masks += 1
      defs +=
        "<mask id=\"m\(masks)\" maskUnits=\"userSpaceOnUse\" x=\"0\" y=\"0\" "
        + "width=\"\(size)\" height=\"\(size)\">"
        + "<rect width=\"\(size)\" height=\"\(size)\" fill=\"white\"/>"
        + "<path fill=\"black\" d=\"\(data)\"/></mask>"
      body = "<g mask=\"url(#m\(masks))\">\(body)</g>"
    } else {
      pending += data
    }
  }
  flushPending()
  if !defs.isEmpty { defs = "<defs>\(defs)</defs>" }
  let opacity = fill == "context-fill" ? " fill-opacity=\"context-fill-opacity\"" : ""
  return "<!-- SF Symbol \"\(name)\" by Apple, used under Apple's SF Symbols license"
    + " (apps for Apple platforms). Exported by scripts/sf-icons.swift. -->\n"
    + "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"\(size)\" height=\"\(size)\" "
    + "fill=\"\(fill)\"\(opacity) viewBox=\"0 0 \(size) \(size)\">"
    + defs + body + "</svg>\n"
}

// MARK: - Main

guard let dirArg = positional.first else {
  fail("usage: swift scripts/sf-icons.swift <dir> [symbol …] [--weight w] [--mask]")
}
let dir = URL(fileURLWithPath: dirArg)
// (file name, symbol) for each icon: the arguments, or every SVG in <dir>.
var icons: [(file: String, symbol: String)] = positional.dropFirst().map { item in
  let pair = item.split(separator: "=", maxSplits: 1).map(String.init)
  return pair.count == 2
    ? (pair[0], pair[1]) : (item.replacingOccurrences(of: ".", with: "-"), item)
}
if icons.isEmpty {
  let files = (try? FileManager.default.contentsOfDirectory(atPath: dir.path)) ?? []
  icons = files.filter { $0.hasSuffix(".svg") }.sorted().map { file in
    let base = String(file.dropLast(4))
    let text = (try? String(contentsOf: dir.appendingPathComponent(file), encoding: .utf8)) ?? ""
    let named = matches("SF Symbol \"([^\"]+)\"", in: text).first?[1]
    return (base, named ?? base.replacingOccurrences(of: "-", with: "."))
  }
}
// Measured at one weight, so a weight changes the stroke and never the size.
guard let reference = loadSymbol(referenceSymbol, weight: "medium") else {
  fail("reference symbol \(referenceSymbol) is not available")
}
let unitsPerPixel = reference.outline.bounds.height / viewBox
try? FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)

var outliers = 0
for (fileName, name) in icons {
  guard var symbol = loadSymbol(name, weight: weightName) else {
    fail("SF Symbol \"\(name)\" is not available on this macOS")
  }
  var parts = subpaths(of: symbol.outline)
  let official = officialRaster(symbol.image)
  var interpretation = interpret(parts, symbol: symbol, official: official)
  // A few symbols rebuild better from their .inverse sibling's outline.
  if interpretation.mismatch > 0.3 {
    let sibling =
      name.hasSuffix(".inverse") ? String(name.dropLast(".inverse".count)) : name + ".inverse"
    if let alternate = loadSymbol(sibling, weight: weightName) {
      let alternateParts = subpaths(of: alternate.outline)
      let candidate = interpret(
        alternateParts,
        symbol: Symbol(outline: alternate.outline, image: symbol.image, layers: alternate.layers),
        official: official)
      if candidate.mismatch < interpretation.mismatch {
        parts = alternateParts
        symbol = alternate
        interpretation = candidate
      }
    }
  }
  let transform = placement(for: symbol.outline, unitsPerPixel: unitsPerPixel)
  let file = dir.appendingPathComponent(fileName + ".svg")
  do {
    try svg(name, parts, interpretation: interpretation, transform: transform)
      .write(to: file, atomically: true, encoding: .utf8)
  } catch {
    fail("cannot write \(file.path): \(error)")
  }
  if interpretation.mismatch > mismatchWarning {
    outliers += 1
    warn(String(format: "%@ differs from Apple's rendering by %.1f%%", name, interpretation.mismatch * 100))
  }
}
print("Wrote \(icons.count) icons to \(dir.path), \(weightName) weight; \(outliers) to check by eye")
