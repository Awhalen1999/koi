// This Source Code Form is subject to the terms of the Mozilla Public
// License, v. 2.0. If a copy of the MPL was not distributed with this
// file, You can obtain one at http://mozilla.org/MPL/2.0/.
//
// round.swift PNG: cuts the picture's corners to macOS 26's window curve, 18pt,
// in place, since a capture has the desktop past them (scripts/picture.sh).
import AppKit

let path = URL(fileURLWithPath: CommandLine.arguments[1])
let radius = 36.0
let image = NSBitmapImageRep(data: try Data(contentsOf: path))!.cgImage!
let box = CGRect(x: 0, y: 0, width: image.width, height: image.height)
let context = CGContext(
  data: nil, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: 0,
  space: image.colorSpace!, bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue)!
context.addPath(CGPath(roundedRect: box, cornerWidth: radius, cornerHeight: radius, transform: nil))
context.clip()
context.draw(image, in: box)
try NSBitmapImageRep(cgImage: context.makeImage()!)
  .representation(using: .png, properties: [:])!.write(to: path)
