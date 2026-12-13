// Turns a ticket code into a QR picture.
//
// qr.js (vendored) does the hard part: it works out which squares are dark.
// This file only draws them, as an SVG built with createElementNS, so there is
// no HTML string and no inline style (the strict content security policy from
// Build 9 would block both).
//
// The picture holds exactly the text we give it. For a ticket that is the
// signed token: the booking reference, the time it was paid and a signature.
// No name and no email.

import qrcode from './qr.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const QUIET_ZONE = 4;   // the empty border a scanner needs, in squares

export function qrSvg(text, label = 'QR code') {
  const qr = qrcode(0, 'M');   // type 0 = pick the smallest size that fits; 'M' = medium error correction
  qr.addData(text);
  qr.make();

  const count = qr.getModuleCount();
  const size = count + QUIET_ZONE * 2;

  // One path for all the dark squares: "M x y h1 v1 h-1 z" is one square.
  let path = '';
  for (let row = 0; row < count; row += 1) {
    for (let column = 0; column < count; column += 1) {
      if (qr.isDark(row, column)) path += `M${column + QUIET_ZONE} ${row + QUIET_ZONE}h1v1h-1z`;
    }
  }

  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', label);
  svg.setAttribute('class', 'qr');
  svg.setAttribute('shape-rendering', 'crispEdges');

  const background = document.createElementNS(SVG_NS, 'rect');
  background.setAttribute('width', String(size));
  background.setAttribute('height', String(size));
  background.setAttribute('fill', '#ffffff');

  const squares = document.createElementNS(SVG_NS, 'path');
  squares.setAttribute('d', path);
  squares.setAttribute('fill', '#000000');

  svg.append(background, squares);
  return svg;
}
