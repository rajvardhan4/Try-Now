/* Mirror Clothing engine v0.3: live AR mirror (runs on customer device, free) + HD AI photo (own server).
   Shared by the custom site and the WordPress plugin. Usage: MirrorUI.open({garments:[{name,img,category}], index, hdUrl, hdHeaders}) */
(function () {
  var MP = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
  var MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
  var lmP = null;
  /* Body tracking: GPU first, CPU fallback (some browsers, e.g. Firefox, fail on the GPU delegate). */
  function getLandmarker() {
    if (!lmP) lmP = import(MP + '/vision_bundle.mjs').then(function (v) {
      return v.FilesetResolver.forVisionTasks(MP + '/wasm').then(function (fs) {
        function make(d) { return v.PoseLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: MODEL, delegate: d }, runningMode: 'VIDEO', numPoses: 1 }); }
        return make('GPU').catch(function () { return make('CPU'); });
      });
    }).catch(function (e) { lmP = null; throw e; });
    return lmP;
  }
  function loadImg(src) {
    return new Promise(function (ok, no) { var i = new Image(); i.crossOrigin = 'anonymous'; i.onload = function () { ok(i); }; i.onerror = no; i.src = src; });
  }
  /* Removes a plain white/light background (flood fill from the edges, so white garments stay whole) and crops to the garment. */
  function prepGarment(src) {
    return loadImg(src).then(function (img) {
      var w = img.naturalWidth || 600, h = img.naturalHeight || 600, c = document.createElement('canvas');
      c.width = w; c.height = h; var x = c.getContext('2d'); x.drawImage(img, 0, 0, w, h);
      var d; try { d = x.getImageData(0, 0, w, h); } catch (e) { return c; }
      var p = d.data, n = w * h, minX = w, minY = h, maxX = 0, maxY = 0, T = 226, G = 4;
      if (p[3] > 0 && p[0] > T && p[1] > T && p[2] > T) {
        var seen = new Uint8Array(n), q = new Int32Array(n), qh = 0, qt = 0, j;
        var lum = new Uint16Array(n); for (j = 0; j < n; j++) lum[j] = p[j * 4] + p[j * 4 + 1] + p[j * 4 + 2];
        /* spread only over light pixels with a smooth change, so the faint outline of a white garment stops the fill */
        var push = function (k, from) { if (seen[k] || lum[k] < T * 3 || (from >= 0 && Math.abs(lum[k] - lum[from]) > G)) return; seen[k] = 1; p[k * 4 + 3] = 0; q[qt++] = k; };
        for (j = 0; j < w; j++) { push(j, -1); push(n - w + j, -1); }
        for (j = 0; j < h; j++) { push(j * w, -1); push(j * w + w - 1, -1); }
        while (qh < qt) { var k = q[qh++], px = k % w; if (px > 0) push(k - 1, k); if (px < w - 1) push(k + 1, k); if (k >= w) push(k - w, k); if (k < n - w) push(k + w, k); }
      }
      for (var i = 0; i < p.length; i += 4) {
        if (p[i + 3] > 20) { var k2 = i / 4, px2 = k2 % w, py = (k2 / w) | 0; if (px2 < minX) minX = px2; if (px2 > maxX) maxX = px2; if (py < minY) minY = py; if (py > maxY) maxY = py; }
      }
      x.putImageData(d, 0, 0);
      if (maxX <= minX) return c;
      var o = document.createElement('canvas'); o.width = maxX - minX + 1; o.height = maxY - minY + 1;
      o.getContext('2d').drawImage(c, minX, minY, o.width, o.height, 0, 0, o.width, o.height);
      return o;
    });
  }
  function Mirror(video, canvas) { this.v = video; this.c = canvas; this.x = canvas.getContext('2d'); this.g = null; this.cat = 'tops'; this.s = null; this.run = false; }
  /* Camera first (the shopper sees themselves right away), body tracking loads after. */
  Mirror.prototype.start = function () {
    var self = this, md = navigator.mediaDevices;
    if (!window.isSecureContext || !md || !md.getUserMedia) return Promise.reject({ name: 'InsecureError' });
    return md.getUserMedia({ video: { facingMode: 'user', width: { ideal: 960 }, height: { ideal: 720 } }, audio: false })
      .catch(function (e) { if (e && /Overconstrained|NotReadable|Abort/.test(e.name)) return md.getUserMedia({ video: true, audio: false }); throw e; })
      .then(function (st) {
        if (self.dead) { st.getTracks().forEach(function (t) { t.stop(); }); return; }
        self.stream = st; self.v.srcObject = st;
        return new Promise(function (ok) { if (self.v.readyState >= 1) ok(); else self.v.onloadedmetadata = ok; }).then(function () { return self.v.play(); });
      })
      .then(function () { if (!self.dead) { self.run = true; self.loop(); } });
  };
  Mirror.prototype.track = function () { var self = this; return getLandmarker().then(function (lm) { self.lm = lm; }); };
  Mirror.prototype.setGarment = function (src, cat) { var self = this; self.cat = cat || 'tops'; self.s = null; return prepGarment(src).then(function (g) { self.g = g; }); };
  Mirror.prototype.stop = function () { this.run = false; this.dead = true; if (this.stream) this.stream.getTracks().forEach(function (t) { t.stop(); }); };
  Mirror.prototype.loop = function () {
    if (!this.run) return;
    var v = this.v, c = this.c, x = this.x, self = this;
    if (v.videoWidth && c.width !== v.videoWidth) { c.width = v.videoWidth; c.height = v.videoHeight; }
    var W = c.width, H = c.height, r = null;
    x.save(); x.translate(W, 0); x.scale(-1, 1); x.drawImage(v, 0, 0, W, H);
    if (this.lm && v.readyState >= 2) try { r = this.lm.detectForVideo(v, performance.now()); } catch (e) {}
    var L = r && r.landmarks && r.landmarks[0];
    if (L && this.g && L[11].visibility > 0.5 && L[12].visibility > 0.5) this.draw(L, W, H);
    x.restore();
    requestAnimationFrame(function () { self.loop(); });
  };
  Mirror.prototype.draw = function (L, W, H) {
    function P(i) { return { x: L[i].x * W, y: L[i].y * H }; }
    function mid(a, b) { return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; }
    var ls = P(11), rs = P(12), lh = P(23), rh = P(24), sm = mid(ls, rs), hm = mid(lh, rh);
    var sw = Math.hypot(ls.x - rs.x, ls.y - rs.y), ang = Math.atan2(ls.y - rs.y, ls.x - rs.x), t;
    if (this.cat === 'bottoms') {
      var hw = Math.hypot(lh.x - rh.x, lh.y - rh.y), an = mid(P(27), P(28)), top = hm.y - hw * 0.45;
      t = { cx: hm.x, top: top, w: hw * 2.3, h: (an.y - top) * 1.04, a: Math.atan2(lh.y - rh.y, lh.x - rh.x) };
    } else {
      var end = this.cat === 'one-pieces' ? mid(P(25), P(26)).y + sw * 0.35 : hm.y + sw * 0.3, top2 = sm.y - sw * 0.22;
      t = { cx: sm.x, top: top2, w: sw * 2.05, h: end - top2, a: ang };
    }
    var s = this.s, k = 0.45;
    this.s = s = s ? { cx: s.cx + (t.cx - s.cx) * k, top: s.top + (t.top - s.top) * k, w: s.w + (t.w - s.w) * k, h: s.h + (t.h - s.h) * k, a: s.a + (t.a - s.a) * k } : t;
    this.x.translate(s.cx, s.top); this.x.rotate(s.a); this.x.drawImage(this.g, -s.w / 2, 0, s.w, s.h);
  };
  Mirror.prototype.snapshot = function () {
    var c = document.createElement('canvas'); c.width = this.v.videoWidth; c.height = this.v.videoHeight;
    c.getContext('2d').drawImage(this.v, 0, 0);
    return new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', 0.9); });
  };
  Mirror.prototype.garmentBlob = function () {
    var g = this.g, c = document.createElement('canvas'), x = c.getContext('2d'); c.width = g.width; c.height = g.height;
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); x.drawImage(g, 0, 0);
    return new Promise(function (ok) { c.toBlob(ok, 'image/jpeg', 0.92); });
  };

  var CSS = '.mc-ov{position:fixed;inset:0;z-index:99999;background:rgba(10,10,12,.88);display:flex;align-items:center;justify-content:center;font-family:system-ui,sans-serif}' +
    '.mc-box{background:#fff;color:#111;border-radius:14px;width:min(960px,96vw);max-height:96vh;overflow:auto;padding:14px;display:grid;gap:10px}' +
    '.mc-top{display:flex;justify-content:space-between;align-items:center}.mc-top b{font-size:16px}' +
    '.mc-main{display:grid;grid-template-columns:minmax(0,2fr) minmax(0,1fr);gap:10px}@media(max-width:700px){.mc-main{grid-template-columns:1fr}}' +
    '.mc-cam{position:relative;background:#222;border-radius:10px;overflow:hidden;min-height:240px}.mc-cam canvas{width:100%;display:block}.mc-cam video{position:absolute;width:1px;height:1px;opacity:0;pointer-events:none}' +
    '.mc-tag{position:absolute;top:8px;left:8px;background:#e24b4a;color:#fff;font-size:12px;padding:2px 8px;border-radius:4px}' +
    '.mc-st{position:absolute;bottom:8px;left:8px;right:8px;background:rgba(0,0,0,.55);color:#fff;font-size:13px;padding:5px 8px;border-radius:6px;text-align:center}' +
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
      var m = new Mirror(video, canvas);
      function pick(i) {
        idx = i; [].forEach.call(strip.children, function (b, j) { b.classList.toggle('on', j === i); });
        stat.textContent = 'Loading garment...';
        m.setGarment(gs[i].img, gs[i].category).then(function () { stat.textContent = 'Stand straight and keep your shoulders in view'; })
          .catch(function () { stat.textContent = 'Could not load the garment photo'; });
      }
      gs.forEach(function (g, i) {
        var b = el('button'), im = el('img'); im.src = g.img; im.alt = ''; b.appendChild(im);
        b.appendChild(document.createTextNode(g.name || 'Item')); b.onclick = function () { pick(i); }; strip.appendChild(b);
      });
      function shut() { m.stop(); ov.remove(); }
      close.onclick = shut;
      function camErr(e) {
        var n = (e && e.name) || '';
        if (n === 'NotAllowedError' || n === 'SecurityError') return 'Camera access is blocked. Click the camera or lock icon in the address bar, allow the camera, then open the mirror again.';
        if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'No camera was found on this device.';
        if (n === 'NotReadableError' || n === 'AbortError') return 'The camera is busy in another app (Zoom, Teams, Camera app). Close it and try again.';
        if (n === 'InsecureError') return 'The camera needs a secure (https://) page.';
        return 'Could not start the camera' + (n || (e && e.message) ? ': ' + n + ' ' + ((e && e.message) || '') : '.');
      }
      m.start().then(function () {
        if (m.dead) return;
        stat.textContent = 'Loading body tracking...';
        return m.track().then(function () { if (gs.length) pick(idx); else stat.textContent = 'Ready'; }, function (e) {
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
