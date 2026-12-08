/* Mirror Clothing engine v1.0: live AR try-on mirror (runs on the shopper's device, free) + HD AI photo (own server).
   The garment is warped onto the body (torso follows shoulders and hips, sleeves follow the arms, trousers follow the legs),
   clipped to the body silhouette, lit with the camera's own light and folds, and hands, arms and chin stay in front.
   Shared by the custom site and the WordPress plugin. Usage: MirrorUI.open({garments:[{name,img,category}], index, hdUrl, hdHeaders}) */
(function () {
  var MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  var MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
  var FILTER = typeof CanvasRenderingContext2D !== 'undefined' && 'filter' in CanvasRenderingContext2D.prototype;
  var lmP = null;
  /* Body tracking + body mask: GPU first, CPU fallback (some browsers, e.g. Firefox, fail on the GPU delegate). */
  function getLandmarker() {
    if (!lmP) lmP = import(MP + '/vision_bundle.mjs').then(function (v) {
      return v.FilesetResolver.forVisionTasks(MP + '/wasm').then(function (fs) {
        function make(d) { return v.PoseLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: MODEL, delegate: d }, runningMode: 'VIDEO', numPoses: 1, outputSegmentationMasks: true }); }
        return make('GPU').catch(function () { return make('CPU'); });
      });
    }).catch(function (e) { lmP = null; throw e; });
    return lmP;
  }
  function loadImg(src) {
    return new Promise(function (ok, no) { var i = new Image(); i.crossOrigin = 'anonymous'; i.onload = function () { ok(i); }; i.onerror = no; i.src = src; });
  }
  function cv(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function V(x, y) { return { x: x, y: y }; }
  function add(a, b, k) { return V(a.x + b.x * (k == null ? 1 : k), a.y + b.y * (k == null ? 1 : k)); }
  function sub(a, b) { return V(a.x - b.x, a.y - b.y); }
  function len(a) { return Math.hypot(a.x, a.y) || 1e-6; }
  function unit(a) { var l = len(a); return V(a.x / l, a.y / l); }
  function mid(a, b) { return V((a.x + b.x) / 2, (a.y + b.y) / 2); }
  function perp(d) { return V(d.y, -d.x); } /* down (0,1) -> (1,0): toward the wearer's left in the raw camera image */

  /* ---------- Garment: remove the plain background, crop, and find torso, sleeves and legs ---------- */
  function prepGarment(src, cat) {
    return loadImg(src).then(function (img) {
      var w = img.naturalWidth || 600, h = img.naturalHeight || 600, c = cv(w, h), x = c.getContext('2d');
      x.drawImage(img, 0, 0, w, h);
      var d; try { d = x.getImageData(0, 0, w, h); } catch (e) { return analyse(c, cat); }
      var p = d.data, n = w * h, minX = w, minY = h, maxX = 0, maxY = 0, T = 226, G = 4, i, j, lum = null;
      if (p[3] > 0 && p[0] > T && p[1] > T && p[2] > T) {
        var seen = new Uint8Array(n), q = new Int32Array(n), qh = 0, qt = 0; lum = new Uint16Array(n);
        for (j = 0; j < n; j++) lum[j] = p[j * 4] + p[j * 4 + 1] + p[j * 4 + 2];
        /* flood fill from the edges over light, smooth pixels only, so a white garment's faint outline stops it */
        var push = function (k, from) { if (seen[k] || lum[k] < T * 3 || (from >= 0 && Math.abs(lum[k] - lum[from]) > G)) return; seen[k] = 1; p[k * 4 + 3] = 0; q[qt++] = k; };
        for (j = 0; j < w; j++) { push(j, -1); push(n - w + j, -1); }
        for (j = 0; j < h; j++) { push(j * w, -1); push(j * w + w - 1, -1); }
        while (qh < qt) { var k = q[qh++], px = k % w; if (px > 0) push(k - 1, k); if (px < w - 1) push(k + 1, k); if (k >= w) push(k - w, k); if (k < n - w) push(k + w, k); }
      }
      for (var pass = 0; pass < 2 && lum; pass++) { /* drop the light halo left around the garment edge */
        var kill = [];
        for (i = w; i < n - w; i++) if (p[i * 4 + 3] && lum[i] > 600 && (!p[i * 4 - 1] || !p[i * 4 + 7] || !p[(i - w) * 4 + 3] || !p[(i + w) * 4 + 3])) kill.push(i);
        kill.forEach(function (k) { p[k * 4 + 3] = 0; });
      }
      for (i = 0; i < n; i++) if (p[i * 4 + 3] > 20) { var X = i % w, Y = (i / w) | 0; if (X < minX) minX = X; if (X > maxX) maxX = X; if (Y < minY) minY = Y; if (Y > maxY) maxY = Y; }
      x.putImageData(d, 0, 0);
      if (maxX <= minX) return analyse(c, cat);
      var o = cv(maxX - minX + 1, maxY - minY + 1);
      o.getContext('2d').drawImage(c, minX, minY, o.width, o.height, 0, 0, o.width, o.height);
      return analyse(o, cat);
    });
  }

  function analyse(c, cat) {
    var w = c.width, h = c.height, d = c.getContext('2d').getImageData(0, 0, w, h).data, A = new Uint8Array(w * h), i, x, y;
    for (i = 0; i < w * h; i++) A[i] = d[i * 4 + 3] > 40 ? 1 : 0;
    function on(x, y) { return x >= 0 && x < w && y >= 0 && y < h && A[y * w + x]; }
    function runAt(y, x, tol) { /* opaque run on row y containing (or nearest to) x, bridging gaps up to tol (3) px */
      if (tol == null) tol = 3;
      y = Math.max(0, Math.min(h - 1, Math.round(y))); x = Math.round(x);
      for (var k = 0; !on(x, y) && k < w; k++) { if (on(x - k, y)) { x -= k; break; } if (on(x + k, y)) { x += k; break; } }
      if (!on(x, y)) return null;
      var l = x, r = x, g;
      for (g = 0; l - g - 1 >= 0 && g <= tol;) { if (on(l - g - 1, y)) { l -= g + 1; g = 0; } else g++; }
      for (g = 0; r + g + 1 < w && g <= tol;) { if (on(r + g + 1, y)) { r += g + 1; g = 0; } else g++; }
      return [l, r];
    }
    function topAt(x) { x = Math.round(x); for (var y = 0; y < h; y++) if (on(x, y)) return y; return 0; }
    function rows(y0, y1, f, nr) { var out = [], st = (y1 - y0) / nr; for (var k = 0; k <= nr; k++) { var yy = y0 + st * k, e = f(yy); if (e) out.push({ y: yy, l: e[0], r: e[1] }); } return out; }
    var m = { c: c, cat: cat }, cx = w / 2;
    if (cat === 'bottoms') {
      var wr = null; /* waistband: widest run in the top 2-9% (the very top edge is curved) */
      for (y = Math.round(h * 0.02); y < h * 0.09; y++) { var rr = runAt(y, cx); if (rr && (!wr || rr[1] - rr[0] > wr[1] - wr[0])) wr = rr; }
      wr = wr || [0, w - 1]; m.x0 = (wr[0] + wr[1]) / 2; m.ww = wr[1] - wr[0] || w;
      var yy = Math.round(h * 0.8), runs = [], s0 = -1;
      for (x = 0; x <= w; x++) { if (x < w && on(x, yy)) { if (s0 < 0) s0 = x; } else if (s0 >= 0) { if (x - s0 > 3) runs.push([s0, x - 1]); s0 = -1; } }
      var gx = -1, bd = 1e9;
      for (i = 0; i + 1 < runs.length; i++) { var gc = (runs[i][1] + runs[i + 1][0]) / 2; if (Math.abs(gc - m.x0) < bd) { bd = Math.abs(gc - m.x0); gx = Math.round(gc); } }
      if (gx > 0 && bd < w * 0.2) { /* trousers: waist part + one strip per leg */
        var cy = yy; while (cy > 0 && !on(gx, cy - 1)) cy--;
        m.cy = cy;
        m.up = rows(0, cy, function (y) { return runAt(y, m.x0); }, 4);
        m.legR = rows(cy, h - 1, function (y) { for (var xx = gx; xx >= 0 && !on(xx, Math.round(y)); xx--); return xx >= 0 ? runAt(y, xx) : null; }, 8);
        m.legL = rows(cy, h - 1, function (y) { for (var xx = gx; xx < w && !on(xx, Math.round(y)); xx++); return xx < w ? runAt(y, xx) : null; }, 8);
      } else m.rows = rows(0, h - 1, function (y) { return runAt(y, m.x0); }, 10); /* skirt */
      return m;
    }
    /* tops and one-pieces: the narrowest central run (below the sleeves) gives the torso width */
    /* tops: the hem (sleeves rarely reach it); one-pieces: the waist. Strict runs, so hanging sleeves are not merged in */
    var op = cat === 'one-pieces', a = op ? 0.22 : 0.86, b = op ? 0.5 : 0.97, best = null, my = 0, run;
    for (y = Math.round(a * h); y < b * h; y += 2) { run = runAt(y, cx, 2); if (run && (!best || (op ? run[1] - run[0] < best[1] - best[0] : run[1] - run[0] > best[1] - best[0]))) { best = run; my = y; } }
    if (cat === 'tops') my = h;
    if (!best) best = [0, w - 1];
    var tL = best[0], tR = best[1], tw = tR - tL || w;
    m.tL = tL; m.tR = tR; m.tw = tw; m.x0 = (tL + tR) / 2; m.my = my;
    m.sy = (topAt(tL + tw * 0.1) + topAt(tR - tw * 0.1)) / 2;
    function ext(y) { if (y < my) return [tL, tR]; var r = runAt(y, m.x0, 1); var t = (y - my) / Math.max(1, h - my), ex = tw * 1.6 * t * t; /* flare grows slowly, so hanging cuffs are not taken as skirt */
      return r ? [Math.max(r[0], tL - ex), Math.min(r[1], tR + ex)] : [tL, tR]; }
    m.rows = [{ y: 0, l: tL, r: tR }].concat(rows(m.sy, h - 1, ext, 10));
    /* sleeves = everything outside the torso strip, cut into their own images so they can rotate with the arms */
    var L = cv(w, h), R = cv(w, h), li = L.getContext('2d').createImageData(w, h), ri = R.getContext('2d').createImageData(w, h);
    var S = [{ n: 0, x: 0, y: 0, len: 0, px: tL, img: li, c: L }, { n: 0, x: 0, y: 0, len: 0, px: tR, img: ri, c: R }];
    var mg = tw * 0.05, yEnd = cat === 'one-pieces' ? Math.min(h, my + h * 0.1) : h; /* ignore slivers along the torso sides */
    for (y = Math.round(m.sy * 0.5); y < yEnd; y++) {
      var e = ext(y);
      for (x = 0; x < w; x++) {
        i = y * w + x; if (!A[i]) continue;
        var t = x < e[0] - mg ? S[0] : x > e[1] + mg ? S[1] : null; if (!t) continue;
        t.img.data.set(d.subarray(i * 4, i * 4 + 4), i * 4);
        t.n++; t.x += x; t.y += y; t.len = Math.max(t.len, Math.hypot(x - t.px, y - m.sy));
      }
    }
    S.forEach(function (t) { /* root = centre of the sleeve part close to the shoulder seam */
      t.rx = t.ry = t.rn = 0; if (!t.n) return;
      var d2 = t.len * 0.22, data = t.img.data;
      for (y = Math.round(m.sy * 0.5); y < yEnd; y++) for (x = 0; x < w; x++) if (data[(y * w + x) * 4 + 3] && Math.hypot(x - t.px, y - m.sy) < d2) { t.rx += x; t.ry += y; t.rn++; }
      if (t.rn) { t.rx /= t.rn; t.ry /= t.rn; } else { t.rx = t.px; t.ry = m.sy; }
    });
    S.forEach(function (t, k) {
      if (t.n < w * h * 0.008) return;
      t.c.getContext('2d').putImageData(t.img, 0, 0);
      m[k ? 'sR' : 'sL'] = { c: t.c, px: t.rx, py: t.ry, ang: Math.atan2(t.y / t.n - t.ry, t.x / t.n - t.rx), len: t.len };
    });
    return m;
  }

  /* ---------- Drawing helpers ---------- */
  function tri(x, img, s0, s1, s2, d0, d1, d2) {
    var u1 = s1.x - s0.x, v1 = s1.y - s0.y, u2 = s2.x - s0.x, v2 = s2.y - s0.y, den = u1 * v2 - u2 * v1;
    if (Math.abs(den) < 1e-6) return;
    var a = ((d1.x - d0.x) * v2 - (d2.x - d0.x) * v1) / den, b = ((d1.y - d0.y) * v2 - (d2.y - d0.y) * v1) / den,
      c = ((d2.x - d0.x) * u1 - (d1.x - d0.x) * u2) / den, dd = ((d2.y - d0.y) * u1 - (d1.y - d0.y) * u2) / den;
    var g = V((d0.x + d1.x + d2.x) / 3, (d0.y + d1.y + d2.y) / 3);
    function grow(p) { var q = sub(p, g), l = len(q); return add(p, q, 3 / l); } /* hides seams between triangles */
    var p0 = grow(d0), p1 = grow(d1), p2 = grow(d2);
    x.save(); x.beginPath(); x.moveTo(p0.x, p0.y); x.lineTo(p1.x, p1.y); x.lineTo(p2.x, p2.y); x.closePath(); x.clip();
    x.transform(a, b, c, dd, d0.x - a * s0.x - c * s0.y, d0.y - b * s0.x - dd * s0.y);
    x.drawImage(img, 0, 0); x.restore();
  }
  /* rows: [{y,l,r}] in the garment image; dst(row) -> [destLeft, destRight] */
  function strip(x, img, rows, dst) {
    var D = rows.map(dst);
    for (var i = 0; i + 1 < rows.length; i++) {
      var a = rows[i], b = rows[i + 1], A0 = V(a.l, a.y), A1 = V(a.r, a.y), B1 = V(b.r, b.y), B0 = V(b.l, b.y);
      tri(x, img, A0, A1, B1, D[i][0], D[i][1], D[i + 1][1]);
      tri(x, img, A0, B1, B0, D[i][0], D[i + 1][1], D[i + 1][0]);
    }
  }
  /* point and direction at distance l along a polyline (extends past both ends) */
  function along(P, l) {
    var i = 0, seg;
    if (l < 0) { seg = unit(sub(P[1], P[0])); return { p: add(P[0], seg, l), d: seg, i: 0 }; }
    for (; i < P.length - 1; i++) { var s = sub(P[i + 1], P[i]), sl = len(s); if (l <= sl || i === P.length - 2) return { p: add(P[i], s, l / sl), d: unit(s), i: i }; l -= sl; }
  }
  function capsule(x, a, b, w) { x.lineWidth = w; x.beginPath(); x.moveTo(a.x, a.y); x.lineTo(b.x, b.y); x.stroke(); }

  /* ---------- Mirror ---------- */
  function Mirror(video, canvas) {
    this.v = video; this.c = canvas; this.x = canvas.getContext('2d'); this.g = null; this.cat = 'tops'; this.run = false; this.sm = null; this.f = 0; this.k = 1; this.hint = null;
    this.G = cv(2, 2); this.M = cv(2, 2); this.B = cv(2, 2); this.S = cv(2, 2);
  }
  /* Camera first (the shopper sees themselves right away), body tracking loads after. */
  Mirror.prototype.start = function () {
    var self = this, md = navigator.mediaDevices;
    if (!window.isSecureContext || !md || !md.getUserMedia) return Promise.reject({ name: 'InsecureError' });
    var gum = function (c) { return Promise.race([md.getUserMedia(c), new Promise(function (_, no) { setTimeout(function () { no({ name: 'TimeoutError' }); }, 15000); })]); };
    return gum({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } }, audio: false })
      .catch(function (e) { if (e && /Overconstrained|NotReadable|Abort/.test(e.name)) return gum({ video: true, audio: false }); throw e; })
      .then(function (st) {
        if (self.dead) { st.getTracks().forEach(function (t) { t.stop(); }); return; }
        self.stream = st; self.v.srcObject = st;
        var v = self.v; v.setAttribute('playsinline', ''); v.setAttribute('autoplay', ''); v.muted = true;
        /* never wait forever: some phones fire no metadata event or keep play() pending */
        return new Promise(function (ok) { if (v.readyState >= 1) ok(); else { v.onloadedmetadata = ok; setTimeout(ok, 4000); } })
          .then(function () { var p = v.play(); if (p && p.catch) p.catch(function () {}); });
      })
      .then(function () { if (!self.dead) { self.run = true; self.loop(); } });
  };
  Mirror.prototype.track = function () { var self = this; return getLandmarker().then(function (lm) { self.lm = lm; }); };
  Mirror.prototype.setGarment = function (src, cat) { var self = this; self.cat = cat || 'tops'; return prepGarment(src, self.cat).then(function (g) { self.g = g; }); };
  Mirror.prototype.stop = function () { this.run = false; this.dead = true; if (this.stream) this.stream.getTracks().forEach(function (t) { t.stop(); }); };
  Mirror.prototype.say = function (t) { if (t !== this.hint) { this.hint = t; if (this.onHint) this.onHint(t); } };
  Mirror.prototype.loop = function () {
    if (!this.run) return;
    var v = this.v, c = this.c, x = this.x, self = this;
    if (v.videoWidth && c.width !== v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; }
    var W = c.width, H = c.height, r = null;
    x.save(); x.translate(W, 0); x.scale(-1, 1); x.drawImage(v, 0, 0, W, H);
    if (this.lm && v.readyState >= 2) try { r = this.lm.detectForVideo(v, performance.now()); } catch (e) {}
    var L = r && r.landmarks && r.landmarks[0], mk = r && r.segmentationMasks && r.segmentationMasks[0];
    if (mk) { try { this.mask(mk, W, H); } catch (e) {} if (mk.close) mk.close(); }
    if (!L) { if (this.lm) this.say('Step into the frame'); }
    else {
      this.smooth(L, W, H);
      var P = this.sm, cat = this.cat;
      if (P[11].v < 0.5 || P[12].v < 0.5) this.say('Keep your shoulders in view');
      else if (cat !== 'tops' && (P[25].v < 0.4 || P[26].v < 0.4)) this.say('Step back so your legs are visible');
      else this.say('');
      if (this.g && P[11].v > 0.5 && P[12].v > 0.5) try { this.draw(P, W, H); } catch (e) { if (!this.err && window.console) console.warn('Mirror draw error', e); this.err = e; }
    }
    x.restore();
    requestAnimationFrame(function () { self.loop(); });
  };
  Mirror.prototype.smooth = function (L, W, H) {
    if (!this.sm) this.sm = L.map(function () { return null; });
    for (var i = 0; i < L.length; i++) {
      var p = L[i], s = this.sm[i], nx = p.x * W, ny = p.y * H, vis = p.visibility == null ? 1 : p.visibility;
      if (!s) { this.sm[i] = { x: nx, y: ny, v: vis }; continue; }
      var k = Math.min(0.85, 0.35 + Math.hypot(nx - s.x, ny - s.y) / 60); /* fast moves follow quickly, small jitter is damped */
      s.x += (nx - s.x) * k; s.y += (ny - s.y) * k; s.v = vis;
    }
  };
  /* body silhouette from MediaPipe as an alpha mask */
  Mirror.prototype.mask = function (mk, W, H) {
    var f = mk.getAsFloat32Array(), mw = mk.width, mh = mk.height, B = this.B;
    if (B.width !== mw || B.height !== mh) { B.width = mw; B.height = mh; this.bi = B.getContext('2d').createImageData(mw, mh); this.bu = new Uint32Array(this.bi.data.buffer); }
    for (var i = 0, u = this.bu; i < f.length; i++) { var a = (f[i] - 0.2) * 500; u[i] = ((a < 0 ? 0 : a > 255 ? 255 : a | 0) << 24 | 0xffffff) >>> 0; }
    B.getContext('2d').putImageData(this.bi, 0, 0); this.hasMask = true;
  };
  Mirror.prototype.draw = function (P, W, H) {
    var m = this.g, cat = this.cat, G = this.G, M = this.M, S = this.S;
    [G, M].forEach(function (k) { if (k.width !== W || k.height !== H) { k.width = W; k.height = H; } });
    var g = G.getContext('2d'), mx = M.getContext('2d');
    g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.globalAlpha = 1; if (FILTER) g.filter = 'none'; g.clearRect(0, 0, W, H);
    var rs = P[12], ls = P[11], rh = P[24], lh = P[23], sw = len(sub(ls, rs)), Sm = mid(ls, rs), Hm = mid(lh, rh), hipW = len(sub(lh, rh));
    var uS = unit(sub(ls, rs)), uH = unit(sub(lh, rh)), nS = V(-uS.y, uS.x), nH = V(-uH.y, uH.x);
    var Km = mid(P[25], P[26]), Am = mid(P[27], P[28]), arms = [], sleeveFrac = [0.25, 0.25];
    if (cat === 'bottoms') {
      var s = hipW * 2.05 / m.ww, Cw = add(Hm, nH, -hipW * 0.55);
      var wd = function (base, u, row, x0) { return [add(base, u, (row.l - x0) * s), add(base, u, (row.r - x0) * s)]; };
      if (m.up) {
        var a1 = m.legR[1], b1 = m.legL[1], ext = m.up.slice(0, -1).concat([{ y: m.cy, l: Math.min(m.legR[0].l, m.legL[0].l), r: Math.max(m.legR[0].r, m.legL[0].r) }, { y: a1.y, l: Math.min(a1.l, b1.l), r: Math.max(a1.r, b1.r) }]); /* backing fills the hip wedge where legs bend */
        strip(g, m.c, ext, function (row) { return wd(add(Cw, nH, row.y * s), uH, row, m.x0); });
        var Cc = add(Cw, nH, m.cy * s), lc = function (lg) { var r0 = lg[0]; return add(Cc, uH, ((r0.l + r0.r) / 2 - m.x0) * s); }; /* legs start exactly where the waist part ends */
        [[m.legR, [lc(m.legR), P[26], P[28]]], [m.legL, [lc(m.legL), P[25], P[27]]]].forEach(function (lg) {
          strip(g, m.c, lg[0], function (row) { var a = along(lg[1], (row.y - m.cy) * s), u = perp(a.d), xs = (row.l + row.r) / 2; return wd(a.p, u, row, xs); });
        });
      } else strip(g, m.c, m.rows, function (row) { var a = along([Cw, Hm, Km, Am], row.y * s); return wd(a.p, a.i ? perp(a.d) : uH, row, m.x0); });
      sleeveFrac = [3, 3]; /* arms hang beside trousers: only the hands go in front */
    } else {
      /* width from the torso; tops are shortened if the photo is unusually long for its width */
      var s2 = sw * (cat === 'one-pieces' ? 1.0 : 1.1) / m.tw, sv = cat === 'tops' ? s2 * Math.min(1, 1.65 * m.tw / (m.c.height - m.sy)) : s2;
      var top = add(Sm, nS, -sw * 0.13), L1 = len(sub(Hm, Sm)), path = [top, Hm, Km, Am];
      var wide = function (y) { return y <= m.sy ? 1.2 : y >= m.my ? 1 : 1.2 - 0.2 * (y - m.sy) / (m.my - m.sy); }; /* shoulders are wider than the waist */
      var frame = function (y) {
        var l = (y - m.sy) * sv, a = along(path, l), u;
        if (l <= 0) u = uS; else if (a.i === 0) { var t = l / L1; u = unit(V(uS.x * (1 - t) + uH.x * t, uS.y * (1 - t) + uH.y * t)); } else u = cat === 'one-pieces' ? uH : perp(a.d);
        return { p: a.p, u: u };
      };
      /* sleeves under the torso, rotated about the garment's shoulder corner to follow each upper arm */
      [[m.sL, rs, P[14], 0, -1], [m.sR, ls, P[13], 1, 1]].forEach(function (z) {
        var sl = z[0]; if (!sl) return;
        var piv = add(add(z[1], uS, z[4] * sw * 0.06), nS, -sw * 0.02), ang = Math.atan2(z[2].y - z[1].y, z[2].x - z[1].x);
        g.save(); g.translate(piv.x, piv.y); g.rotate(ang - sl.ang); g.scale(s2 * 1.08, s2 * 1.08); g.drawImage(sl.c, -sl.px, -sl.py); g.restore();
        sleeveFrac[z[3]] = Math.min(3, sl.len * s2 / len(sub(z[2], z[1])));
      });
      strip(g, m.c, m.rows, function (row) { var f = frame(row.y), k = s2 * wide(row.y); return [add(f.p, f.u, (row.l - m.x0) * k), add(f.p, f.u, (row.r - m.x0) * k)]; });
    }
    /* keep the garment on the body: clip to the silhouette (loose hems below the hips or knees may flare out) */
    if (this.hasMask) {
      mx.setTransform(1, 0, 0, 1, 0, 0); mx.globalCompositeOperation = 'source-over'; mx.clearRect(0, 0, W, H); mx.drawImage(this.B, 0, 0, W, H);
      var skirt = cat === 'bottoms' && !m.up, cut = skirt ? Hm : cat === 'bottoms' ? Am : add(Hm, nH, -sw * 0.15);
      /* below this line, inside a band around the body, a hem may hang free of the body outline (not the sleeves) */
      var far = W + H, uu = uH, nn = V(-uu.y, uu.x), hw = skirt ? hipW * 3 : cat === 'bottoms' ? hipW * 0.01 : cat === 'tops' ? sw * 0.62 : sw * 0.95;
      /* the body mask is weak on arms: always keep sleeves inside an arm-shaped band */
      mx.strokeStyle = '#fff'; mx.lineCap = 'round'; mx.lineJoin = 'round'; mx.lineWidth = sw * 0.36;
      [[12, 14, 16], [11, 13, 15]].forEach(function (a) { mx.beginPath(); mx.moveTo(P[a[0]].x, P[a[0]].y); mx.lineTo(P[a[1]].x, P[a[1]].y); mx.lineTo(P[a[2]].x, P[a[2]].y); mx.stroke(); });
      mx.fillStyle = '#fff'; mx.beginPath(); [add(cut, uu, -hw), add(cut, uu, hw), add(add(cut, uu, hw), nn, far), add(add(cut, uu, -hw), nn, far)].forEach(function (q, i) { mx[i ? 'lineTo' : 'moveTo'](q.x, q.y); }); mx.fill();
      g.globalCompositeOperation = 'destination-in'; g.drawImage(M, 0, 0);
    }
    /* real light and folds: soft-light a blurred grey copy of the camera frame over the garment */
    if (FILTER) {
      var sw4 = Math.max(2, W >> 2), sh4 = Math.max(2, H >> 2), sx = S.getContext('2d', { willReadFrequently: true });
      if (S.width !== sw4 || S.height !== sh4) { S.width = sw4; S.height = sh4; }
      sx.globalCompositeOperation = 'source-over'; sx.filter = 'grayscale(1) blur(2px) contrast(1.35)'; sx.drawImage(this.v, 0, 0, sw4, sh4); sx.filter = 'none';
      if (this.f++ % 12 === 0) {
        var bx = Math.max(0, Math.min(Sm.x, Hm.x) / 4 - sw / 8) | 0, by = Math.max(0, Sm.y / 4) | 0, bw = Math.max(1, Math.min(sw4 - bx, sw / 4)) | 0, bh = Math.max(1, Math.min(sh4 - by, Math.max(4, (Hm.y - Sm.y) / 4))) | 0;
        try { var px = sx.getImageData(bx, by, bw, bh).data, sum = 0; for (var i = 0; i < px.length; i += 4) sum += px[i]; this.k = Math.max(0.5, Math.min(3, 128 / Math.max(8, sum / (px.length / 4)))); } catch (e) {}
      }
      /* normalise to mid grey, and use neutral grey off the body so a loose hem does not pick up the wall behind it */
      sx.globalCompositeOperation = 'copy'; sx.filter = 'brightness(' + this.k.toFixed(2) + ')'; sx.drawImage(S, 0, 0); sx.filter = 'none';
      if (this.hasMask) { sx.globalCompositeOperation = 'destination-in'; sx.drawImage(this.B, 0, 0, sw4, sh4); sx.globalCompositeOperation = 'destination-over'; sx.fillStyle = '#808080'; sx.fillRect(0, 0, sw4, sh4); }
      mx.setTransform(1, 0, 0, 1, 0, 0); mx.globalCompositeOperation = 'copy'; mx.drawImage(G, 0, 0);
      g.globalCompositeOperation = 'soft-light'; g.globalAlpha = cat === 'bottoms' && !m.up ? 0.45 : 0.8; g.drawImage(S, 0, 0, W, H);
      g.globalAlpha = 1; g.globalCompositeOperation = 'destination-in'; g.drawImage(M, 0, 0);
    }
    /* things in front of the clothes: hands, bare arms below short sleeves, chin */
    g.globalCompositeOperation = 'destination-out'; g.strokeStyle = '#000'; g.fillStyle = '#000'; g.lineCap = 'round';
    [[12, 14, 16, 20, 0], [11, 13, 15, 19, 1]].forEach(function (a) {
      var sh = P[a[0]], el = P[a[1]], wr = P[a[2]], ix = P[a[3]];
      if (el.v < 0.4 || wr.v < 0.4) return;
      var f = sleeveFrac[a[4]], ua = len(sub(el, sh));
      if (f < 1) capsule(g, add(sh, sub(el, sh), f), el, sw * 0.15);
      if (f < 1 + len(sub(wr, el)) / ua * 0.9) capsule(g, f < 1 ? el : add(el, sub(wr, el), Math.min(1, (f - 1) * ua / len(sub(wr, el)))), wr, sw * 0.11);
      if (cat !== 'bottoms') capsule(g, wr, add(wr, sub(ix, wr), 1.1), sw * 0.11);
    });
    if (cat !== 'bottoms' && P[0].v > 0.5) {
      var mo = mid(P[9], P[10]), ch = add(mo, sub(mo, P[0]), 0.7), ed = len(sub(P[7], P[8])), gr = g.createRadialGradient(0, 0, 0.55, 0, 0, 1);
      gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.save(); g.translate(ch.x, ch.y); g.rotate(Math.atan2(uS.y, uS.x)); g.scale(ed * 0.5, ed * 0.55); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill(); g.restore();
    }
    g.globalCompositeOperation = 'source-over';
    this.x.drawImage(G, 0, 0);
  };
  Mirror.prototype.snapshot = function () {
    var c = cv(this.v.videoWidth, this.v.videoHeight); c.getContext('2d').drawImage(this.v, 0, 0);
    return new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', 0.9); });
  };
  Mirror.prototype.garmentBlob = function () {
    var g = this.g.c, c = cv(g.width, g.height), x = c.getContext('2d');
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(g, 0, 0);
    return new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', 0.92); });
  };

  var CSS = '.mc-ov{position:fixed;inset:0;z-index:99999;background:rgba(10,10,12,.88);display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif}' +
    '.mc-box{background:#fff;color:#111;border-radius:14px;width:min(960px,96vw);max-height:96vh;overflow:auto;padding:14px;display:grid;gap:10px}' +
    '.mc-top{display:flex;justify-content:space-between;align-items:center}.mc-top b{font-size:16px}' +
    '.mc-main{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:10px}@media(max-width:700px){.mc-main{grid-template-columns:1fr}}' +
    '.mc-cam{position:relative;background:#222;border-radius:10px;overflow:hidden;min-height:240px}.mc-cam canvas{position:relative;z-index:1;width:100%;display:block}.mc-cam video{position:absolute;left:0;top:0;width:100%;height:100%;object-fit:cover;transform:scaleX(-1);pointer-events:none}' +
    '.mc-tag{position:absolute;top:8px;left:8px;background:#e24b4a;color:#fff;font-size:12px;padding:2px 8px;border-radius:4px}' +
    '.mc-st{position:absolute;bottom:8px;left:8px;right:8px;background:rgba(0,0,0,.55);color:#fff;font-size:13px;padding:5px 8px;border-radius:6px;text-align:center}.mc-st:empty{display:none}' +
    '.mc-strip{display:flex;gap:8px;overflow-x:auto}.mc-strip button{flex:0 0 84px;border:1px solid #ddd;border-radius:8px;background:#fafafa;padding:4px;cursor:pointer;font-size:11px}' +
    '.mc-strip button.on{border:2px solid #185fa5}.mc-strip img{width:100%;height:70px;object-fit:contain}' +
    '.mc-side{display:grid;gap:8px;align-content:start}.mc-side img{width:100%;border-radius:10px}.mc-b{padding:10px;border-radius:8px;border:1px solid #111;background:#111;color:#fff;cursor:pointer;font-size:14px}' +
    '.mc-b2{background:#fff;color:#111}.mc-note{font-size:12px;color:#666;margin:0}';

  function el(tag, cls, html) { var e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; }

  window.MirrorUI = {
    open: function (o) {
      if (!document.getElementById('mc-css')) { var st = el('style'); st.id = 'mc-css'; st.textContent = CSS; document.head.appendChild(st); }
      var gs = o.garments || [], idx = o.index || 0;
      var ov = el('div', 'mc-ov'), box = el('div', 'mc-box');
      var top = el('div', 'mc-top', '<b>Live mirror</b>'), close = el('button', 'mc-b mc-b2', 'Close');
      top.appendChild(close);
      var main = el('div', 'mc-main'), cam = el('div', 'mc-cam'), video = el('video'), canvas = el('canvas');
      video.playsInline = true; video.muted = true;
      var stat = el('div', 'mc-st'); stat.textContent = 'Starting camera...';
      cam.append(video, canvas, el('span', 'mc-tag', 'LIVE'), stat);
      var side = el('div', 'mc-side'), hd = el('button', 'mc-b', 'Create HD photo'), res = el('img');
      res.alt = 'HD try-on result'; res.style.display = 'none';
      side.append(hd, el('p', 'mc-note', 'For the HD photo, one camera frame and the garment photo are sent to our AI server. The live mirror runs only on your device.'), res);
      main.append(cam, side);
      var strip = el('div', 'mc-strip');
      box.append(top, main, strip); ov.appendChild(box); document.body.appendChild(ov);
      var m = new Mirror(video, canvas), ready = false; window.MirrorUI.active = m;
      m.onHint = function (t) { if (ready) stat.textContent = t; };
      function pick(i) {
        idx = i; ready = false; [].forEach.call(strip.children, function (b, j) { b.classList.toggle('on', j === i); });
        stat.textContent = 'Loading garment...';
        m.setGarment(gs[i].img, gs[i].category).then(function () { ready = true; stat.textContent = m.hint || ''; })
          .catch(function () { stat.textContent = 'Could not load the garment photo'; });
      }
      gs.forEach(function (g, i) {
        var b = el('button'), im = el('img'); im.src = g.img; im.alt = ''; b.appendChild(im);
        b.appendChild(document.createTextNode(g.name || 'Item')); b.onclick = function () { pick(i); }; strip.appendChild(b);
      });
      function shut() { m.stop(); ov.remove(); }
      close.onclick = shut; cam.onclick = function () { if (video.paused) video.play().catch(function () {}); };
      function camErr(e) {
        var n = (e && e.name) || '';
        if (n === 'NotAllowedError' || n === 'SecurityError') return 'Camera access is blocked. Click the camera or lock icon in the address bar, allow the camera, then open the mirror again.';
        if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No camera was found on this device.';
        if (n === 'NotReadableError' || n === 'AbortError') return 'The camera is busy in another app (Zoom, Teams, Camera app). Close it and try again.';
        if (n === 'TimeoutError') return 'The camera did not start. Allow camera access when asked. If this page is open inside Instagram, WhatsApp or Facebook, open it in Chrome or Safari instead.';
        if (n === 'InsecureError') return 'The camera needs a secure (https://) page.';
        return 'Could not start the camera' + (n || (e && e.message) ? ': ' + n + ' ' + ((e && e.message) || '') : '.');
      }
      m.start().then(function () {
        if (m.dead) return;
        stat.textContent = 'Loading body tracking...';
        return m.track().then(function () { if (gs.length) pick(idx); else stat.textContent = ''; }, function (e) {
          stat.textContent = 'Body tracking could not load (' + ((e && e.message) || e || 'network error') + '). Check your internet and reload the page.';
        });
      }, function (e) { stat.textContent = camErr(e); if (window.console) console.warn('Mirror camera error', e); });
      hd.onclick = function () {
        if (!o.hdUrl || !m.g) return;
        hd.disabled = true; hd.textContent = 'Creating HD photo...';
        Promise.all([m.snapshot(), m.garmentBlob()]).then(function (b) {
          var f = new FormData(); f.append('person', b[0], 'person.jpg'); f.append('garment', b[1], 'garment.jpg'); f.append('category', m.cat);
          return fetch(o.hdUrl, { method: 'POST', body: f, headers: o.hdHeaders || {}, credentials: 'same-origin' });
        }).then(function (r) {
          if (r.ok) return r.blob();
          return r.text().then(function (t) { try { var j = JSON.parse(t); t = j.message || j.detail || t; } catch (e) {} throw new Error(t || r.status); });
        }).then(function (blob) { res.src = URL.createObjectURL(blob); res.style.display = 'block'; })
          .catch(function (e) { alert('HD photo failed: ' + e.message); })
          .then(function () { hd.disabled = false; hd.textContent = 'Create HD photo'; });
      };
    }
  };
})();
