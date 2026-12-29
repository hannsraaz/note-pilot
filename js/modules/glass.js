/* Adapted from xenitV1/liquid-glass-skill, assets/refraction.js and tokens.css.
MIT License

Copyright (c) 2026 Xenit (Mehmet)

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
var SVG_NS = 'http://www.w3.org/2000/svg';
var count = 0;
var defs = null;
var observed = new WeakMap();

function isChromium() {
  var brands = navigator.userAgentData && navigator.userAgentData.brands;
  if (brands && brands.some(function (b) { return /Chromium/.test(b.brand); })) return true;
  // Fallback for engines without userAgentData: Chrome UA, not Safari/Firefox
  var ua = navigator.userAgent;
  return /Chrome\/\d+/.test(ua) && !/Firefox|FxiOS|EdgiOS|CriOS/.test(ua);
}

function ensureDefs() {
  if (defs) return defs;
  var svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('width', '0');
  svg.setAttribute('height', '0');
  svg.style.cssText = 'position:absolute;width:0;height:0;overflow:hidden;pointer-events:none';
  defs = document.createElementNS(SVG_NS, 'defs');
  svg.appendChild(defs);
  document.body.appendChild(svg);
  return defs;
}

/* Signed distance from a point to a rounded rectangle centred at 0,0.
   Negative inside. Also returns the outward normal. */
function roundedRectField(x, y, hw, hh, r) {
  var ax = Math.abs(x), ay = Math.abs(y);
  var qx = ax - (hw - r), qy = ay - (hh - r);
  var sx = x < 0 ? -1 : 1, sy = y < 0 ? -1 : 1;
  var dist, nx, ny;
  if (qx > 0 && qy > 0) {
    var len = Math.sqrt(qx * qx + qy * qy) || 1;
    dist = len - r;
    nx = (qx / len) * sx; ny = (qy / len) * sy;
  } else if (qx > qy) {
    dist = qx - r; nx = sx; ny = 0;
  } else {
    dist = qy - r; nx = 0; ny = sy;
  }
  return { d: dist, nx: nx, ny: ny };
}

/* Draw the displacement map. Red = x shift, green = y shift, 128 = none. */
function buildMap(w, h, radius, bezel) {
  var canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  var ctx = canvas.getContext('2d');
  var img = ctx.createImageData(w, h);
  var data = img.data;
  var hw = w / 2, hh = h / 2;
  for (var py = 0; py < h; py++) {
    for (var px = 0; px < w; px++) {
      var x = px + 0.5 - hw, y = py + 0.5 - hh;
      var f = roundedRectField(x, y, hw, hh, radius);
      var inside = -f.d;                    // distance in from the outline
      var vx = 0, vy = 0;
      if (inside < bezel && inside > -1) {
        // 1 at the outline, 0 at the inner edge of the bezel. The curve is
        // steep near the outline, like the rim of a thick convex lens.
        var t = 1 - Math.max(0, inside) / bezel;
        var m = t * t * (3 - 2 * t);        // smoothstep
        m = Math.pow(m, 1.6);
        vx = -f.nx * m;                     // sample inward
        vy = -f.ny * m;
      }
      var i = (py * w + px) * 4;
      data[i] = Math.round(128 + Math.max(-1, Math.min(1, vx)) * 127);
      data[i + 1] = Math.round(128 + Math.max(-1, Math.min(1, vy)) * 127);
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  return canvas.toDataURL('image/png');
}

const live = isChromium() && CSS.supports('backdrop-filter', 'url(#lens)');
const mirrors = new Map();
// Measure the wallpaper once per frame, before writing any lens styles.
let alignmentPending = false;
function alignMirrors() {
  if (alignmentPending || !mirrors.size) return;
  alignmentPending = true;
  requestAnimationFrame(() => {
    alignmentPending = false;
    const papers = new Map();
    const updates = [];
    for (const [el, { source, copy }] of mirrors) {
      if (!papers.has(source)) papers.set(source, source.getBoundingClientRect());
      const paper = papers.get(source);
      const rect = el.getBoundingClientRect();
      updates.push({ copy, paper, x: paper.left - rect.left, y: paper.top - rect.top });
    }
    for (const { copy, paper, x, y } of updates) {
      copy.style.width = paper.width + 'px';
      copy.style.height = paper.height + 'px';
      copy.style.transform = 'translate(' + x + 'px, ' + y + 'px)';
    }
  });
}

function mirrorPaper(el, id) {
  const source = document.querySelector(el.dataset.refractSource || '#studyPaper');
  if (!source) return;
  const layer = document.createElement('span');
  layer.className = 'paper-lens';
  layer.setAttribute('aria-hidden', 'true');
  const copy = source.cloneNode(false);
  copy.removeAttribute('id');
  layer.append(copy);
  el.prepend(layer);
  el.classList.add('has-mirror');
  layer.style.filter = `url(#${id}) blur(.35px) saturate(135%)`;
  mirrors.set(el, { source, copy, layer });
  alignMirrors();
}

// Use one displacement pass per visible surface.
function apply(el) {
  const w = el.offsetWidth, h = el.offsetHeight;
  if (w < 8 || h < 8) return;
  const radius = Math.min(parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0, w / 2, h / 2);
  const bezel = Math.min(20, Math.max(9, radius * .68), h * .32);
  const scale = Math.round(bezel * 2);
  const key = [w, h, radius].join('|');
  const state = observed.get(el);
  if (state?.key === key) return;
  var id = state ? state.id : 'lg-refract-' + (++count);
  var old = document.getElementById(id);
  if (old) old.remove();
  mirrors.get(el)?.layer.remove();

  var filter = document.createElementNS(SVG_NS, 'filter');
  filter.setAttribute('id', id);
  filter.setAttribute('x', '0');
  filter.setAttribute('y', '0');
  filter.setAttribute('width', String(w));
  filter.setAttribute('height', String(h));
  filter.setAttribute('filterUnits', 'userSpaceOnUse');
  filter.setAttribute('color-interpolation-filters', 'sRGB');

  function node(tag, attrs) {
    var n = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs).forEach(function (k) { n.setAttribute(k, String(attrs[k])); });
    filter.appendChild(n);
    return n;
  }

  // Bound map generation even for tall PDF previews or large upload forms.
  const ratio = Math.min(1, Math.sqrt(120000 / (w * h)), 2048 / Math.max(w, h));
  node('feImage', {
    href: buildMap(Math.ceil(w * ratio), Math.ceil(h * ratio), radius * ratio, bezel * ratio),
    x: 0, y: 0, width: w, height: h,
    preserveAspectRatio: 'none',
    result: 'raw'
  });
  // Soften the map a little so the pull changes smoothly where the outline
  // curves (capsule ends, corners) instead of pinching into a dark knot.
  node('feGaussianBlur', { in: 'raw', edgeMode: 'duplicate', stdDeviation: Math.max(1, bezel * 0.14).toFixed(1), result: 'map' });

  // Keep the source sharp. Only the map is smoothed. Large panels use
  // one displacement pass to avoid three full-size textures while scrolling.
  if (w * h <= 90000) {
    for (const [i, channel] of ['r', 'g', 'b'].entries()) {
      node('feDisplacementMap', {
        in: 'SourceGraphic', in2: 'map', scale: scale * (1 - .04 * i),
        xChannelSelector: 'R', yChannelSelector: 'G', result: 'shift-' + channel
      });
      const matrix = Array(20).fill(0);
      matrix[i * 6] = matrix[18] = 1;
      node('feColorMatrix', { in: 'shift-' + channel, type: 'matrix', values: matrix.join(' '), result: channel });
    }
    const add = { operator: 'arithmetic', k2: 1, k3: 1 };
    node('feComposite', { ...add, in: 'r', in2: 'g', result: 'rg' });
    node('feComposite', { ...add, in: 'rg', in2: 'b' });
  } else {
    node('feDisplacementMap', {
      in: 'SourceGraphic', in2: 'map', scale, xChannelSelector: 'R', yChannelSelector: 'G'
    });
  }
  ensureDefs().appendChild(filter);
  // Floating controls sit above other labels. Sample the illustration alone
  // there so page text is never composited beneath a second line of type.
  if (live && !el.matches('dialog, .modal-card, .np-topbar, .toast, .loading-card')) {
    el.style.backdropFilter = `url(#${id}) var(--panel-filter)`;
  } else {
    mirrorPaper(el, id);
  }
  observed.set(el, { id, key });
}

if (window.ResizeObserver && window.IntersectionObserver) {
  // Only controls and floating chrome bend the backdrop. A reading panel
  // can host a control without needing its own displacement texture.
  const selector = '[data-refract]:is(:not(.panel), a, button, #subjectPanel, .loading-card)';
  window.addEventListener('scroll', alignMirrors, { passive: true });
  window.addEventListener('resize', alignMirrors);
  document.fonts.ready.then(alignMirrors);

  const opaque = matchMedia(document.documentElement.dataset.glass === 'clear'
    ? '(prefers-contrast: more), (forced-colors: active)'
    : '(prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active)');
  const resize = new ResizeObserver(entries => {
    if (!opaque.matches) for (const {target} of entries) if (target.isConnected) apply(target);
  });

  function release(el) {
    resize.unobserve(el);
    const state = observed.get(el);
    if (!state) return;
    document.getElementById(state.id)?.remove();
    mirrors.get(el)?.layer.remove();
    el.classList.remove('has-mirror');
    mirrors.delete(el);
    observed.delete(el);
    el.style.removeProperty('backdrop-filter');
  }

  const visible = new IntersectionObserver(entries => {
    for (const {target, isIntersecting} of entries) {
      if (isIntersecting && target.isConnected && !opaque.matches) resize.observe(target);
      else release(target);
    }
  }, { rootMargin: '160px' });

  function track(root, added) {
    if (root.nodeType !== Node.ELEMENT_NODE) return;
    const panels = [...root.querySelectorAll(selector)];
    if (root.matches(selector)) panels.push(root);
    for (const el of panels) {
      if (added && el.parentElement?.closest(selector)) continue;
      if (added) visible.observe(el);
      else {
        visible.unobserve(el);
        release(el);
      }
    }
  }

  // Note results, comments and semester choices are rendered after page load.
  const updates = new MutationObserver(records => {
    for (const record of records) {
      // A refreshed list can replace its wallpaper layer with new rows.
      const mirror = mirrors.get(record.target);
      if (mirror && !mirror.layer.isConnected && record.target.isConnected) {
        record.target.prepend(mirror.layer);
      }
      for (const el of record.removedNodes) track(el, false);
      for (const el of record.addedNodes) track(el, true);
    }
  });
  function refresh() {
    updates.disconnect();
    visible.disconnect();
    track(document.body, !opaque.matches);
    if (!opaque.matches) updates.observe(document.body, { childList: true, subtree: true });
  }
  opaque.addEventListener('change', refresh);
  window.addEventListener('DOMContentLoaded', refresh, { once: true });
}
