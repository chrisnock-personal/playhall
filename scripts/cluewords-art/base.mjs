// Shared SVG shorthands for the Clue Words picture cards (#113).
// Icons are drawn in an 80x80 box; the enclosing group supplies the ink
// stroke, fill classes supply the two tones. All assets are label-free.

export const C = (x, y, r, cl = '') => `<circle cx="${x}" cy="${y}" r="${r}"${cl ? ` class="${cl}"` : ''}/>`;
export const E = (x, y, rx, ry, cl = '') => `<ellipse cx="${x}" cy="${y}" rx="${rx}" ry="${ry}"${cl ? ` class="${cl}"` : ''}/>`;
export const R = (x, y, w, h, rx = 0, cl = '') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}"${cl ? ` class="${cl}"` : ''}/>`;
export const P = (d, cl = '') => `<path d="${d}"${cl ? ` class="${cl}"` : ''}/>`;
export const L = (x1, y1, x2, y2) => `<path d="M${x1} ${y1}L${x2} ${y2}"/>`;

/** Evenly spaced radial strokes, used for suns, snowflakes and sparkles. */
export const rays = (cx, cy, r1, r2, count, cl = '') =>
  Array.from({ length: count }, (_, i) => {
    const a = (i * 2 * Math.PI) / count;
    const x1 = (cx + r1 * Math.cos(a)).toFixed(1), y1 = (cy + r1 * Math.sin(a)).toFixed(1);
    const x2 = (cx + r2 * Math.cos(a)).toFixed(1), y2 = (cy + r2 * Math.sin(a)).toFixed(1);
    return L(x1, y1, x2, y2);
  }).join('');

/** Ring of petals around a centre. */
export const petals = (cx, cy, radius, count, r, cl = '') =>
  Array.from({ length: count }, (_, i) => {
    const a = (i * 2 * Math.PI) / count;
    return C((cx + radius * Math.cos(a)).toFixed(1), (cy + radius * Math.sin(a)).toFixed(1), r, cl);
  }).join('');

/** A path with its own stroke colour, for multi-colour arcs like a rainbow. */
export const stroke = (d, colour, width = 5) =>
  `<path d="${d}" fill="none" stroke="${colour}" stroke-width="${width}" stroke-linecap="round"/>`;
