// Lecture de codes-barres : détecteur natif du téléphone (Android/Chrome) sinon ZXing (iPhone, PC).
// Caméra en haute définition, zone centrale agrandie, lampe et zoom si le téléphone le permet, et mode photo.

const FORMATS_NATIVE = ["ean_13", "ean_8", "upc_a", "upc_e", "code_128", "code_39"];

export function validCode(code) {
  const c = String(code || "").trim();
  if (/^\d{8}$|^\d{12}$|^\d{13}$/.test(c)) {           // EAN-8, UPC-A, EAN-13 : clé de contrôle
    const d = c.split("").map(Number), chk = d.pop();
    const s = d.reverse().reduce((a, v, i) => a + v * (i % 2 === 0 ? 3 : 1), 0);
    return (10 - (s % 10)) % 10 === chk;
  }
  if (/^\d{13}(\d{2}|\d{5})$/.test(c)) return validCode(c.slice(0, 13));   // EAN + supplément (n° de magazine)
  return /^[0-9A-Z\-. ]{6,}$/i.test(c);                 // Code 128 / 39
}
// plusieurs codes sur l'objet (ISBN imprimé + étiquette de prix abîmée…) : l'ISBN d'abord
export function bestCode(codes) {
  const ok = (codes || []).filter(validCode);
  return ok.find((c) => /^97[89]\d{10}/.test(c)) || ok[0] || null;
}

let zx = null;
function zxReader() {
  if (zx) return zx;
  const Z = window.ZXing; if (!Z) return null;
  const hints = new Map();
  const F = Z.BarcodeFormat;
  hints.set(Z.DecodeHintType.POSSIBLE_FORMATS, [F.EAN_13, F.EAN_8, F.UPC_A, F.UPC_E, F.CODE_128, F.CODE_39]);
  hints.set(Z.DecodeHintType.TRY_HARDER, true);
  const r = new Z.MultiFormatReader(); r.setHints(hints);
  zx = r; return r;
}
function zxDecodeCanvas(canvas) {
  const Z = window.ZXing, r = zxReader(); if (!r) return null;
  try {
    const bmp = new Z.BinaryBitmap(new Z.HybridBinarizer(new Z.HTMLCanvasElementLuminanceSource(canvas)));
    return r.decodeWithState(bmp).getText();
  } catch (e) { return null; } finally { try { r.reset(); } catch (e) {} }
}
async function nativeDetector() {
  if (!("BarcodeDetector" in window)) return null;
  try {
    const sup = await window.BarcodeDetector.getSupportedFormats();
    const f = FORMATS_NATIVE.filter((x) => sup.includes(x));
    return f.includes("ean_13") ? new window.BarcodeDetector({ formats: f }) : null;
  } catch (e) { return null; }
}

// lecture par le serveur (zxing-cpp) : marche avec n'importe quel téléphone ou navigateur
export async function serverDecode(blob) {
  const fd = new FormData(); fd.append("file", blob, "frame.jpg");
  const r = await fetch("/api/decode", { method: "POST", body: fd });
  if (!r.ok) return null;
  const { codes } = await r.json();
  return bestCode(codes) || null;
}

export class Scanner {
  constructor(video, onCode) { this.video = video; this.onCode = onCode; this.running = false; this.canvas = document.createElement("canvas"); this.sc = document.createElement("canvas"); this.last = ""; this.hits = 0; this.n = 0; this.busy = false; }
  // liste des caméras arrière ; sur Android, l'objectif principal s'appelle souvent « camera2 0 »
  static async cameras() {
    try {
      const all = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === "videoinput");
      const back = all.filter((d) => /back|rear|arrière|environment|camera2 0|caméra arrière/i.test(d.label));
      return back.length ? back : all;
    } catch (e) { return []; }
  }
  static bestCamera(list) {
    const saved = (() => { try { return localStorage.getItem("cm.cam"); } catch (e) { return null; } })();
    if (saved && list.some((d) => d.deviceId === saved)) return saved;
    const L = (re) => list.find((d) => re.test(d.label));
    // iPhone : la caméra « triple » ou « double grand-angle » passe toute seule en macro de près (comme l'app Appareil photo)
    const pick = L(/triple/i) || L(/dual wide|double grand|double.*grand-angle|grand-angle double/i) || L(/dual|double/i)
      // Android : l'objectif principal s'appelle souvent « camera2 0 »
      || L(/camera2 0\b|camera 0\b|0, facing back/i)
      || list.find((d) => /back|arrière/i.test(d.label) && !/ultra|tele|télé|macro|depth|profondeur|zoom/i.test(d.label));
    return pick ? pick.deviceId : null;
  }
  async start(deviceId) {
    this.stats = { frames: 0, server: 0, serverOk: 0, last: "" };
    const base = { width: { ideal: 1920 }, height: { ideal: 1080 } };
    let video = deviceId ? { ...base, deviceId: { exact: deviceId } } : { ...base, facingMode: { ideal: "environment" } };
    if (!deviceId) {
      // 1re ouverture : on demande l'accès, puis on choisit l'objectif principal s'il est reconnaissable
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
      const best = Scanner.bestCamera(await Scanner.cameras());
      const cur = this.stream.getVideoTracks()[0].getSettings().deviceId;
      if (best && best !== cur) { this.stream.getTracks().forEach((t) => t.stop()); video = { ...base, deviceId: { exact: best } }; this.stream = null; }
    }
    if (!this.stream) this.stream = await navigator.mediaDevices.getUserMedia({ audio: false, video });
    this.video.srcObject = this.stream;
    this.video.setAttribute("playsinline", ""); this.video.muted = true;
    await this.video.play();
    this.track = this.stream.getVideoTracks()[0];
    this.caps = (this.track.getCapabilities && this.track.getCapabilities()) || {};
    try { if (this.caps.focusMode?.includes("continuous")) await this.track.applyConstraints({ advanced: [{ focusMode: "continuous" }] }); } catch (e) {}
    this.deviceId = this.track.getSettings().deviceId;
    this.label = this.track.label || "";
    this.native = await nativeDetector();
    this.engine = this.native ? "natif" : window.ZXing ? "ZXing" : "aucun";
    this.running = true;
    this.loop();
    this.serverLoop();
    return this;
  }
  get hasTorch() { return !!this.caps?.torch; }
  get hasZoom() { return !!this.caps?.zoom; }
  async torch(on) { try { await this.track.applyConstraints({ advanced: [{ torch: on }] }); return true; } catch (e) { return false; } }
  async zoom(level) {
    if (!this.caps?.zoom) return false;
    const z = Math.max(this.caps.zoom.min || 1, Math.min(this.caps.zoom.max || level, level));
    try { await this.track.applyConstraints({ advanced: [{ zoom: z }] }); return true; } catch (e) { return false; }
  }
  pause() { this.paused = true; } resume() { this.paused = false; this.last = ""; this.hits = 0; }
  stop() { this.running = false; try { this.stream?.getTracks().forEach((t) => t.stop()); } catch (e) {} this.video.srcObject = null; }
  async loop() {
    while (this.running) {
      if (!this.paused && this.video.readyState >= 2) {
        let code = null; this.stats.frames++;
        try { code = await this.decodeFrame(); } catch (e) {}
        if (code && validCode(code)) {
          // ZXing : on attend deux lectures identiques pour éviter les erreurs ; le détecteur natif est fiable du premier coup
          if (this.native || code === this.last) { this.hits = 0; this.last = ""; this.onCode(code); }
          else { this.last = code; }
        }
      }
      await new Promise((r) => setTimeout(r, this.native ? 90 : 60));
    }
  }
  // en parallèle, une image toutes les ~0,7 s est confiée au serveur
  async serverLoop() {
    while (this.running) {
      await new Promise((r) => setTimeout(r, 700));
      if (!this.running || this.paused || this.busy || this.video.readyState < 2) continue;
      const v = this.video, vw = v.videoWidth, vh = v.videoHeight; if (!vw) continue;
      this.busy = true;
      try {
        const sx = vw * 0.04, sw = vw * 0.92, sy = vh * 0.2, sh = vh * 0.6, s = Math.min(1, 1800 / sw);
        const c = this.sc; c.width = Math.round(sw * s); c.height = Math.round(sh * s);
        c.getContext("2d").drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
        const blob = await new Promise((r) => c.toBlob(r, "image/jpeg", 0.85));
        this.stats.server++;
        let code = null;
        if (blob && !this.paused) {
          const fd = new FormData(); fd.append("file", blob, "frame.jpg");
          const r = await fetch("/api/decode", { method: "POST", body: fd });
          this.stats.last = r.ok ? "répond" : `erreur ${r.status}`;
          if (r.ok) { this.stats.serverOk++; code = bestCode((await r.json()).codes) || null; }
        }
        if (code && this.running && !this.paused) this.onCode(code);
      } catch (e) {} finally { this.busy = false; }
    }
  }
  async decodeFrame() {
    const v = this.video, vw = v.videoWidth, vh = v.videoHeight;
    if (!vw) return null;
    if (this.native) {
      const res = await this.native.detect(v);
      return res && res[0] ? res[0].rawValue : null;
    }
    this.n++;
    // alternance : bande centrale (là où l'on vise), puis l'image entière
    const full = this.n % 3 === 0;
    const sx = full ? 0 : vw * 0.06, sw = full ? vw : vw * 0.88, sy = full ? 0 : vh * 0.28, sh = full ? vh : vh * 0.44;
    const scale = Math.min(1, 1100 / sw);
    const c = this.canvas; c.width = Math.round(sw * scale); c.height = Math.round(sh * scale);
    const g = c.getContext("2d", { willReadFrequently: true });
    g.drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
    return zxDecodeCanvas(c);
  }
}

// Photo prise avec l'appareil (souvent plus net qu'en direct) : plusieurs tailles et rotations
export async function decodeImage(file) {
  try { const sc = await serverDecode(file); if (sc) return sc; } catch (e) {}
  const bmp = await createImageBitmap(file);
  const det = await nativeDetector();
  if (det) {
    try { const r = await det.detect(bmp); if (r[0] && validCode(r[0].rawValue)) return r[0].rawValue; } catch (e) {}
  }
  const c = document.createElement("canvas"), g = c.getContext("2d", { willReadFrequently: true });
  for (const maxSide of [1600, 1100, 2400, 800]) {
    for (const rot of [0, 90]) {
      const s = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
      const w = Math.round(bmp.width * s), h = Math.round(bmp.height * s);
      c.width = rot ? h : w; c.height = rot ? w : h;
      g.save(); if (rot) { g.translate(c.width, 0); g.rotate(Math.PI / 2); } g.drawImage(bmp, 0, 0, w, h); g.restore();
      const code = zxDecodeCanvas(c);
      if (code && validCode(code)) return code;
    }
  }
  return null;
}
