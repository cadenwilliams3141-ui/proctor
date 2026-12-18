/* Text contrast as the browser draws it.
 *
 * `scanContrast` runs IN THE PAGE (pass it to page.evaluate). It finds every
 * piece of text a person can see, works out the colour it is drawn in and the
 * colour under it, and returns each one whose contrast is under WCAG's floor:
 * 4.5:1 for ordinary text, 3:1 for large text (24 px, or 18.66 px at 600+).
 *
 * How the two colours are found:
 *   - the text's own colour (CSS `color`, or `fill` for SVG text), with its
 *     alpha and every ancestor's opacity multiplied in;
 *   - the ground: each ancestor's background colour, composited from the
 *     nearest opaque one upward; for SVG text, then every filled shape drawn
 *     before it in the same <svg> whose fill covers the text's centre (a
 *     marker's disc under its number), unless a clip-path cuts it away
 *     there. Gradients and images are not seen.
 *
 * Left out: text in disabled controls (WCAG exempts it), aria-hidden text,
 * text with no size on screen, and text inside .export-sheet (white paper,
 * printed, with its own fixed colours).
 *
 * The result is a list of { text, ratio, need, fg, bg, where }, worst first. */
export function scanContrast(opts = {}) {
  const skip = opts.skip ?? ".export-sheet";

  function parse(c) {
    if (!c || c === "none" || c === "transparent" || c.startsWith("url(")) return null;
    let m = c.match(/^rgba?\(([^)]+)\)$/);
    if (m) {
      const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number);
      return [p[0], p[1], p[2], p.length > 3 ? p[3] : 1];
    }
    m = c.match(/^color\(srgb\s+([^)]+)\)$/);
    if (m) {
      const p = m[1].split(/[\s/]+/).filter(Boolean).map(Number);
      return [p[0] * 255, p[1] * 255, p[2] * 255, p.length > 3 ? p[3] : 1];
    }
    return null;
  }
  function over(top, under) {
    const a = top[3];
    return [
      top[0] * a + under[0] * (1 - a),
      top[1] * a + under[1] * (1 - a),
      top[2] * a + under[2] * (1 - a),
      1,
    ];
  }
  function lum(c) {
    const f = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
  }
  function ratio(a, b) {
    const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
    return (x + 0.05) / (y + 0.05);
  }
  const hex = (c) => "#" + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, "0")).join("");

  // The page's own ground, under everything.
  const rootBg = parse(getComputedStyle(document.body).backgroundColor);
  const base = rootBg && rootBg[3] === 1 ? rootBg : [255, 255, 255, 1];

  function ground(el) {
    const layers = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      if (e instanceof SVGElement && !(e instanceof SVGSVGElement)) continue;
      const bg = parse(getComputedStyle(e).backgroundColor);
      if (bg && bg[3] > 0) {
        layers.push(bg);
        if (bg[3] >= 1) break;
      }
    }
    let g = base;
    for (let i = layers.length - 1; i >= 0; i--) g = over(layers[i], g);
    return g;
  }
  function svgGround(el, g) {
    const svg = el.ownerSVGElement;
    if (!svg) return g;
    const r = el.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    for (const s of svg.querySelectorAll("rect, circle, ellipse, path, polygon")) {
      if (!(s.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING)) break;
      const b = s.getBoundingClientRect();
      if (cx < b.left || cx > b.right || cy < b.top || cy > b.bottom) continue;
      const cs = getComputedStyle(s);
      if (cs.visibility !== "visible" || cs.display === "none") continue;
      const f = parse(cs.fill);
      if (!f) continue;
      let a = f[3] * Number(cs.fillOpacity || 1);
      for (let e = s; e && e !== svg.parentElement; e = e.parentElement) a *= Number(getComputedStyle(e).opacity);
      if (a < 0.03) continue;
      const m = s.getScreenCTM();
      if (!m || typeof s.isPointInFill !== "function") continue;
      const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
      if (!s.isPointInFill(p)) continue;
      if (clippedAway(s, svg, cx, cy)) continue;
      g = over([f[0], f[1], f[2], a], g);
    }
    return g;
  }
  /** A shape under a clip-path that leaves (cx, cy) out is not drawn there:
   *  a strip running past a chart's edge, clipped at it. */
  function clippedAway(shape, svg, cx, cy) {
    for (let e = shape; e && e !== svg; e = e.parentElement) {
      const ref = e.getAttribute("clip-path") || getComputedStyle(e).clipPath;
      const id = ref && ref.match(/url\(["']?#([^"')]+)["']?\)/)?.[1];
      if (!id) continue;
      const clip = svg.ownerDocument.getElementById(id);
      const m = e.getScreenCTM();
      if (!clip || !m) continue;
      // userSpaceOnUse: the clip's shapes are in the user space of the
      // element that names it.
      const p = new DOMPoint(cx, cy).matrixTransform(m.inverse());
      const inside = [...clip.children].some((c) => typeof c.isPointInFill === "function" && c.isPointInFill(p));
      if (!inside) return true;
    }
    return false;
  }
  function opacity(el) {
    let o = 1;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= Number(getComputedStyle(e).opacity);
    return o;
  }
  function where(el) {
    const parts = [];
    for (let e = el; e && e.nodeType === 1 && parts.length < 4; e = e.parentElement) {
      let s = e.tagName.toLowerCase();
      if (e.id) s += "#" + e.id;
      const cls = typeof e.className === "string" ? e.className.trim().split(/\s+/).slice(0, 2).join(".") : "";
      if (cls) s += "." + cls;
      parts.unshift(s);
    }
    return parts.join(" > ");
  }

  const bad = [];
  let checked = 0;
  const seen = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const text = n.textContent.trim();
    if (!text) continue;
    const el = n.parentElement;
    if (!el || seen.has(el)) continue;
    seen.add(el);
    if (skip && el.closest(skip)) continue;
    if (el.closest("[aria-hidden=true], script, style, noscript, title, desc")) continue;
    if (el.closest(":disabled, [aria-disabled=true]")) continue;
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    const cs = getComputedStyle(el);
    if (cs.visibility !== "visible") continue;
    const isSvg = el instanceof SVGElement;
    let fg = parse(isSvg ? cs.fill : cs.color);
    if (!fg) continue;
    const op = opacity(el) * (isSvg ? Number(cs.fillOpacity || 1) : 1);
    if (op < 0.02) continue;
    fg = [fg[0], fg[1], fg[2], fg[3] * op];
    const g = isSvg ? svgGround(el, ground(el)) : ground(el);
    const drawn = over(fg, g);
    const px = parseFloat(cs.fontSize);
    const weight = Number(cs.fontWeight) || 400;
    const large = px >= 24 || (px >= 18.66 && weight >= 600);
    const need = large ? 3 : 4.5;
    const got = ratio(drawn, g);
    checked++;
    if (got + 1e-6 < need) {
      bad.push({
        text: text.slice(0, 48),
        ratio: Math.round(got * 100) / 100,
        need,
        fg: hex(drawn),
        bg: hex(g),
        px,
        where: where(el),
      });
    }
  }
  bad.sort((a, b) => a.ratio - b.ratio);
  return { checked, bad };
}
