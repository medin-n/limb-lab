(() => {
'use strict';
const $ = id => document.getElementById(id);
const T = window.THREE;
const fatal = msg => { const f = $('fatal'); f.textContent = msg; f.hidden = false; $('start').hidden = true; };
if (!T) { fatal('The 3D library did not load. Check the connection and reload the page.'); return; }

const TEST = !!window.__LAB_TEST;
const V3 = T.Vector3;
const UP = new V3(0, 1, 0);
const rnd = (a, b) => a + Math.random() * (b - a);
const clamp = (x, a, b) => x < a ? a : (x > b ? b : x);
const lerp = (a, b, t) => a + (b - a) * t;
const damp = (rate, dt) => 1 - Math.exp(-rate * dt);
const sstep = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const angDiff = (a, b) => { let d = (b - a) % (Math.PI * 2); if (d > Math.PI) d -= Math.PI * 2; else if (d < -Math.PI) d += Math.PI * 2; return d; };

/* ---------- settings (kept when the page reloads on a new version) ---------- */
const S = { mode: 'waves', all: false, map: 0, weapon: 0, slow: 0, chase: true, respawn: true, mute: false, debug: false, help: true, look: true };
const SLOW = [1, 0.3, 0.1];

/* ---------- renderer, scenes, cameras ---------- */
const canvas = $('view');
let renderer;
try { renderer = new T.WebGLRenderer({ canvas, antialias: true }); }
catch (e) { fatal('This browser could not start WebGL, which the game needs to draw the arena.'); return; }
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.outputEncoding = T.sRGBEncoding;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = T.PCFSoftShadowMap;
renderer.autoClear = false;
const ANISO = Math.min(8, renderer.capabilities.getMaxAnisotropy());

const scene = new T.Scene();
scene.background = new T.Color(0x0e1114);
const camera = new T.PerspectiveCamera(82, 1, 0.05, 260);
camera.rotation.order = 'YXZ';
scene.add(camera);
const gunScene = new T.Scene();
const gunCam = new T.PerspectiveCamera(60, 1, 0.01, 5);

/* ---------- the arena ---------- */
// RH is only a limit for things thrown into the sky; the outer walls are WALL_H high.
const RW = 60, RD = 44, RH = 30, WALL_H = 7, HX = RW / 2, HZ = RD / 2, STEP = 0.36;   // STEP: highest ledge you walk up without jumping
const colliders = [];   // axis-aligned boxes: buildings, stairs, catwalks, crates, barrels
const statics = [];     // meshes bullets can hit that are not people
const DISPLAY = '"Saira Stencil One","Arial Narrow",Impact,sans-serif';
const lin = hex => new T.Color(hex).convertSRGBToLinear();

function tex(w, h, draw) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; t.anisotropy = ANISO; return t;
}
const tile = (w, h, draw) => { const t = tex(w, h, draw); t.wrapS = t.wrapT = T.RepeatWrapping; return t; };
function speckle(g, W, H, n, a) { for (let i = 0; i < n; i++) { g.fillStyle = Math.random() < 0.5 ? 'rgba(255,255,255,' + a + ')' : 'rgba(0,0,0,' + a * 1.4 + ')'; g.fillRect(Math.random() * W, Math.random() * H, 1 + Math.random() * 2, 1 + Math.random() * 2); } }

/* Two maps: the desert, and the frost yard for the waves after the last weapon. Both have the same size and are built at load by
   buildMap(). useMap() puts one into the scene and into the lists below, which everything else reads. Each map is turned 180
   degrees for its other half. */
const MAPS = []; let MAP = -1, stage = null;   // stage: what the map being built adds its meshes to
const PADS = [], padRings = [], DOORS = [], BARRELS = [], SUPPLY = [], FIRST = [], START = [0, 0];
const NAV = { x: [], y: [], z: [], into: [], cell: [] }, flows = [null, null];
const refill = (a, b) => { a.length = 0; for (const x of b) a.push(x); };
const JUMP_G = 20;
// x, z on the ground, and where the pad throws you.
function makePads(list) {
  for (const [x, z, tx, ty, tz] of list) PADS.push({ x, z, tx, ty, tz }, { x: -x, z: -z, tx: -tx, ty, tz: -tz });
  for (const p of PADS) { const rise = p.ty + 1.6; p.vy = Math.sqrt(2 * JUMP_G * rise); const t = p.vy / JUMP_G + Math.sqrt(2 * 1.6 / JUMP_G); p.vx = (p.tx - p.x) / t; p.vz = (p.tz - p.z) / t; }
}

// Paint strokes and pen lines for textures: broad see-through strokes, and thin dark cracks.
function strokes(g, W, H, n, cols, a, up) { g.lineCap = 'round'; for (let i = 0; i < n; i++) { const x = rnd(-20, W), y = rnd(-20, H), l = rnd(30, 120), d = rnd(-8, 8); g.strokeStyle = 'rgba(' + pick2(cols) + ',' + rnd(a * 0.4, a) + ')'; g.lineWidth = rnd(4, 16); g.beginPath(); g.moveTo(x, y); if (up) g.quadraticCurveTo(x + d, y + l / 2, x + d / 2, y + l); else g.quadraticCurveTo(x + l / 2, y + d, x + l, y + d / 2); g.stroke(); } }
function cracks(g, W, H, n, len) { g.lineCap = 'round'; for (let i = 0; i < n; i++) { let x = rnd(0, W), y = rnd(0, H), a = rnd(0, 6.28), w = rnd(1.5, 3); for (let j = 0; j < len; j++) { a += rnd(-0.7, 0.7); const u = x + Math.cos(a) * 12, v = y + Math.sin(a) * 12; g.strokeStyle = 'rgba(24,18,16,.5)'; g.lineWidth = w; w *= 0.88; g.beginPath(); g.moveTo(x, y); g.lineTo(u, v); g.stroke(); x = u; y = v; } } }
const pick2 = a => a[Math.floor(Math.random() * a.length)];
const PPM = 36;
const spots = (g, W, H, n, colours, a) => { for (let i = 0; i < n; i++) { const x = Math.random() * W, y = Math.random() * H, r = 60 + Math.random() * 240, c = g.createRadialGradient(x, y, 0, x, y, r), q = colours[Math.random() < 0.6 ? 0 : 1]; c.addColorStop(0, 'rgba(' + q + ',' + a + ')'); c.addColorStop(1, 'rgba(' + q + ',0)'); g.fillStyle = c; g.fillRect(x - r, y - r, r * 2, r * 2); } };
// under: what lies on the ground, drawn below the pads' arrows. X and Z turn metres into pixels.
function floorTex(under) {
  const cv = document.createElement('canvas'), W = cv.width = RW * PPM, H = cv.height = RD * PPM, g = cv.getContext('2d'), X = x => (x + HX) * PPM, Z = z => (z + HZ) * PPM;
  under(g, W, H, X, Z);
  for (const p of PADS) {   // arrow showing where the pad throws you
    const a = Math.atan2(p.tz - p.z, p.tx - p.x); g.save(); g.translate(X(p.x), Z(p.z)); g.rotate(a);
    g.strokeStyle = 'rgba(240,235,220,.6)'; g.lineWidth = 5; g.beginPath(); g.arc(0, 0, 1.35 * PPM, 0, 7); g.stroke();
    g.fillStyle = '#ff6a13'; for (const d of [1.7, 2.2]) { g.beginPath(); g.moveTo(d * PPM, -14); g.lineTo((d + 0.4) * PPM, 0); g.lineTo(d * PPM, 14); g.fill(); }
    g.restore();
  }
  const t = new T.CanvasTexture(cv); t.encoding = T.sRGBEncoding; t.anisotropy = ANISO; return t;
}

const wallTex = (hi, lo, band) => tile(512, 512, (g, W, H) => {
  const hy = h => H - h / WALL_H * H;
  g.fillStyle = hi; g.fillRect(0, 0, W, H); g.fillStyle = lo; g.fillRect(0, hy(2.2), W, H);
  strokes(g, W, H, 220, ['255,240,210', '10,20,26'], 0.09, true); cracks(g, W, H, 4, 9);
  for (let i = 0; i < 26; i++) { const x = Math.random() * W, l = 40 + Math.random() * 200, c = g.createLinearGradient(0, 0, 0, l); c.addColorStop(0, 'rgba(50,40,30,.28)'); c.addColorStop(1, 'rgba(50,40,30,0)'); g.fillStyle = c; g.fillRect(x, 0, 3 + Math.random() * 9, l); }
  g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(0, 0, 3, H); g.fillRect(W / 2, 0, 3, H); g.fillRect(0, hy(2.2), W, 3); g.fillRect(0, hy(4.6), W, 3);
  g.fillStyle = band; g.fillRect(0, hy(2.5), W, hy(2.3) - hy(2.5)); g.fillStyle = '#4a443c'; g.fillRect(0, 0, W, 16);
});

function stencilTex(text, w, h) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const t = new T.CanvasTexture(c); t.encoding = T.sRGBEncoding; t.anisotropy = ANISO;
  t.userData = { paint() {
    const g = c.getContext('2d'); g.clearRect(0, 0, w, h);
    g.font = '400 ' + Math.round(h * 0.78) + 'px ' + DISPLAY; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillStyle = 'rgba(48,40,32,.78)'; g.fillText(text, w / 2, h / 2 + h * 0.04, w * 0.96);
    g.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 500; i++) { g.fillStyle = 'rgba(0,0,0,' + (0.2 + Math.random() * 0.5) + ')'; g.fillRect(Math.random() * w, Math.random() * h, 1 + Math.random() * 5, 1 + Math.random() * 2); }
    g.globalCompositeOperation = 'source-over'; t.needsUpdate = true;
  } };
  t.userData.paint(); return t;
}

const geoBox = new T.BoxGeometry(1, 1, 1);
const geoSph = new T.SphereGeometry(1, 14, 10);
const geoCyl = new T.CylinderGeometry(1, 1, 1, 14), geoCone = new T.ConeGeometry(1, 1, 8);

// Floor, outer walls with their signs, and the plain outside. signs: north, south, west, east.
function ground(floor, wallMap, plain, signs) {
  const out = new T.Mesh(new T.PlaneGeometry(400, 400), new T.MeshStandardMaterial({ color: lin(plain), roughness: 1 })); out.rotation.x = -Math.PI / 2; out.position.y = -0.3; stage.add(out);
  const f = new T.Mesh(new T.PlaneGeometry(RW, RD), new T.MeshStandardMaterial({ map: floor, roughness: 0.95, metalness: 0 }));
  f.rotation.x = -Math.PI / 2; f.receiveShadow = true; f.userData.wall = true; stage.add(f); statics.push(f);
  const wall = (len, x, z, ry) => {
    const t = wallMap.clone(); t.needsUpdate = true; t.repeat.set(len / 7, 1);
    const m = new T.Mesh(new T.PlaneGeometry(len, WALL_H), new T.MeshStandardMaterial({ map: t, roughness: 0.93 }));
    m.position.set(x, WALL_H / 2, z); m.rotation.y = ry; m.receiveShadow = true; m.userData.wall = true; stage.add(m); statics.push(m);
  };
  wall(RW, 0, -HZ, 0); wall(RW, 0, HZ, Math.PI); wall(RD, -HX, 0, Math.PI / 2); wall(RD, HX, 0, -Math.PI / 2);
  [[0, -HZ + 0.02, 0], [0, HZ - 0.02, Math.PI], [-HX + 0.02, 0, Math.PI / 2], [HX - 0.02, 0, -Math.PI / 2]].forEach(([x, z, ry], i) => {
    const s = stencilTex(signs[i], 1024, 220), m = new T.Mesh(new T.PlaneGeometry(9.3, 2), new T.MeshBasicMaterial({ map: s, transparent: true, depthWrite: false })); m.position.set(x, 4.6, z); m.rotation.y = ry; stage.add(m);
    if (document.fonts && document.fonts.load) document.fonts.load('64px "Saira Stencil One"').then(() => s.userData.paint()).catch(() => {});
  });
}
const skyDome = paint => { const m = new T.Mesh(new T.SphereGeometry(180, 48, 32), new T.MeshBasicMaterial({ side: T.BackSide, fog: false, depthWrite: false, map: tex(2048, 1024, paint) })); m.renderOrder = -2; stage.add(m); };
const skyDisc = (at, size, r, g, b) => { const m = new T.Mesh(new T.CircleGeometry(size, 48), new T.MeshBasicMaterial({ fog: false, depthWrite: false })); m.material.color.setRGB(r, g, b); m.position.copy(at).setLength(174); m.lookAt(0, 0, 0); m.renderOrder = -1; stage.add(m); };
const skyAt = (at, W, H) => [(Math.atan2(at.z, -at.x) / 6.2832 * W + W) % W, Math.acos(at.y / at.length()) / Math.PI * H];

scene.fog = new T.Fog(0, 40, 215);
const hemi = new T.HemisphereLight(0xffffff, 0xffffff, 0.6), sun = new T.DirectionalLight(0xffffff, 1.5);
{
  scene.add(hemi, sun, sun.target); const ms = Math.min(4096, renderer.capabilities.maxTextureSize); sun.castShadow = true; sun.shadow.mapSize.set(ms, ms);
  const sc = sun.shadow.camera; sc.left = -39; sc.right = 39; sc.top = 30; sc.bottom = -30; sc.near = 1; sc.far = 100; sun.shadow.bias = -0.0005; sun.shadow.normalBias = 0.03;
}

function desertAround() {
  const SUN = DESERT.sun;
  // A painted sunset. The sky sphere is seen from inside; SUN is where the light comes from.
  skyDome((g, W, H) => {
    const c = g.createLinearGradient(0, 0, 0, H); for (const [k, h] of [[0, '#0d2430'], [0.2, '#174452'], [0.34, '#2f6d74'], [0.42, '#7c9a82'], [0.47, '#dfa65e'], [0.5, '#f4b45a'], [0.53, '#b9854c'], [1, '#4f4236']]) c.addColorStop(k, h); g.fillStyle = c; g.fillRect(0, 0, W, H);
    const [sx, sy] = skyAt(SUN, W, H);
    for (const o of [-W, 0, W]) { const q = g.createRadialGradient(sx + o, sy, 0, sx + o, sy, 520); q.addColorStop(0, 'rgba(255,190,100,.8)'); q.addColorStop(0.12, 'rgba(255,150,80,.5)'); q.addColorStop(0.45, 'rgba(255,110,80,.22)'); q.addColorStop(1, 'rgba(255,90,90,0)'); g.fillStyle = q; g.fillRect(0, 0, W, H); }
    for (let i = 0; i < 420; i++) { g.fillStyle = 'rgba(235,240,255,' + rnd(0.1, 0.7) + ')'; const q = rnd(0.6, 1.7); g.fillRect(rnd(0, W), Math.pow(Math.random(), 1.5) * H * 0.3, q, q); }
    // Flat, hard-edged cloud bands, lit from below on the side of the sun.
    for (let i = 0; i < 46; i++) {
      const y = H * rnd(0.25, 0.485), x = rnd(0, W), l = rnd(120, 520), t = rnd(4, 17) * (1.2 - y / H), near = Math.max(0, 1 - Math.min(Math.abs(x - sx), W - Math.abs(x - sx)) / 700);
      for (const [dy, col] of [[0, 'rgba(' + Math.round(70 + 60 * near) + ',78,88,.7)'], [t * 0.75, 'rgba(255,' + Math.round(120 + 70 * near) + ',98,' + (0.45 + 0.5 * near) + ')']]) for (const o of [-W, 0, W]) {
        g.fillStyle = col; g.beginPath(); g.moveTo(x + o - l / 2, y + dy); g.quadraticCurveTo(x + o - l * 0.2, y + dy - t, x + o, y + dy - t * 0.7); g.quadraticCurveTo(x + o + l * 0.25, y + dy - t * 1.1, x + o + l / 2, y + dy); g.quadraticCurveTo(x + o, y + dy + t * 0.35, x + o - l / 2, y + dy); g.fill();
      }
    }
  });
  skyDisc(SUN, 11, 2.1, 0.95, 0.28);
  // Hills and a plant outside the walls, for a horizon.
  const far = new T.MeshStandardMaterial({ color: lin(0x5c6a60), roughness: 1, flatShading: true }), dark = new T.MeshStandardMaterial({ color: lin(0x3f3a42), roughness: 1 });
  for (let i = 0; i < 18; i++) { const a = i / 18 * 6.283 + rnd(-0.1, 0.1), d = rnd(95, 135), m = new T.Mesh(new T.CylinderGeometry(rnd(4, 11), rnd(20, 30), 1, 7), far); m.scale.y = rnd(14, 34); m.position.set(Math.cos(a) * d, m.scale.y / 2 - 3, Math.sin(a) * d); m.rotation.y = i; stage.add(m); }
  const out = (geo, sx, sy, sz, x, y, z) => { const m = new T.Mesh(geo, dark); m.scale.set(sx, sy, sz); m.position.set(x, y, z); stage.add(m); };
  for (const x of [-14, -8, 24]) out(geoCyl, 1.3, 24, 1.3, x, 12, -44); out(geoBox, 30, 9, 10, -4, 4.5, -42);
  out(geoCyl, 4, 4.5, 4, 42, 16, 16); for (const [x, z] of [[40, 14], [44, 14], [40, 18], [44, 18]]) out(geoBox, 0.4, 14, 0.4, x, 7, z);
  ground(floorTex((g, W, H, X, Z) => {
    g.fillStyle = '#86704f'; g.fillRect(0, 0, W, H); spots(g, W, H, 60, ['190,146,86', '58,60,54'], 0.34);   // blown sand and old stains
    strokes(g, W, H, 2600, ['206,164,104', '70,58,42', '96,92,76'], 0.16); cracks(g, W, H, 60, 14);
    g.strokeStyle = 'rgba(30,26,22,.42)'; g.lineWidth = 2; g.beginPath();
    for (let x = -HX; x <= HX; x += 4) { g.moveTo(X(x), 0); g.lineTo(X(x), H); }
    for (let z = -HZ; z <= HZ; z += 4) { g.moveTo(0, Z(z)); g.lineTo(W, Z(z)); }
    g.stroke();
  }), wallTex('#4c7480', '#35565f', '#e0701c'), 0xb0946a, ['LIMB LAB', 'LIMB LAB', 'WEST GATE', 'EAST GATE']);
}
// Night in the snow: northern lights, a big moon, pines and mountains.
function yardAround() {
  const MOON = YARD.sun;
  skyDome((g, W, H) => {
    const c = g.createLinearGradient(0, 0, 0, H); for (const [k, h] of [[0, '#050a1c'], [0.25, '#0c1b3d'], [0.42, '#1f3c66'], [0.5, '#4f7a9c'], [0.53, '#3b5878'], [1, '#26384f']]) c.addColorStop(k, h); g.fillStyle = c; g.fillRect(0, 0, W, H);
    const [sx, sy] = skyAt(MOON, W, H);
    for (const o of [-W, 0, W]) { const q = g.createRadialGradient(sx + o, sy, 0, sx + o, sy, 300); q.addColorStop(0, 'rgba(190,220,255,.7)'); q.addColorStop(0.2, 'rgba(120,170,240,.3)'); q.addColorStop(1, 'rgba(90,130,220,0)'); g.fillStyle = q; g.fillRect(0, 0, W, H); }
    for (let i = 0; i < 900; i++) { g.fillStyle = 'rgba(235,242,255,' + rnd(0.15, 0.95) + ')'; const q = rnd(0.6, 2); g.fillRect(rnd(0, W), Math.random() * H * 0.45, q, q); }
    // Curtains of light: thin upright strips along a wavy line, green at the foot and violet at the top.
    g.globalCompositeOperation = 'lighter';
    for (const [y0, amp, turns, ph, a] of [[0.36, 46, 2, 0, 0.5], [0.29, 60, 3, 2, 0.34], [0.41, 26, 4, 4, 0.3]]) for (let x = 0; x < W; x += 3) {
      const u = x / W * 6.2832, y = H * y0 + Math.sin(u * turns + ph) * amp + Math.sin(u * 7 + ph) * 12, k = Math.pow(0.5 + 0.5 * Math.sin(u * (turns + 1) + ph * 2), 1.5) * (0.65 + 0.35 * Math.sin(x * 0.11 + ph) * Math.sin(x * 0.037)), h = 70 + 120 * k, q = g.createLinearGradient(0, y - h, 0, y + 8);
      q.addColorStop(0, 'rgba(120,70,230,0)'); q.addColorStop(0.45, 'rgba(90,110,220,' + a * k * 0.5 + ')'); q.addColorStop(0.88, 'rgba(60,240,160,' + a * k + ')'); q.addColorStop(1, 'rgba(60,240,160,0)'); g.fillStyle = q; g.fillRect(x, y - h, 3, h + 8);
    }
    g.globalCompositeOperation = 'source-over';
  });
  skyDisc(MOON, 8, 1.5, 1.75, 2.1);
  const peak = new T.MeshStandardMaterial({ color: lin(0x7f93b8), roughness: 1, flatShading: true }), pine = new T.MeshStandardMaterial({ color: lin(0x1d3a3a), roughness: 1, flatShading: true }), snow = new T.MeshStandardMaterial({ color: lin(0xb9cbe2), roughness: 1, flatShading: true });
  const cone = (m, r, h, x, y, z) => { const o = new T.Mesh(geoCone, m); o.scale.set(r, h, r); o.position.set(x, y + h / 2, z); o.rotation.y = x; stage.add(o); };
  for (let i = 0; i < 16; i++) { const a = i / 16 * 6.283 + rnd(-0.1, 0.1), d = rnd(105, 140), h = rnd(24, 52); cone(peak, rnd(22, 34), h, Math.cos(a) * d, -3, Math.sin(a) * d); }
  for (let i = 0; i < 46; i++) { const a = i / 46 * 6.283 + rnd(-0.05, 0.05), k = rnd(1.15, 1.6), h = rnd(9, 17), x = Math.cos(a) * (HX + 12) * k, z = Math.sin(a) * (HZ + 14) * k; for (let j = 0; j < 3; j++) { const r = h * (0.24 - j * 0.055), y = h * (0.12 + j * 0.26); cone(pine, r, h * 0.42, x, y, z); cone(snow, r * 0.62, h * 0.24, x, y + h * 0.2, z); } }
  ground(floorTex((g, W, H, X, Z) => {
    g.fillStyle = '#aebccb'; g.fillRect(0, 0, W, H); spots(g, W, H, 70, ['222,232,242', '104,118,136'], 0.4);   // snow, blown thin in places
    speckle(g, W, H, 20000, 0.05);
    for (const z of [-12.5, 12.5]) {   // the tracks the wagons stand on
      g.fillStyle = 'rgba(58,60,68,.55)'; g.fillRect(0, Z(z - 1.6), W, 3.2 * PPM); g.fillStyle = 'rgba(50,38,30,.8)'; for (let x = -HX; x < HX; x += 0.8) g.fillRect(X(x), Z(z - 1.15), 0.28 * PPM, 2.3 * PPM);
      g.fillStyle = '#8e98a6'; for (const d of [-0.72, 0.72]) g.fillRect(0, Z(z + d) - 3, W, 6);
    }
    g.lineCap = 'round'; for (let i = 0; i < 9; i++) { const x = rnd(-24, 24), z = rnd(-8, 8), a = rnd(-0.5, 0.5); g.strokeStyle = 'rgba(70,84,104,.22)'; g.lineWidth = 9; for (const o of [-0.7, 0.7]) { g.beginPath(); g.moveTo(X(x - 9), Z(z + o - a * 4)); g.quadraticCurveTo(X(x), Z(z + o + a * 3), X(x + 9), Z(z + o + a * 6)); g.stroke(); } }   // tyre marks
    for (const [x, z] of LAMPS) { const c = g.createRadialGradient(X(x), Z(z), 0, X(x), Z(z), 5 * PPM); c.addColorStop(0, 'rgba(255,190,96,.75)'); c.addColorStop(0.5, 'rgba(255,170,80,.3)'); c.addColorStop(1, 'rgba(255,160,70,0)'); g.fillStyle = c; g.fillRect(X(x - 5), Z(z - 5), 10 * PPM, 10 * PPM); }
  }), wallTex('#76859a', '#5d6b80', '#2f8fc8'), 0x9db0c8, ['FROST YARD', 'FROST YARD', 'WEST DOCK', 'EAST DOCK']);
  const post = new T.MeshStandardMaterial({ color: lin(0x2a313c), roughness: 0.6 }), bulb = glow(new T.MeshBasicMaterial({ color: 0xffb860 }), 2.6);
  for (const [x, z] of LAMPS) { const p = new T.Mesh(geoCyl, post), b = new T.Mesh(geoSph, bulb); p.scale.set(0.05, 5, 0.05); p.position.set(x, 2.5, z); p.castShadow = true; b.scale.setScalar(0.17); b.position.set(x, 5.1, z); stage.add(p, b); }
}

// Solid boxes from corner to corner. both() also builds the same box on the other half of the map.
const boxMat = (hex, map, metal) => new T.MeshStandardMaterial({ color: lin(hex), map, roughness: metal ? 0.6 : 0.9, metalness: metal ? 0.25 : 0 });
const concTex = tile(256, 256, (g, W, H) => { g.fillStyle = '#dcd8d0'; g.fillRect(0, 0, W, H); strokes(g, W, H, 90, ['255,255,250', '60,48,40'], 0.13); cracks(g, W, H, 3, 7); g.strokeStyle = 'rgba(0,0,0,.2)'; g.lineWidth = 3; g.strokeRect(0, 0, W, H); g.fillStyle = 'rgba(0,0,0,.22)'; for (const x of [40, 216]) for (const y of [40, 216]) { g.beginPath(); g.arc(x, y, 5, 0, 7); g.fill(); } });
const ribTex = tile(256, 256, (g, W, H) => { for (let x = 0; x < W; x += 32) { const c = g.createLinearGradient(x, 0, x + 32, 0); c.addColorStop(0, '#8d8d8d'); c.addColorStop(0.3, '#f2f2f2'); c.addColorStop(0.7, '#e0e0e0'); c.addColorStop(1, '#8d8d8d'); g.fillStyle = c; g.fillRect(x, 0, 32, H); } speckle(g, W, H, 900, 0.06); });
const plateTex = tile(256, 256, (g, W, H) => { g.fillStyle = '#d6d6d2'; g.fillRect(0, 0, W, H); g.strokeStyle = 'rgba(0,0,0,.16)'; g.lineWidth = 4; for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) { const x = i * 32 + 16, y = j * 32 + 16, d = (i + j) % 2 ? 8 : -8; g.beginPath(); g.moveTo(x - 8, y - d); g.lineTo(x + 8, y + d); g.stroke(); } });
const crateTex = tex(256, 256, (g, W, H) => {   // rough planks with drawn grain, held by two battens
  for (let i = 0; i < 5; i++) { const y = i * 51.2; g.fillStyle = pick2(['#d8cdb8', '#c6b89f', '#e2d8c6']); g.fillRect(0, y, W, 51.2);
    for (let j = 0; j < 7; j++) { const q = y + rnd(5, 46); g.strokeStyle = 'rgba(50,28,12,' + rnd(0.15, 0.45) + ')'; g.lineWidth = rnd(1, 2.6); g.beginPath(); g.moveTo(rnd(0, 60), q); g.bezierCurveTo(90, q + rnd(-7, 7), 160, q + rnd(-7, 7), rnd(190, 256), q); g.stroke(); }
    g.fillStyle = 'rgba(28,16,8,.85)'; g.fillRect(0, y - 2, W, 4); }
  for (const x of [14, 206]) { g.fillStyle = '#b8a68a'; g.fillRect(x, 0, 36, H); g.strokeStyle = 'rgba(28,16,8,.85)'; g.lineWidth = 4; g.strokeRect(x, -4, 36, H + 8); g.fillStyle = 'rgba(28,16,8,.9)'; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(x + 18, i * 51.2 + 26, 4, 0, 7); g.fill(); } }
  g.strokeStyle = 'rgba(28,16,8,.9)'; g.lineWidth = 9; g.strokeRect(2, 2, W - 4, H - 4);
});
const mConc = boxMat(0x9c8f74, concTex), mStair = boxMat(0x7d735f, concTex), mDeck = boxMat(0x4f6a70, plateTex, true), mCrate = boxMat(0xa86c34, crateTex), mTrim = new T.MeshStandardMaterial({ color: lin(0xff6a13), roughness: 0.7, emissive: 0xff3a08, emissiveIntensity: 0.9 });
const mCans = [0xc05a1e, 0x2a5f70, 0x5f7040].map(c => boxMat(c, ribTex, true));
// The yard's own colours, and the snow that lies on everything there.
const yConc = boxMat(0x7f8ca0, concTex), yStair = boxMat(0x6c788b, concTex), yDeck = boxMat(0x59667a, plateTex, true), yCrate = boxMat(0x9a6a3c, crateTex), yCans = [0x2f62a0, 0xa03440, 0x2c7f74].map(c => boxMat(c, ribTex, true)), yTrim = new T.MeshStandardMaterial({ color: lin(0xffb040), roughness: 0.7, emissive: 0xffa020, emissiveIntensity: 1.1 }), mSnow = new T.MeshStandardMaterial({ color: lin(0xd3deea), roughness: 1 });
mCrate.userData.fit = yCrate.userData.fit = true;   // the picture fills each side instead of repeating
let capMat = null, trimMat = mTrim;
function solid(x0, y0, z0, x1, y1, z1, m, trim) {
  const w = x1 - x0, d = z1 - z0, cap = capMat ? 0.07 : 0, h = y1 - y0 - cap, geo = new T.BoxGeometry(w, h, d);
  if (!m.userData.fit) { const uv = geo.attributes.uv; for (let i = 0; i < 24; i++) { const f = i >> 2, u = f < 2 ? d : w, v = f === 2 || f === 3 ? d : h; uv.setXY(i, uv.getX(i) * u / 2, uv.getY(i) * v / 2); } }
  const add = o => { stage.add(o); o.updateMatrixWorld(true); statics.push(o); };
  const o = new T.Mesh(geo, m); o.position.set((x0 + x1) / 2, y0 + h / 2, (z0 + z1) / 2); o.castShadow = o.receiveShadow = true; o.userData.wall = h > 2 && w > 2 && d > 2; add(o);
  colliders.push({ min: new V3(x0, y0, z0), max: new V3(x1, y1, z1) });
  if (cap) { const c = new T.Mesh(geoBox, capMat); c.scale.set(w + 0.05, cap, d + 0.05); c.position.set(o.position.x, y1 - cap / 2, o.position.z); c.receiveShadow = true; add(c); }
  if (trim) { const t = new T.Mesh(geoBox, trimMat); t.scale.set(w + 0.05, 0.1, d + 0.05); t.position.set(o.position.x, y1 - 0.12 - cap, o.position.z); stage.add(t); }
}
function both(x0, y0, z0, x1, y1, z1, m, trim) { solid(x0, y0, z0, x1, y1, z1, m, trim); solid(-x1, y0, -z1, -x0, y1, -z0, m, trim); }
// Ten steps up to 3 m along x, from xa (bottom) to xb (top).
function stairs(xa, xb, z0, z1, m = mStair) { const n = 10, s = (xb - xa) / n; for (let i = 0; i < n; i++) { const a = xa + s * i, b = a + s; both(Math.min(a, b), 0, z0, Math.max(a, b), 0.3 * (i + 1), z1, m); } }

function desertBoxes() {
  solid(-6, 2.7, -5, 6, 3, 5, mDeck, true);                                   // centre deck, open underneath
  both(-5.8, 0, -4.8, -4.8, 2.7, -3.8, mConc); both(4.8, 0, -4.8, 5.8, 2.7, -3.8, mConc);
  solid(-1, 3, -1, 1, 4.2, 1, mConc, true);                           // cover on top of it
  stairs(-11, -6, -1.5, 1.5);
  both(-26, 0, -19, -14, 3, -11, mConc, true);                                // rooftops
  both(-18, 3, -13.5, -15.5, 4.1, -13, mConc); both(-23, 3, -16.5, -21, 4.2, -14.5, mCrate);
  stairs(-24.5, -19.5, -11, -9); both(-19.5, 0, -11, -17.5, 3, -9, mStair);
  both(-14, 2.7, -14, -4, 3, -12, mDeck, true); both(-6, 2.7, -12, -4, 3, -5, mDeck, true);   // catwalk to the centre
  both(18, 0, -18.5, 22, 6, -14, mConc, true); both(18, 6, -18.5, 22, 6.9, -18.2, mConc);      // sniper towers
  both(9, 0, -8, 15, 2.4, -5.6, mCans[0]); both(15, 0, -8, 16.4, 1.2, -6.6, mCrate);
  both(2, 0, -19, 4.4, 2.4, -13, mCans[1]); both(0.6, 0, -17.2, 2, 1.2, -15.8, mCrate);
  both(24, 0, -4, 26.4, 2.4, 2, mCans[2]); both(22.6, 0, -1.2, 24, 1.2, 0.2, mCrate);
  both(9.5, 0, -18, 11.9, 2.4, -12, mCans[0]); both(11.9, 0, -13.2, 13.3, 1.2, -11.8, mCrate);
  both(-13, 0, 6, -8, 1.1, 6.7, mConc); both(-18, 0, -5, -16.6, 1.2, -3.6, mCrate); both(-29, 0, -4, -27.6, 1.2, -2.6, mCrate);
}
// Freight yard: two trains to run along, a warehouse with a passage through it, and a tower on top.
function yardBoxes() {
  // Edges that people climb over or walk along lie on whole metres, because pathfinding works in squares of one metre.
  both(-8, 0, -4, -2, 3, 4, yConc, true); solid(-2, 2.7, -4, 2, 3, 4, yDeck);          // warehouse and passage
  solid(-2, 3, -2, 2, 5.4, 2, yConc, true); both(-7, 3, -4, -6, 4.2, -3, yCrate);
  stairs(-13, -8, -2, 2, yStair);
  both(-20, 0, -14, -10, 2.4, -11, yCans[0]); both(-7, 0, -14, 3, 2.4, -11, yCans[1]); both(6, 0, -14, 16, 2.4, -11, yCans[2]);   // the trains
  both(-22, 0, -14, -20, 1.2, -11, yCrate); both(-7, 0, -11, -5, 1.2, -9, yCrate); both(16, 0, -14, 18, 1.2, -11, yCrate);
  both(-4, 2.7, -11, -2, 3, -4, yDeck, true); both(-4, 2.4, -12, -2, 2.7, -11, yStair);        // bridge from the roof to a train
  both(-27, 0, -19, -23, 5, -15, yConc, true); both(-27, 5, -19, -23, 5.9, -18.7, yConc);      // watchtowers
  both(20, 0, -19, 27, 3, -14, yConc, true); stairs(15, 20, -19, -16, yStair); both(23, 3, -16, 25, 4.1, -15.5, yConc);   // sheds
  tank(24, -3, 2, 6); tank(-24, 3, 2, 6);
  both(-16, 0, -7, -11, 1.1, -6, yConc); both(11, 0, -8, 13, 1.2, -6, yCrate); both(-20, 0, 1, -18, 1.2, 3, yCrate); both(14, 0, -5, 16, 1.2, -3, yCrate);
}
// A round tank with snow on its lid. People walk around the box inside it, bullets hit the round wall.
function tank(x, z, r, h) {
  const b = new T.Mesh(geoTank, yCans[2]), d = new T.Mesh(geoSph, mSnow); b.scale.set(r, h, r); b.position.set(x, h / 2, z); d.scale.set(r * 1.02, 0.5, r * 1.02); d.position.set(x, h, z);
  for (const o of [b, d]) { o.castShadow = o.receiveShadow = true; stage.add(o); o.updateMatrixWorld(true); statics.push(o); }
  for (const y of [1.2, h - 0.5]) { const t = new T.Mesh(geoTank, y > 2 ? yTrim : yConc); t.scale.set(r * 1.015, 0.12, r * 1.015); t.position.set(x, y, z); stage.add(t); }
  const q = r * 0.92; colliders.push({ min: new V3(x - q, 0, z - q), max: new V3(x + q, h, z + q) });
}
const geoTank = new T.CylinderGeometry(1, 1, 1, 32);

// Jump pads.
const glow = (m, k) => { m.color.multiplyScalar(k); return m; };   // brighter than white, so it blooms
const padGlow = glow(new T.MeshBasicMaterial({ color: 0x2fc8ff }), 1.5);
function padModels() { for (const p of PADS) {
  const base = new T.Mesh(geoCyl, new T.MeshStandardMaterial({ color: lin(0x33383d), roughness: 0.5, metalness: 0.5 })), top = new T.Mesh(geoCyl, padGlow); base.scale.set(1, 0.08, 1); base.position.set(p.x, 0.04, p.z); top.scale.set(0.7, 0.03, 0.7); top.position.set(p.x, 0.085, p.z); base.receiveShadow = true; stage.add(base, top);
  for (let i = 0; i < 2; i++) { const r = new T.Mesh(new T.RingGeometry(0.72, 0.82, 32), new T.MeshBasicMaterial({ color: 0x4fe0ff, transparent: true, blending: T.AdditiveBlending, side: T.DoubleSide, depthWrite: false })); r.rotation.x = -Math.PI / 2; r.position.set(p.x, 0.1, p.z); r.userData.o = i / 2; stage.add(r); padRings.push(r); }
} }
// The pad under someone's feet, if any.
const padAt = p => p.y < 0.3 ? PADS.find(q => (q.x - p.x) * (q.x - p.x) + (q.z - p.z) * (q.z - p.z) < 1) : null;

// Doorways the raiders come through. nx, nz point into the arena.
function doorModels(list) {
  for (const [x, z, nx, nz] of list) DOORS.push({ x, z, nx, nz }); for (const d of DOORS.slice()) DOORS.push({ x: -d.x, z: -d.z, nx: -d.nx, nz: -d.nz });
  const dark = new T.MeshBasicMaterial({ color: 0x020303 }), frame = new T.MeshStandardMaterial({ color: 0x23272c, roughness: 0.6, metalness: 0.4 });
  const lamp = glow(new T.MeshBasicMaterial({ color: 0xff3018 }), 2.6);
  for (const d of DOORS) {
    const g = new T.Group(); g.position.set(d.x, 0, d.z); g.rotation.y = Math.atan2(d.nx, d.nz); stage.add(g);
    const add = (geo, mat, w, h, dp, x, y, z) => { const m = new T.Mesh(geo, mat); m.scale.set(w, h, dp); m.position.set(x, y, z); g.add(m); };
    add(new T.PlaneGeometry(1, 1), dark, 1.4, 2.3, 1, 0, 1.15, 0.012);
    add(geoBox, frame, 0.12, 2.42, 0.12, -0.76, 1.21, 0.03); add(geoBox, frame, 0.12, 2.42, 0.12, 0.76, 1.21, 0.03); add(geoBox, frame, 1.64, 0.12, 0.12, 0, 2.36, 0.03);
    add(geoBox, lamp, 0.3, 0.06, 0.05, 0, 2.52, 0.03);
  }
}

// Which boxes are near a spot, so physics does not test the whole map. Rebuilt when a barrel comes or goes.
const GC = 2, GW = Math.ceil(RW / GC), GD = Math.ceil(RD / GC); let boxGrid = [];
function buildGrid() {
  boxGrid = Array.from({ length: GW * GD }, () => []); const m = 0.6, ix = v => clamp(Math.floor((v + HX) / GC), 0, GW - 1), iz = v => clamp(Math.floor((v + HZ) / GC), 0, GD - 1);
  for (const c of colliders) for (let i = ix(c.min.x - m); i <= ix(c.max.x + m); i++) for (let j = iz(c.min.z - m); j <= iz(c.max.z + m); j++) boxGrid[j * GW + i].push(c);
}
const boxesAt = p => boxGrid[clamp(Math.floor((p.z + HZ) / GC), 0, GD - 1) * GW + clamp(Math.floor((p.x + HX) / GC), 0, GW - 1)] || colliders;

/* ---------- pathfinding: a walkable spot per square metre and level, with walk, jump, drop and jump-pad links ---------- */
function buildNav() {
  Object.assign(NAV, { x: [], y: [], z: [], into: [], cell: Array.from({ length: RW * RD }, () => []) });
  const boxes = colliders.slice(), add = (from, to, cost, kind) => NAV.into[to].push({ from, cost, kind });
  for (let j = 0; j < RD; j++) for (let i = 0; i < RW; i++) {
    // The tiny shift picks one step where a spot falls exactly between two.
    const x = i - HX + 0.5, z = j - HZ + 0.5, over = boxes.filter(c => x + 0.001 > c.min.x && x + 0.001 < c.max.x && z > c.min.z && z < c.max.z), by = boxes.filter(c => x > c.min.x - 0.3 && x < c.max.x + 0.3 && z > c.min.z - 0.3 && z < c.max.z + 0.3);
    for (const y of new Set([0].concat(over.map(c => c.max.y)))) {
      if (over.some(c => c.min.y <= y && c.max.y > y + 1e-6) || by.some(c => c.min.y < y + 1.75 && c.max.y > y + 0.65)) continue;
      NAV.cell[j * RW + i].push(NAV.x.length); NAV.x.push(x); NAV.y.push(y); NAV.z.push(z); NAV.into.push([]);
    }
  }
  const at = (i, j) => i < 0 || j < 0 || i >= RW || j >= RD ? [] : NAV.cell[j * RW + i];
  for (let j = 0; j < RD; j++) for (let i = 0; i < RW; i++) for (const a of at(i, j)) for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    if (!di && !dj) continue; const flat = k => Math.abs(NAV.y[k] - NAV.y[a]) < 0.65;
    if (di && dj) { const even = k => Math.abs(NAV.y[k] - NAV.y[a]) < 0.1; if (!at(i + di, j).some(even) || !at(i, j + dj).some(even)) continue; for (const b of at(i + di, j + dj)) if (even(b)) add(a, b, 14, 'walk'); continue; }   // corners are cut on level ground only
    for (const b of at(i + di, j + dj)) { const h = NAV.y[b] - NAV.y[a]; if (Math.abs(h) < 0.65) add(a, b, 10, 'walk'); else if (h > 0 && h < 1.35) add(a, b, 26, 'jump'); else if (h < 0 && !boxes.some(c => NAV.x[b] > c.min.x && NAV.x[b] < c.max.x && NAV.z[b] > c.min.z && NAV.z[b] < c.max.z && c.max.y > NAV.y[b] + 0.1 && c.min.y < NAV.y[a] + 1.7)) add(a, b, 16, 'drop'); }   // nothing in the way, floors included
  }
  for (const p of PADS) { const b = nodeAt(p.tx, p.tz, p.ty); if (b >= 0) for (const [ox, oz] of [[0, 0], [-1, 0], [0, -1], [-1, -1]]) { const a = nodeAt(p.x + ox + 0.01, p.z + oz + 0.01, 0); if (a >= 0) add(a, b, 22, p); } }
}
function nodeAt(x, z, y) {
  const i = Math.floor(x + HX), j = Math.floor(z + HZ); if (i < 0 || j < 0 || i >= RW || j >= RD) return -1;
  let best = -1; for (const k of NAV.cell[j * RW + i]) if (NAV.y[k] <= y + 0.7 && (best < 0 || NAV.y[k] > NAV.y[best])) best = k;
  return best;
}
function nearNode(p) {
  let best = nodeAt(p.x, p.z, p.y); if (best >= 0) return best; let bd = 1e9;
  for (let a = -2; a <= 2; a++) for (let b = -2; b <= 2; b++) { const k = nodeAt(p.x + a, p.z + b, p.y); if (k < 0) continue; const d = Math.hypot(NAV.x[k] - p.x, (NAV.y[k] - p.y) * 2, NAV.z[k] - p.z); if (d < bd) { bd = d; best = k; } }
  return best;
}
// Ways to the player from everywhere. One map for healthy people, one without jumps or pads for the wounded.
const makeFlows = () => [true, false].map(fit => ({ fit, goal: -1, next: new Int32Array(NAV.x.length).fill(-1), kind: new Array(NAV.x.length).fill(null), cost: new Int32Array(NAV.x.length) }));
function flood(F, goals) {
  goals = goals.filter(g => g >= 0); const key = goals.join(); if (!key || F.goal === key) return; F.goal = key; F.next.fill(-1); F.cost.fill(1 << 30); for (const g of goals) F.cost[g] = 0;
  const q = [goals];
  for (let c = 0; c < q.length; c++) if (q[c]) for (const n of q[c]) {
    if (F.cost[n] !== c) continue;
    for (const e of NAV.into[n]) { if (!F.fit && (e.kind === 'jump' || typeof e.kind === 'object')) continue; const t = c + e.cost; if (t < F.cost[e.from]) { F.cost[e.from] = t; F.next[e.from] = n; F.kind[e.from] = e.kind; (q[t] || (q[t] = [])).push(e.from); } }
  }
}
/* ---------- the two maps ---------- */
// look: fog, light from the sky and from the sun or moon. The rest is places: see useMap.
const LAMPS = [[-17.5, -9.5], [8.5, -9.6], [-9, -18.5], [13, -20.5], [18.5, 0.8]].flatMap(([x, z]) => [[x, z], [-x, -z]]);
const twice = list => list.flatMap(([x, z, ...r]) => [[x, z, ...r], [-x, -z, ...r]]);
const DESERT = {
  name: 'Desert', fog: [0xb08a58, 40, 215], sky: [0x7fc0cc, 0x6a5238, 0.62], light: [0xffb468, 1.6], sun: new V3(34, 21, -22), around: desertAround, boxes: desertBoxes,
  pads: [[20, -8, 20, 6, -16], [0, -10, 0, 3, -3.4], [-22, 3, -3.5, 3, 3]], doors: [[-9, -HZ, 0, 1], [14.5, -HZ, 0, 1], [-HX, -7, 1, 0], [-HX, 9, 1, 0]],
  barrels: twice([[-7.5, -7], [-13, -2.5], [-25, 11], [-3, 7.2], [-15.5, 12], [-27, -15], [-8.5, 18], [-24, -7]]), start: [3, 17], first: [[-3, 8], [1, 9.5], [6, 7], [10, 4], [-7, 11]],
  supply: twice([[20, -15.4, 6, 'ammo'], [-20, -17.8, 3, 'kit'], [27.8, -1, 0, 'kit'], [3.2, -16, 2.4, 'ammo']]).concat([[0, 0, 0, 'ammo'], [0, 0, 4.2, 'mega']]),
};
const YARD = {
  name: 'Frost Yard', fog: [0x35547a, 30, 190], sky: [0x9fb8f0, 0x4d5f80, 0.75], light: [0xbcd4ff, 1.05], sun: new V3(-26, 27, 20), snow: true, around: yardAround, boxes: yardBoxes,
  pads: [[-18, -8, -25, 5, -16.8], [0, -8.5, 0, 5.4, 0], [-26, -5, -6.5, 3, 0]], doors: [[-9, -HZ, 0, 1], [9, -HZ, 0, 1], [-HX, -10, 1, 0], [-HX, 8, 1, 0]],
  barrels: twice([[-9.2, -6], [-21.5, -10], [4.6, -10.4], [18, -9.5], [10.5, -4.6], [-28, -1], [-16, -17], [-10, 5.5]]), start: [8.5, 17.5], first: [[8.5, 9], [6, 7.5], [11.5, 9.5], [4.2, 8], [14, 8.8]],
  supply: twice([[-25, -16.6, 5, 'ammo'], [25.5, -17.5, 3, 'kit'], [-28, 4, 0, 'kit'], [1, -12.5, 2.4, 'ammo']]).concat([[0, 0, 0, 'ammo'], [0, 0, 5.4, 'mega']]),
};
function buildMap(d) {
  for (const a of [colliders, statics, PADS, padRings, DOORS]) a.length = 0;
  stage = new T.Group(); makePads(d.pads); capMat = d.snow ? mSnow : null; trimMat = d.snow ? yTrim : mTrim;
  d.around(); d.boxes(); padModels(); doorModels(d.doors); buildNav();
  MAPS.push({ d, stage, colliders: colliders.slice(), statics: statics.slice(), pads: PADS.slice(), rings: padRings.slice(), doors: DOORS.slice(), nav: Object.assign({}, NAV), flows: makeFlows() });
}
// Barrels, supplies and people have to be cleared away before and put back after: see travel and resetRoom.
function useMap(i) {
  if (i === MAP) return; const m = MAPS[i], d = m.d; if (MAP >= 0) scene.remove(MAPS[MAP].stage); MAP = i; scene.add(m.stage);
  for (const [a, b] of [[colliders, m.colliders], [statics, m.statics], [PADS, m.pads], [padRings, m.rings], [DOORS, m.doors], [BARRELS, d.barrels], [SUPPLY, d.supply], [FIRST, d.first], [START, d.start], [flows, m.flows]]) refill(a, b);
  Object.assign(NAV, m.nav); buildGrid();
  scene.fog.color.copy(lin(d.fog[0])); scene.fog.near = d.fog[1]; scene.fog.far = d.fog[2];
  hemi.color.setHex(d.sky[0]); hemi.groundColor.setHex(d.sky[1]); hemi.intensity = d.sky[2]; sun.color.setHex(d.light[0]); sun.intensity = d.light[1]; sun.position.copy(d.sun);
}
buildMap(DESERT); buildMap(YARD); useMap(0);

let flowT = 0;
function updateFlow(dt) {
  flowT -= dt; if (flowT > 0) return; flowT = 0.2;   // in the air too: nearNode finds the spot below, so hopping about can't shake them off
  if (guest()) return; const g = marks().map(m => nearNode(m.pos)); flood(flows[0], g); if (bots.some(b => b.gaitName !== 'walk')) flood(flows[1], g);
}

/* ---------- shared helpers for building people ---------- */
const col = hex => new T.Color(hex).convertSRGBToLinear();
const BLOODY = col(0x5e0a0a), ICE = col(0xa6e2ff);
const pick = a => a[Math.floor(Math.random() * a.length)];
const fabricTex = tex(128, 128, (g, W, H) => {
  g.fillStyle = '#e4e4e4'; g.fillRect(0, 0, W, H);
  for (let i = 0; i < W; i += 2) { g.fillStyle = 'rgba(0,0,0,' + rnd(0.02, 0.1) + ')'; g.fillRect(i, 0, 1, H); g.fillRect(0, i, W, 1); }
  for (let i = 0; i < 16; i++) {   // soft creases
    const x = rnd(0, W), y = rnd(0, H); g.lineWidth = rnd(2, 6); g.strokeStyle = Math.random() < 0.6 ? 'rgba(0,0,0,.1)' : 'rgba(255,255,255,.16)';
    g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + rnd(-20, 20), y + rnd(-10, 10), x + rnd(-44, 44), y + rnd(-16, 16)); g.stroke();
  }
});
fabricTex.wrapS = fabricTex.wrapT = T.RepeatWrapping; fabricTex.repeat.set(2, 1);
const matCache = {};
// A warm edge of light around people, so they stand out from the walls and from the dark.
const RIM = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
  float rim = pow(1. - clamp(dot(normal, normalize(vViewPosition)), 0., 1.), 2.5); totalEmissiveRadiance += rim * (diffuseColor.rgb * .6 + vec3(.10, .06, .03)) * (.55 + .45 * normal.y);`); };
const rimmed = m => { m.onBeforeCompile = RIM; return m; };
function mat(hex, rough, cloth) {
  const k = hex + '|' + rough + '|' + (cloth ? 1 : 0);
  return matCache[k] || (matCache[k] = rimmed(new T.MeshStandardMaterial({ color: col(hex), roughness: rough, metalness: 0, map: cloth ? fabricTex : null })));
}
const ashMat = new T.MeshStandardMaterial({ color: 0x100c0a, roughness: 1, emissive: 0xff3a08, emissiveIntensity: 0.25 });
const stumpMat = new T.MeshStandardMaterial({ color: col(0x7a0c0c), roughness: 0.3 });
const steelMat = new T.MeshStandardMaterial({ color: 0x9aa0a8, roughness: 0.3, metalness: 0.7 });
// Drawing batches. A body part is modelled from many small meshes; for drawing they are merged into one mesh in the
// part's own colour (it darkens with blood) and one mesh per kind of material for everything else.
const LAY_HIT = 1;       // meshes on this layer are never drawn, only hit by bullets
const restMat = { cloth: rimmed(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, map: fabricTex })), plain: rimmed(new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0 })) };
function hitRay(rc, hits) { if (!this.parent) return; this.matrixWorld.multiplyMatrices(this.parent.matrixWorld, this.matrix); T.Mesh.prototype.raycast.call(this, rc, hits); }
const noop = () => {};
const batches = {};      // finished shapes, shared by everyone who looks the same
function mergeGeo(list, tint) {
  const key = list.map(m => m.geometry.id + ':' + m.matrix.elements.map(e => e.toFixed(4)).join() + (tint ? m.material.color.getHex() : '')).join('|') + tint;
  if (batches[key]) return batches[key];
  const pos = [], nor = [], uv = [], colr = [], idx = [], v = new T.Vector3(), nm = new T.Matrix3();
  for (const m of list) {
    const g = m.geometry, P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv, c = m.material.color, at = pos.length / 3;
    nm.getNormalMatrix(m.matrix);
    for (let i = 0; i < P.count; i++) {
      v.fromBufferAttribute(P, i).applyMatrix4(m.matrix); pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(N, i).applyMatrix3(nm).normalize(); nor.push(v.x, v.y, v.z);
      uv.push(U.getX(i), U.getY(i)); if (tint) colr.push(c.r, c.g, c.b);
    }
    for (let i = 0; i < g.index.count; i++) idx.push(at + g.index.getX(i));
  }
  const o = new T.BufferGeometry(), f = (n, a, k) => o.setAttribute(n, new T.Float32BufferAttribute(a, k));
  f('position', pos, 3); f('normal', nor, 3); f('uv', uv, 2); if (tint) f('color', colr, 3);
  o.setIndex(idx); o.computeBoundingSphere();
  return batches[key] = o;
}
function batch(seg) {
  const sets = { own: [], cloth: [], plain: [], steel: [] };
  for (const m of seg.vis.children.slice()) {
    if (!m.isMesh || !m.visible) continue;
    m.updateMatrix(); const q = m.material;
    sets[q === seg.mat ? 'own' : q === steelMat ? 'steel' : q.map ? 'cloth' : 'plain'].push(m);
    if (m.userData.ref) { m.layers.set(LAY_HIT); m.raycast = hitRay; m.updateMatrixWorld = noop; } else seg.vis.remove(m);
  }
  for (const k in sets) if (sets[k].length) {
    const m = new T.Mesh(mergeGeo(sets[k], k in restMat), k === 'own' ? seg.mat : k === 'steel' ? steelMat : restMat[k]);
    m.castShadow = k !== 'steel'; m.receiveShadow = true; m.matrixAutoUpdate = false; seg.vis.add(m);
  }
}
const SKINS = [0xe8b48c, 0xd89c74, 0xbd8259, 0x8d5c3c, 0x5f3d2a], HAIRS = [0xe8e2d4, 0xe8e2d4, 0x2a1c14, 0x7a3e1c, 0x9a958c];
const TOPS = [0xd8ccae, 0xa5482c, 0x3a6670, 0xb0843c, 0x66704a, 0xcdbf9c], PANTS = [0x3c566e, 0x5e5038, 0x3e4a50, 0x586044], SHOES = [0x1c1a19, 0x3a2a1e];
const lathe = (p, n) => new T.LatheGeometry(p.map(q => new T.Vector2(q[0], q[1])), n || 14);
const GEO = {
  chest: lathe([[0.001, 0.05], [0.147, 0.05], [0.152, 0.1], [0.147, 0.17], [0.16, 0.26], [0.184, 0.36], [0.192, 0.42], [0.168, 0.475], [0.1, 0.515], [0.056, 0.54], [0.001, 0.545]], 20),
  pelvis: lathe([[0.001, -0.11], [0.09, -0.105], [0.145, -0.05], [0.155, 0.02], [0.148, 0.085], [0.001, 0.09]], 18),
  ua: lathe([[0.001, -0.312], [0.047, -0.31], [0.047, -0.25], [0.051, -0.16], [0.058, -0.07], [0.06, 0], [0.046, 0.045], [0.001, 0.06]]),
  fa: lathe([[0.001, -0.275], [0.025, -0.27], [0.028, -0.24], [0.042, -0.1], [0.043, -0.03], [0.036, 0.02], [0.001, 0.035]]),
  th: lathe([[0.001, -0.45], [0.05, -0.435], [0.057, -0.38], [0.069, -0.22], [0.08, -0.08], [0.078, 0], [0.05, 0.05], [0.001, 0.06]]),
  sn: lathe([[0.001, -0.4], [0.042, -0.395], [0.044, -0.34], [0.056, -0.15], [0.057, -0.06], [0.052, 0.01], [0.001, 0.04]]),
  cap: new T.SphereGeometry(1, 18, 10, 0, Math.PI * 2, 0, 1.75),
};
// Seen from both sides: for open shells.
const twoSided = g => { const q = Array.from(g.index.array), n = q.length; for (let i = 0; i < n; i += 3) q.push(q[i], q[i + 2], q[i + 1]); g.setIndex(q); return g; };
const chestR = y => { const P = [[0.05, 0.147], [0.1, 0.152], [0.17, 0.147], [0.26, 0.16], [0.36, 0.184], [0.42, 0.192], [0.475, 0.168]]; for (let i = 1; i < P.length; i++) if (y <= P[i][0]) return P[i - 1][1] + (P[i][1] - P[i - 1][1]) * (y - P[i - 1][0]) / (P[i][0] - P[i - 1][0]); return 0.16; };
const bandAt = (y, h) => lathe([[chestR(y) + 0.004, y], [chestR(y + h) + 0.004, y + h]], 20), BANDS = [0.085, 0.145, 0.205, 0.265, 0.325, 0.385].map(y => bandAt(y, 0.03));
const OPEN = twoSided(new T.LatheGeometry([[0.155, 0.03], [0.158, 0.17], [0.172, 0.26], [0.196, 0.36], [0.204, 0.42], [0.178, 0.482], [0.105, 0.522]].map(q => new T.Vector2(q[0], q[1])), 20, 0.42, Math.PI * 2 - 0.84));   // a waistcoat or jacket, open at the front
const OPENFAT = OPEN.clone(); { const P = OPENFAT.attributes.position; for (let i = 0; i < P.count; i++) P.setZ(i, P.getZ(i) * lerp(0.7, 1.2, Math.sqrt(Math.max(0, 1 - ((P.getY(i) - 0.17) / 0.24) ** 2)))); }   // the same, around a belly
const geoDot = new T.SphereGeometry(1, 9, 7), geoRing = new T.TorusGeometry(1, 0.2, 6, 14);
// A hood: a shell with a gap at the front, visible from inside too.
const HOOD = (() => { const g = new T.SphereGeometry(1, 18, 12, Math.PI / 2 + 0.72, Math.PI * 2 - 1.44, 0, 2.5), q = Array.from(g.index.array), n = q.length; for (let i = 0; i < n; i += 3) q.push(q[i], q[i + 2], q[i + 1]); g.setIndex(q); return g; })();
const SKIRT = lathe([[0.001, 0.09], [0.15, 0.09], [0.165, -0.05], [0.2, -0.2], [0.245, -0.36], [0.225, -0.35], [0.001, -0.1]], 16);
const SPIKE = new T.ConeGeometry(1, 1, 7); SPIKE.translate(0, 0.35, 0);
function shape(geo, m, sx, sy, sz, x, y, z) { const o = new T.Mesh(geo, m); o.scale.set(sx, sy, sz); return place(o, x, y, z); }
function place(m, x, y, z) { m.position.set(x || 0, y || 0, z || 0); m.castShadow = true; m.receiveShadow = true; return m; }
function box(w, h, d, mat, x, y, z) { const m = new T.Mesh(geoBox, mat); m.scale.set(w, h, d); return place(m, x, y, z); }
function sph(r, mat, x, y, z) { const m = new T.Mesh(geoSph, mat); m.scale.set(r, r, r); return place(m, x, y, z); }
function cyl(r, h, mat, x, y, z) { const m = new T.Mesh(geoCyl, mat); m.scale.set(r, h, r); return place(m, x, y, z); }

// Body measurements in metres. The torso origin sits on the hip line.
const D = { shX: 0.222, shY: 0.47, hipX: 0.095, hipY: -0.02, ua: 0.29, fa: 0.30, th: 0.42, sn: 0.39, sole: 0.455, neckY: 0.56, hdY: 0.68 };
const HP = { torso: 100, head: 50, ua: 42, fa: 32, th: 54, sn: 38 };
const TEAR = 0.4;        // pistol and rifle tear a limb off once it is this far past zero (share of its hit points)
const canTear = (ref, w) => ref.hp <= (w.gib ? 0 : -TEAR * ref.max);
const HEAD_MULT = 2.5;   // damage multiplier for head shots
const PART = { torso: 'Torso', head: 'Head', uaL: 'Left upper arm', uaR: 'Right upper arm', faL: 'Left forearm', faR: 'Right forearm', thL: 'Left thigh', thR: 'Right thigh', snL: 'Left shin', snR: 'Right shin' };
const DISTAL = { uaL: 'faL', uaR: 'faR', thL: 'snL', thR: 'snR' };
const ENDS = { ua: ['sh', 'el'], fa: ['el', 'ha'], th: ['hip', 'kn'], sn: ['kn', 'ft'] };
const POSE0 = { tP: 0, tR: 0, tY: 0, hP: 0, hY: 0, hipL: 0, hipR: 0, knL: 0.06, knR: 0.06, abL: 0, abR: 0, shL: 0.03, shR: 0.03, saL: 0.07, saR: 0.07, elL: 0.25, elR: 0.25 };

const parts = new Set();   // every body mesh a bullet can hit
const bots = [];           // people still on their feet (or crawling)
const bodies = [];         // physics bodies: ragdolls and loose limbs
const emitters = [];       // bleeding wounds
const stats = { down: 0, limbs: 0, heads: 0, shots: 0, hits: 0, kills: 0 };
let clock = 0, real = 0, frameNo = 0, started = false, paused = false;

const player = { pos: new V3(3, 0, 17), vel: new V3(), vy: 0, yaw: 0, pitch: -0.03, ground: true, bob: 0, hp: 100, focus: 100, dead: false, hurt: 0, roll: 0, iceHand: 0, iceLeg: 0 };

// Co-op, in short: the host's game runs the raiders and the waves. Guests draw them from the host's updates and send in what
// their shots hit. Details are in the co-op section. role: '' when playing alone, 'host' or 'guest'.
const net = { role: '', id: 0, name: '', code: '', peers: new Map(), links: new Map(), said: [] };
let showing = false;     // drawing an explosion the host reported, not causing one
let credit = 0;          // whose shot is being worked out right now: a player's id, 0 for the host or a player alone
const pack = v => [+v.x.toFixed(2), +v.y.toFixed(2), +v.z.toFixed(2)], unpack = a => new V3(+a[0] || 0, +a[1] || 0, +a[2] || 0);
function tellAll(ev, except) { if (net.role === 'host') for (const l of net.links.values()) if (l.id !== except || !except) l.out.push(ev); }
function tellHost(ev) { if (net.role === 'guest' && !showing) net.said.push(ev); }
const guest = () => net.role === 'guest', rushing = () => !!net.role && S.slow > 0;   // rush: what slow motion becomes when friends share the clock
function as(who, fn) { const was = credit; credit = who; try { return fn(); } finally { credit = was; } }
// Everyone a raider can go for, and the one this raider is after: the nearest, without switching back and forth.
function marks() { const l = player.dead ? [] : [player]; for (const p of net.peers.values()) if (!p.dead && p.ready) l.push(p); return l.length ? l : [player]; }
function markFor(b) {
  if (!net.role) return player; const l = marks(), d = m => m.pos.distanceTo(b.pos) - (m === b.mark ? 3 : 0);
  return b.mark = l.reduce((a, m) => d(m) < d(a) ? m : a);
}
function hurtMark(m, dmg, from) { if (m === player) hurt(dmg, from); else { const l = net.links.get(m.id); if (l) l.out.push(['hurt', +dmg.toFixed(1), pack(from)]); } }

function stain(seg) { seg.mat.color.copy(seg.base).lerp(BLOODY, clamp(1 - Math.max(0, seg.hp) / seg.max, 0, 1) * (seg.name === 'head' ? 0.35 : 0.6)); if (seg.ice > 0) seg.mat.color.lerp(ICE, seg.ice * 0.9); }

// True when no crate stands between two points.
function clearLine(ax, ay, az, bx, by, bz) {
  for (const c of colliders) {
    let t0 = 0, t1 = 1, ok = true;
    for (const [o, d, lo, hi] of [[ax, bx - ax, c.min.x, c.max.x], [ay, by - ay, c.min.y, c.max.y], [az, bz - az, c.min.z, c.max.z]]) {
      if (Math.abs(d) < 1e-6) { if (o < lo || o > hi) { ok = false; break; } continue; }
      const u = (lo - o) / d, v = (hi - o) / d; t0 = Math.max(t0, Math.min(u, v)); t1 = Math.min(t1, Math.max(u, v));
      if (t0 > t1) { ok = false; break; }
    }
    if (ok) return false;
  }
  return true;
}

/* ---------- people: a jointed figure posed by code every frame ---------- */
// kind: 'melee' (knife or bat), 'gunner' (pistol, keeps its distance), 'heavy' (vest and helmet, slower), 'frost' (gunner
// with frost balls), 'brute' (slow giant: slams the ground, hurls rocks, weak core on its back), 'boss' (a bigger brute),
// 'ally' (a friend in co-op). spd: share of full running speed, so early waves can be slow.
const glowRed = new T.MeshBasicMaterial({ color: 0xff3a12 }); glowRed.color.multiplyScalar(2.6);
// Who the raiders are. Each style comes with FACES different faces; LOOKS of them in all, so their shapes can be kept and reused.
const STYLES = ['punk', 'metal', 'biker', 'hippie', 'cowboy', 'wrestler', 'gangster', 'lumberjack', 'clown', 'sailor'], FACES = 10, LOOKS = STYLES.length * FACES;
// Bodies. k: height, x and z: width and depth, arm and leg: thickness, pace: speed, hp: health, way: how they move (see strut).
const BUILDS = {
  normal: { k: 1, x: 1, z: 1, arm: 1, leg: 1, pace: 1, hp: 1 },
  thin: { k: 1.04, x: 0.78, z: 0.8, arm: 0.72, leg: 0.72, pace: 1.15, hp: 0.85, flat: true },
  tall: { k: 1.24, x: 0.66, z: 0.72, arm: 0.58, leg: 0.6, pace: 1, hp: 0.9, flat: true, way: 'lanky' },
  fat: { k: 1.02, x: 1.55, z: 1.7, arm: 1.55, leg: 1.5, pace: 0.7, hp: 1.5, gut: 1.25, way: 'waddle' },
  short: { k: 0.84, x: 1.25, z: 1.35, arm: 1.3, leg: 1.3, pace: 0.9, hp: 1.1, gut: 1.1, way: 'waddle' },
  strong: { k: 1.1, x: 1.18, z: 1.12, arm: 1.4, leg: 1.15, pace: 0.88, hp: 1.25, way: 'stomp' },
  mage: { k: 1.3, x: 0.9, z: 0.95, arm: 0.85, leg: 0.8, pace: 0.85, hp: 1, flat: true, way: 'glide' },
  small: { k: 0.86, x: 0.86, z: 0.9, arm: 0.8, leg: 0.8, pace: 1.35, hp: 0.7, flat: true, way: 'dash' },
};
const SHAPES = ['normal', 'fat', 'tall', 'normal', 'thin', 'short', 'strong', 'small', 'fat', 'tall'];   // one for each of the FACES
const WAYS = { punk: 'pogo', metal: 'bang', biker: 'swagger', hippie: 'float', cowboy: 'swagger', wrestler: 'stomp', gangster: 'swagger', lumberjack: 'stomp', clown: 'skip', sailor: 'sway' };
const CADENCE = { waddle: 1.35, lanky: 0.85, dash: 1.12, glide: 1.5, skip: 0.9, stomp: 1.05 };   // steps for the same distance: short legs swings need more of them
let seedNow = 0;
const dice = seed => { let a = seed >>> 0; return () => { a = a + 0x6d2b79f5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; };
const chance = p => Math.random() < p;
// Clothes: torso, sleeves (arm: bare, short or long), trousers, shoes, width of the body, belly.
function outfit(style) {
  const o = { arm: 'short', w: 1, belly: 0, bare: false, shoe: pick(SHOES), pants: pick(PANTS), top: pick(TOPS), hair: pick(HAIRS), skin: pick(SKINS) };
  const is = {
    punk: { top: pick([0xb8b2a0, 0x1c1c20, 0xa02a2a]), pants: pick([0x9c2430, 0x2a2c34, 0x3f6a48]), shoe: 0x141316, arm: chance(0.6) ? 'bare' : 'short', w: 0.9, hair: pick([0x4fdc3a, 0xff3d8e, 0xf2c51c, 0x2fb4f0, 0xe8402a, 0x9a4cf0]), over: 0x17161a },
    metal: { top: 0x191a1e, pants: pick([0x17181c, 0x33435c]), shoe: 0xc9c4b8, arm: chance(0.4) ? 'bare' : 'short', w: 0.94, hair: pick([0x14100e, 0x14100e, 0xd2b468, 0x6e2f16]), over: chance(0.5) ? 0x3b5878 : 0 },
    biker: { top: pick([0xcfc8b8, 0x9a9b98, 0x8a2a22]), pants: pick([0x2b3a50, 0x1c1c20]), shoe: 0x141210, arm: chance(0.7) ? 'bare' : 'short', w: 1.16, belly: 1.25, hair: pick([0xb9b4a8, 0x8f3f18, 0x3a2a20, 0xe8e2d4]), over: 0x1a1512 },
    hippie: { top: pick([0xd8ccae, 0xc26a2c, 0x7f9a5a, 0x9a6a9c]), bare: true, arm: pick(['long', 'short']), w: 0.92, belly: chance(0.5) ? 0.9 : 0, hair: pick([0xe8e2d4, 0xc9a45c, 0x6a4326]) },
    cowboy: { top: pick([0xcdbf9c, 0x5a7c94, 0xb0503a]), pants: 0x3c566e, shoe: 0x5a3418, arm: 'long', hair: pick([0x6a4326, 0xb9b4a8, 0x2a1c14]), over: pick([0x5c3a20, 0x2a2420]) },
    wrestler: { arm: 'bare', w: 1.2, belly: chance(0.5) ? 1.1 : 0, pants: pick([0xc02a2a, 0x2a56c0, 0x1f8a5a, 0x6a2aa8]), shoe: 0xd8c040, mask: pick([[0xc02a2a, 0xe8d9a0], [0x2a56c0, 0xe8e2d4], [0x1c1c20, 0xf0a020], [0x1f8a5a, 0xf0c030], [0xd8d2c4, 0xc02a2a]]) },
    gangster: { top: 0xd8d2c4, pants: pick([0x24262c, 0x3a3430, 0x2a3440]), shoe: 0x141210, arm: 'long', hair: 0x14100e, belly: chance(0.4) ? 1 : 0 },
    lumberjack: { top: pick([0xb02c22, 0x2f6a4a]), pants: 0x4a3a2a, shoe: 0x6a4320, arm: 'long', w: 1.12, hair: pick([0xb24a18, 0x4a2a16, 0x1c1410]) },
    clown: { top: pick([0xe0b428, 0x8a3cc0, 0x2fa08c]), pants: pick([0xc03048, 0x2a56c0, 0x3a8a4a]), shoe: 0xc02a2a, arm: 'long', skin: 0xd6d2c6, belly: chance(0.6) ? 1.05 : 0, hair: pick([0xe0401c, 0x2fa0e0, 0x4fc03a]) },
    mage: { top: 0xd8d4c6, pants: 0x17151c, shoe: 0x101014, arm: 'long', skin: 0xd9c3b0, hair: 0x14100e, over: 0x1c1826 },
    sailor: { top: 0xcfcabc, pants: 0x26364e, shoe: 0x17151a, arm: 'short', w: 1.05, belly: chance(0.5) ? 1 : 0, hair: pick([0xe8e2d4, 0xe8e2d4, 0x6a4326]) },
  }[style];
  Object.assign(o, is); if (o.mask) o.top = o.skin; o.sleeve = style === 'gangster' ? o.pants : style === 'mage' ? o.over : o.top; if (style === 'gangster') o.over = o.pants;
  return o;
}
const boneCol = 0xcdbf9f, HUES = [0xff7a1a, 0x22b8e8, 0x57c43a, 0xe8c51f];
class Bot {
  constructor(x, z, yaw, kind, tough, spd = 1, hue = 0) {
    const big = this.big = kind === 'brute' || kind === 'boss', ally = kind === 'ally'; this.boss = kind === 'boss'; this.k = this.boss ? 1.85 : big ? 1.4 : 1; this.spd = spd; this.by = 0;
    this.alive = true; this.frost = kind === 'frost'; this.kind = this.frost ? 'gunner' : kind || 'melee'; const heavy = this.kind === 'heavy';
    this.cold = this.frozen = this.burn = this.slam = this.tiny = this.tinyT = 0;
    const mage = this.mage = kind === 'mage'; this.tank = big || mage; this.bl = null; this.blT = 2.5; this.sum = 0; this.trickT = 2; this.wind = 0;
    const was = Math.random, look = mage ? 4 : seedNow % 1000 % LOOKS; if (!ally) Math.random = dice(look * 7919 + 5);   // clothes and face depend on the look alone, everything else on the seed
    const style = big || ally || this.frost ? '' : mage ? 'mage' : STYLES[look % STYLES.length], O = outfit(style || 'lumberjack'); this.style = style;
    const bd = this.build = BUILDS[mage ? 'mage' : big || ally ? 'normal' : SHAPES[(Math.floor(look / STYLES.length) + look % STYLES.length * 3) % FACES]]; if (bd.gut) O.belly = Math.max(O.belly, bd.gut); else if (bd.flat) O.belly = 0;
    if (!big) this.k = bd.k; this.way = big || ally ? '' : this.frost ? 'glide' : bd.way || (heavy ? 'stomp' : WAYS[style]);
    const reaper = this.frost, skin = big ? (this.boss ? 0x8a4438 : pick([0x7d8f63, 0x8a7a9c, 0x9c7c50, 0x5f8a8c])) : reaper ? pick([0xb9b8a4, 0x9fb0b0, 0xb4a08a]) : O.skin, hair = O.hair, top = big ? skin : heavy ? 0x3a3f40 : ally ? HUES[hue % 4] : reaper ? pick([0x1b1d24, 0x2a1c1c, 0x1a2620]) : O.top, pants = big ? 0x3a2f2c : ally ? 0x2c323c : reaper ? top : O.pants, shoe = mat(big ? skin : O.shoe, 0.6), sleeves = !big && (heavy || ally || reaper || O.arm === 'long'), bareArm = style && !heavy && O.arm === 'bare', armC = heavy || !style ? top : bareArm ? O.skin : O.sleeve, bare = !!style && !heavy && O.bare;
    const skinM = mat(skin, 0.62), pantsM = mat(pants, 0.92, true);
    this.root = new T.Group(); this.root.scale.setScalar(this.k); this.torso = new T.Group(); this.root.add(this.torso);
    this.segs = {}; this.N = {};
    const mk = (name, node, host, hex, cloth) => {
      const vis = new T.Group(); node.add(vis);
      const hp = (HP[name] || HP[name.slice(0, 2)]) * (tough || 1) * bd.hp * (mage ? (name === 'torso' ? 26 : name === 'head' ? 60 : 12) : this.boss ? 26 : big ? (name === 'torso' ? 9 : name === 'head' ? 8 : 6) : heavy ? (name === 'torso' ? 2.4 : name === 'head' ? 2.6 : 1.3) : 1);
      const own = rimmed(mat(hex, cloth ? 0.92 : 0.62, cloth).clone());
      const seg = { name, node, vis, hp, max: hp, on: true, owner: this, mat: own, base: own.color.clone(), broken: false, wounds: 0, cut: false, host: host || null, joint: null, ice: 0, shards: [] };
      this.segs[name] = seg; return seg;
    };
    const put = (seg, mesh) => { mesh.userData.ref = seg; seg.vis.add(mesh); parts.add(mesh); return mesh; };

    const deco = (seg, mesh) => { mesh.castShadow = false; seg.vis.add(mesh); return mesh; };   // too small to matter to bullets

    const t = mk('torso', this.torso, null, top, !big && !O.mask), bone = mat(boneCol, 0.7), W = big ? 1.36 : style ? O.w : 1;
    put(t, shape(GEO.chest, t.mat, W, 1, big ? 1.02 : 0.64));
    put(t, shape(GEO.pelvis, pantsM, big ? 1.2 : 1, 1, big ? 1.0 : 0.7));
    if (!big) { if (reaper) { put(t, shape(SKIRT, t.mat, 1, 1, 0.85)); deco(t, shape(HOOD, mat(0x2a4a8c, 0.9), 0.15, 0.07, 0.13, 0, 0.53, 0.01)); } if (O.belly && (style || bd.gut)) put(t, shape(geoSph, t.mat, 0.158 * W, 0.21, 0.125 * O.belly, 0, 0.18, 0.022)); }   // a robe, or a belly
    if (big) {   // a hump of muscle, a gut, bone spikes, and the glowing core on its back
      put(t, shape(geoSph, t.mat, 0.23, 0.14, 0.16, 0, 0.46, -0.05)); put(t, shape(geoSph, t.mat, 0.185, 0.17, 0.17, 0, 0.13, 0.07));
      for (const sx of [-1, 1]) { put(t, shape(geoSph, t.mat, 0.12, 0.085, 0.07, sx * 0.11, 0.37, 0.15)); for (const [q, h] of [[0.16, 0.2], [0.27, 0.15]]) { const m = deco(t, shape(SPIKE, bone, 0.03, h, 0.03, sx * q, 0.57 - q * 0.2, -0.08)); m.rotation.set(-0.5, 0, -sx * 0.5); } }
      this.core = put(t, sph(0.115, mat(0xff4a18, 0.4), 0, 0.33, -0.2)); this.core.userData.core = true;
      for (let i = 0; i < 6; i++) { const a = i * 1.047, m = deco(t, shape(SPIKE, bone, 0.018, 0.1, 0.018, Math.cos(a) * 0.12, 0.33 + Math.sin(a) * 0.12, -0.21)); m.rotation.set(-1.1, 0, a - 1.57); }
    }
    deco(t, shape(geoCyl, mat(0x1b1613, 0.5), 0.16, 0.034, 0.114, 0, 0.052, 0));
    deco(t, box(0.035, 0.028, 0.012, steelMat, 0, 0.052, 0.113));
    if (heavy || ally) {
      const vest = mat(heavy ? 0x1d2024 : 0x3c3a2e, 0.85, true);
      put(t, shape(GEO.chest, vest, 1.06 * W, 0.86, 0.76, 0, 0.055, 0));
      for (const px of [-0.085, 0, 0.085]) put(t, box(0.07, 0.09, 0.035, vest, px, 0.19, 0.125));
    } else if (style) this.dress(style, O, t, put, deco, W);
    // Make the trunk thicker or thinner, and lay what is worn on it over the belly.
    const gx = Math.min(bd.x, 1.7 / W), gz = bd.z, hw = 1 + (gx - 1) * 0.7;
    if (!big && !ally) for (const m of t.vis.children) {
      const q = m.position, wide = m.scale.x > 0.1; if (wide) { m.scale.x *= gx; m.scale.z *= gz; }
      if (!wide && q.z > 0.08 && q.y < 0.46 && O.belly) {
        const a = q.x / (0.158 * W), b = (q.y - 0.18) / 0.21, c = 1 - a * a - b * b, e = 1 - Math.min(0.9, a * a); if (c > 0) q.z += Math.max(0, (0.022 + 0.125 * O.belly * Math.sqrt(c)) - 0.64 * chestR(q.y) * Math.sqrt(e));
      }
      if (q.y < 0.5 || Math.abs(q.x) > 0.09) { q.x *= gx; q.z *= gz; }
    }
    t.vis.userData.wide = W * gx;

    this.headN = new T.Group(); this.headN.position.set(0, D.neckY - (big ? 0.05 : 0) + (bd.way === 'lanky' ? 0.045 : 0), big ? 0.09 : 0); this.headN.rotation.order = 'YXZ'; this.torso.add(this.headN);
    const h = mk('head', this.headN, t, style && !heavy && O.mask ? O.mask[0] : skin);
    h.joint = put(h, bd.way === 'lanky' ? cyl(0.038, 0.2, h.mat, 0, -0.025, -0.008) : cyl(0.048 * (bd.gut ? 1.35 : 1), 0.13, h.mat, 0, 0.01, -0.008));
    this.lids = [];
    if (big) {
      put(h, shape(geoSph, h.mat, 0.08, 0.105, 0.098, 0, 0.15, -0.005));
      put(h, shape(geoSph, h.mat, 0.062, 0.066, 0.072, 0, 0.088, 0.016));
      deco(h, shape(geoSph, h.mat, 0.013, 0.023, 0.018, 0, 0.12, 0.093));
      for (const sx of [-1, 1]) {
        deco(h, sph(0.0125, mat(0xf2eee6, 0.25), sx * 0.03, 0.145, 0.077));
        deco(h, sph(0.0066, mat(0x2a1a10, 0.2), sx * 0.029, 0.144, 0.0855));
        const lid = deco(h, sph(0.0155, h.mat, sx * 0.03, 0.145, 0.077)); lid.visible = false; this.lids.push(lid);
        const brow = deco(h, box(0.034, 0.007, 0.012, mat(hair, 0.9), sx * 0.031, 0.166, 0.085)); brow.rotation.z = sx * 0.22;
        deco(h, shape(geoSph, h.mat, 0.012, 0.025, 0.016, sx * 0.08, 0.14, -0.005));
      }
    } else this.faceOf(h, put, deco, skin, hair, { reaper, heavy, ally, hue, style, mask: heavy ? null : O.mask, build: bd });
    if (big) {   // heavy jaw, tusks, horns, burning eyes
      put(h, shape(geoSph, h.mat, 0.075, 0.05, 0.075, 0, 0.055, 0.045)); deco(h, box(0.1, 0.02, 0.02, h.mat, 0, 0.17, 0.085));
      for (const sx of [-1, 1]) { deco(h, shape(SPIKE, bone, 0.012, 0.07, 0.012, sx * 0.04, 0.1, 0.11)); const m = deco(h, shape(SPIKE, bone, 0.026, 0.16, 0.026, sx * 0.085, 0.23, 0)); m.rotation.z = -sx * 0.7; }
    }

    for (const [s, sx] of [['L', 1], ['R', -1]]) {
      const sh = new T.Group(); sh.position.set(sx * D.shX * W * gx, D.shY, 0); this.torso.add(sh);
      const ua = mk('ua' + s, sh, t, big ? top : armC, !big && !bareArm), A = big ? 1.75 : reaper ? 1.05 : 0.88 * (W > 1.1 ? 1.25 : 1), G = bd.arm, F = big ? 2.2 : (reaper ? 1.15 : W > 1.1 ? 1.12 : 0.86) * (0.4 + 0.6 * G), L = big ? 1.45 : 0.9 * bd.leg;
      ua.joint = put(ua, sph(big ? 0.115 : 0.06 * (0.3 + 0.7 * G), ua.mat, -sx * 0.008, -0.002, 0)); put(ua, shape(GEO.ua, ua.mat, A * G, 1, A * G));
      const el = new T.Group(); el.position.set(0, -D.ua, 0); sh.add(el);
      const fa = mk('fa' + s, el, ua, sleeves ? armC : skin, sleeves);
      const gl = heavy ? mat(0x1a1b1d, 0.8) : skinM;
      fa.joint = put(fa, sph(0.043 * (big ? 1.8 : 0.3 + 0.7 * G), fa.mat)); put(fa, shape(GEO.fa, fa.mat, F, 1, F));
      if (big) { put(fa, shape(geoSph, gl, 0.088, 0.085, 0.085, 0, -0.32, 0.01)); for (const y of [-0.08, -0.16, -0.24]) { const m = deco(fa, shape(SPIKE, bone, 0.02, 0.12, 0.02, sx * 0.09, y, -0.02)); m.rotation.z = -sx * 1.2; } }
      if (big) {
        put(fa, shape(geoSph, gl, 0.024, 0.046, 0.036, 0, -0.302, 0.002));
        deco(fa, shape(geoSph, gl, 0.02, 0.028, 0.03, -sx * 0.008, -0.342, 0.008)); deco(fa, shape(geoSph, gl, 0.011, 0.03, 0.012, -sx * 0.014, -0.305, 0.036));
      } else {   // big hands with knobbly fingers
        put(fa, shape(geoSph, gl, 0.03, 0.05, 0.046, 0, -0.305, 0.002)); const n0 = [fa, ua].map(q => q.vis.children.length); if (bareArm) this.armArt(style, fa, ua, deco, sx); else if (!sleeves) deco(fa, shape(geoCyl, ua.mat, 0.05, 0.035, 0.05, 0, -0.03, 0)); else deco(fa, shape(geoCyl, fa.mat, reaper ? 0.066 : 0.04, reaper ? 0.09 : 0.03, reaper ? 0.066 : 0.04, 0, -0.235, 0));
        [fa, ua].forEach((q, i) => { for (const m of q.vis.children.slice(n0[i])) { const e = 0.4 + 0.6 * G; m.scale.x *= e; m.scale.z *= e; m.position.x *= e; m.position.z *= e; } });
        for (let i = 0; i < 4; i++) { deco(fa, shape(geoSph, gl, 0.0105, 0.03, 0.0115, 0, -0.35, -0.03 + i * 0.021)); const f = deco(fa, shape(geoSph, gl, 0.0095, 0.024, 0.0105, -sx * 0.012, -0.385, -0.029 + i * 0.021)); f.rotation.z = -sx * 0.6; }
        const th = deco(fa, shape(geoSph, gl, 0.012, 0.034, 0.013, -sx * 0.018, -0.315, 0.046)); th.rotation.x = -0.6;
      }
      const hip = new T.Group(); hip.position.set(sx * D.hipX * hw, D.hipY, 0); this.torso.add(hip);
      const th = mk('th' + s, hip, t, pants, true);
      th.joint = put(th, sph(0.078 * (big ? 1.3 : bd.leg), th.mat)); put(th, shape(GEO.th, th.mat, L, 1, 1.06 * L));
      const kn = new T.Group(); kn.position.set(0, -D.th, 0); hip.add(kn);
      const sn = mk('sn' + s, kn, th, big ? skin : pants, !big);
      sn.joint = put(sn, sph(0.056 * (big ? 1.3 : bd.leg), sn.mat)); put(sn, shape(GEO.sn, sn.mat, L, 1, 1.08 * L));
      if (big) { put(sn, shape(geoSph, shoe, 0.047, 0.05, 0.12, 0, -0.41, 0.052)); put(sn, box(0.088, 0.024, 0.25, mat(0x0f0f10, 0.9), 0, -0.443, 0.055)); }
      else {   // clown-sized feet: bare with toes, or worn boots; trousers rolled up above them
        const m = bare ? skinM : shoe; put(sn, shape(geoSph, m, 0.056, 0.05, 0.145, 0, -0.41, 0.066)); deco(sn, shape(geoCyl, sn.mat, 0.062 * bd.leg, 0.05, 0.066 * bd.leg, 0, bare ? -0.27 : -0.33, 0));
        if (bare) { put(sn, shape(geoCyl, skinM, 0.037, 0.13, 0.039, 0, -0.35, 0)); for (let i = 0; i < 5; i++) deco(sn, sph(i ? 0.0145 : 0.021, skinM, sx * (-0.036 + i * 0.019), -0.437, 0.2 - i * 0.009)); }
        else { put(sn, box(0.115, 0.026, 0.3, mat(0x15110e, 0.9), 0, -0.443, 0.068)); deco(sn, shape(geoSph, m, style === 'clown' ? 0.085 : 0.06, style === 'clown' ? 0.06 : 0.042, style === 'clown' ? 0.1 : 0.06, 0, -0.405, style === 'clown' ? 0.2 : 0.15)); if (style === 'punk' || style === 'biker') { deco(sn, shape(geoCyl, m, 0.058 * Math.max(0.8, bd.leg), 0.2, 0.062 * Math.max(0.8, bd.leg), 0, -0.3, 0)); for (let i = 0; i < 5; i++) deco(sn, box(0.05, 0.006, 0.008, mat(0xd8c890, 0.6), 0, -0.37 + i * 0.035, 0.064 + (i ? 0 : 0.03))); } }
      }
      this.N['sh' + s] = sh; this.N['el' + s] = el; this.N['hip' + s] = hip; this.N['kn' + s] = kn;
    }
    // What they carry, held in the right hand.
    const hand = this.segs.faR;
    this.bat = heavy || mage || Math.random() < 0.4;
    if (this.frost) deco(hand, sph(0.045, frostMat, 0, -0.44, 0.045));
    if (big || ally) { /* bare fists, or a friend's own gun */ }
    else if (this.kind === 'gunner') { deco(hand, box(0.026, 0.17, 0.034, mat(0x17191c, 0.4), 0, -0.4, 0.045)); deco(hand, box(0.024, 0.036, 0.085, mat(0x101113, 0.8), 0, -0.325, 0.01)); }
    else if (mage) { const a = deco(hand, cyl(0.014, 0.62, mat(0x121015, 0.3), 0, -0.33, 0.2)), b = deco(hand, cyl(0.0155, 0.09, mat(0xe8e4d8, 0.4), 0, -0.33, 0.52)); a.rotation.x = b.rotation.x = Math.PI / 2; deco(hand, sph(0.03, mat(0xb060ff, 0.2), 0, -0.33, 0.58)); }   // a wand
    else if (this.bat) { const b = deco(hand, cyl(0.026, 0.44, mat(0x8a6238, 0.7), 0, -0.33, 0.38)); b.rotation.x = Math.PI / 2; const c = deco(hand, cyl(0.015, 0.26, mat(0x2a211b, 0.9), 0, -0.33, 0.06)); c.rotation.x = Math.PI / 2; }
    else { deco(hand, box(0.02, 0.026, 0.11, mat(0x15130f, 0.8), 0, -0.325, 0.0)); deco(hand, box(0.005, 0.03, 0.17, steelMat, 0, -0.325, 0.135)); }
    this.makeHat(h); for (const k in this.segs) batch(this.segs[k]);
    Math.random = was;
    if (big) { this.glow = new T.Mesh(geoSph, glowRed); this.glow.position.copy(this.core.position); t.vis.add(this.glow); for (const sx of [-1, 1]) { const m = new T.Mesh(geoSph, glowRed); m.scale.setScalar(0.0145); m.position.set(sx * 0.03, 0.145, 0.079); h.vis.add(m); } }
    this.move = ''; this.rockT = rnd(2, 4);
    this.atk = 0; this.atkHit = false; this.cool = rnd(0.1, 0.6); this.aimT = 0; this.nextFire = rnd(1.1, 2); this.hold = rnd(8, 16); this.los = false; this.losT = 0;
    this.bleed = 0; this.enter = null; this.vy = 0; this.ground = true; this.drawY = 0; this.fly = null; this.pitch = rnd(0.8, 1.25); this.pace = big ? 1 : (heavy ? 0.9 : rnd(1, 1.15)) * bd.pace; this.cad = CADENCE[this.way] || 1; this.nodP = this.nodY = this.sv = 0;

    this.pos = new V3(x, 0, z); this.yaw = yaw; this.vel = new V3(); this.kb = new V3();
    this.phase = rnd(0, 6.28); this.hopT = 0; this.torsoY = 0.895; this.idleT = rnd(0, 10);
    this.pose = Object.assign({}, POSE0); this.tgt = Object.assign({}, POSE0);
    this.fl = { p: 0, r: 0, vp: 0, vr: 0 };
    this.stagger = 0; this.blocked = 0; this.side = Math.random() < 0.5 ? 1 : -1; this.gaitName = 'walk';
    this.react = { t: 0, dur: 1.4, side: 1, kind: 'arm', yaw0: 0, turn: 0.75 };
    this.rage = false; this.leak = 0; this.trail = 0;
    scene.add(this.root);
    this.apply(0, false, 0, true);
  }

  // The hat hangs on its own hook, in the middle of its brim, so it can fly off in one piece.
  makeHat(h) {
    const list = h.vis.children.filter(m => m.userData.hat); if (!list.length) return;
    const hook = new T.Group(), hold = new T.Group(), b = new T.Box3(), v = new V3(); for (const m of list) { m.updateMatrix(); const P = m.geometry.attributes.position; for (let i = 0; i < P.count; i++) b.expandByPoint(v.fromBufferAttribute(P, i).applyMatrix4(m.matrix)); hold.add(m); }
    hook.position.set((b.min.x + b.max.x) / 2, b.min.y, (b.min.z + b.max.z) / 2); hold.position.copy(hook.position).negate(); hook.add(hold); h.vis.add(hook); batch({ vis: hold, mat: null });
    h.hat = { hook, hold, r: Math.max(0.09, (b.max.x - b.min.x + b.max.z - b.min.z) / 4), iron: this.kind === 'heavy' };
  }

  // World position of a named joint, read from the posed figure.
  jp(n) {
    const v = new V3(), s = n[n.length - 1];
    if (n === 'hd') return this.torso.localToWorld(v.set(0, D.hdY, 0));
    if (n === 'h0') return this.headN.localToWorld(v.set(0, 0.06, 0));
    if (n === 'h1') return this.headN.localToWorld(v.set(0, 0.18, 0));
    if (n[0] === 'h' && n[1] === 'a') return this.N['el' + s].localToWorld(v.set(0, -D.fa, 0));
    if (n[0] === 'f') return this.N['kn' + s].localToWorld(v.set(0, -D.sn, 0));
    return v.setFromMatrixPosition(this.N[n].matrixWorld);
  }

  legSt(s) { const th = this.segs['th' + s], sn = this.segs['sn' + s]; if (!th.on || !sn.on || th.hp <= 0 || sn.hp <= 0) return 2; return (th.hp < th.max || sn.hp < sn.max) ? 1 : 0; }
  armOk(s) { const u = this.segs['ua' + s], f = this.segs['fa' + s]; return u.on && f.on && u.hp > 0 && f.hp > 0; }
  gait() {
    const L = this.legSt('L'), R = this.legSt('R');
    if (L === 2 && R === 2) return 'crawl';
    if (L === 2 || R === 2) return ((L === 2 ? R : L) === 1) ? 'crawl' : 'hop';
    if (L === 1 && R === 1) return 'shuffle';
    if (L === 1 || R === 1) return 'limp';
    return 'walk';
  }

  update(dt) {
    const dt0 = dt;
    if (this.tiny > 0 && !this.bl && this.small(dt)) return;
    if (this.frozen > 0) {   // a statue until it thaws or breaks
      this.frozen -= dt; this.rise(dt); this.root.position.y = this.drawY;
      if (Math.random() < dt * 5) smoke(this.jp(pick(['hd', 'shL', 'shR', 'knL'])), 0.35, 0.9, 0xcfefff);
      if (this.frozen <= 0) this.thaw();
      return;
    }
    if (this.bl) { this.blinking(dt); return; }
    if (this.cold > 0) {   // cold slows everything they do
      dt *= 1 - 0.7 * this.cold; this.cold = Math.max(0, this.cold - dt0 * 0.14);
      for (const k in this.segs) { const s = this.segs[k]; if (!s.on || !s.ice) continue; s.ice = Math.min(s.ice, this.cold > 0 ? 1 : 0); stain(s); if (!s.ice) dropShards(s); }
    }
    if (this.burn > 0) {
      this.burn -= dt0; const t = this.segs.torso; t.hp -= 17 * dt0;
      if (Math.random() < dt0 * 26) flame(this.jp(pick(['hd', 'shL', 'shR', 'hipL', 'hipR', 'elL', 'elR', 'knL', 'knR'])), 0.5, 0.45);
      if (Math.random() < dt0 * 5) smoke(this.jp('hd'), 0.5, 1.1, 0x3a3634);
      if (Math.random() < dt0 * 1.2) for (const o of bots) if (o !== this && !o.burn && o.pos.distanceTo(this.pos) < 1.3) { o.ignite(2); break; }
      if (t.hp <= 0) { this.die(this.jp('hd'), UP, 1, false, 'char'); return; }
    }
    if (this.slam > 0) this.slam -= dt0;
    if (this.bleed > 0) {
      const t = this.segs.torso; t.hp -= this.bleed * dt;
      if (t.hp <= 0) { this.die(this.jp('hd'), _d.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)).clone(), 0.6); return; }
    }
    const g = this.gaitName = this.gait(), P = this.tgt, ent = this.enter;
    Object.assign(P, POSE0);
    this.stagger = Math.max(0, (this.tank ? Math.min(this.stagger, 0.3) : this.stagger) - dt); this.idleT += dt;
    const player = markFor(this), up = player.pos.y - this.pos.y, level = Math.abs(up) < 1.2;
    const dx = player.pos.x - this.pos.x, dz = player.pos.z - this.pos.z, dist = Math.hypot(dx, dz) || 1e-6;
    const chasing = S.chase && started && !player.dead;
    // A crippling wound: stop, clutch it, then come on again in a rage.
    const R = this.react, reacting = R.t > 0, rg = this.rage;
    let look = 0;
    if (reacting) {
      R.t -= dt;
      const e = R.dur - R.t;
      look = sstep(0.15, 0.42, e) * (1 - sstep(R.dur - 0.3, R.dur - 0.08, e));
      if (R.t <= 0) { this.rage = true; sfx.yell(this.pitch); }
    }
    const armed = this.kind === 'gunner' && g !== 'crawl' && this.armOk('R');
    this.losT -= dt;
    if (this.losT <= 0) { this.losT = 0.25; this.los = clearLine(this.pos.x, this.pos.y + 1.35, this.pos.z, player.pos.x, player.pos.y + 1.3, player.pos.z); }
    const want = !reacting && (!!ent || (chasing && (dist > (armed && this.los ? this.hold : 1.25) || (!level && !(armed && this.los)))));
    let ax = ent ? ent.x : dx / dist, az = ent ? ent.z : dz / dist, led = false;
    if (want && !ent && started && (dist > 2.5 || !level)) { const w = this.route(g); if (w) { ax = w.x; az = w.z; led = true; } }
    if (!ent) for (const o of bots) {
      if (o === this) continue;
      const ox = this.pos.x - o.pos.x, oz = this.pos.z - o.pos.z, d = Math.hypot(ox, oz);
      if (d < 1 && d > 1e-4) { const w = (1 - d) * 1.6; ax += ox / d * w; az += oz / d * w; }
    }
    // With a route, sliding along the wall is enough. Only someone who gets nowhere for a while sidesteps, now left, now right.
    if (led && this.stagger <= 0) { this.tryT = (this.tryT || 0) + dt; if (this.tryT > 1.5) { this.tryT = 0; const q = this.was; if (q && Math.hypot(q.x - this.pos.x, q.z - this.pos.z) + Math.abs(q.y - this.pos.y) < 0.35) { this.side = -this.side; this.lost = 0.5; } this.was = { x: this.pos.x, y: this.pos.y, z: this.pos.z }; } }
    if (this.lost > 0) this.lost -= dt;
    if (this.blocked > 0 && !ent && (!led || this.lost > 0)) { this.blocked -= dt; const bx = ax; ax += -az * this.side * 1.1; az += bx * this.side * 1.1; }
    const dy = reacting ? angDiff(this.yaw, R.yaw0 + R.side * R.turn * look) : (chasing || ent) ? angDiff(this.yaw, Math.atan2(ax, az)) : 0;
    const turn = (g === 'crawl' ? 1.5 : g === 'hop' ? 2.4 : 6) * (rg ? 1.5 : 1) * dt;
    this.yaw += clamp(dy, -turn, turn);
    const facing = reacting ? 0 : clamp(Math.cos(dy), 0, 1);
    const near = chasing ? clamp((3.4 - dist) / 1.6, 0, 1) : 0;
    const mv = want && this.stagger <= 0;
    const s = Math.sin(this.phase), c = Math.cos(this.phase);
    let v = 0, hop = 0, crawl = false; const k0 = this.spd, amp = clamp(0.45 + 0.6 * k0, 0, 1), ph0 = this.phase, fast = rg || (S.mode === 'waves' && started);

    if (g === 'walk') {
      if (want && fast) {
        v = (rg ? 5.2 : 4.6) * k0; if (mv) this.phase += dt * 10.5 * k0 / amp / this.k * this.pace * this.cad;
        P.hipL = 0.78 * amp * s + 0.12; P.hipR = -0.78 * amp * s + 0.12;
        P.knL = 0.25 + 1.2 * amp * Math.max(0, c); P.knR = 0.25 + 1.2 * amp * Math.max(0, -c);
        P.shL = -0.9 * amp * s; P.shR = 0.9 * amp * s; P.elL = P.elR = 1.35 * amp; P.tP = 0.3 * amp; P.tY = 0.14 * s; hop = 0.05 * amp * s * s;
      } else if (want) {
        v = 1.35; if (mv) this.phase += dt * 5.08 / this.k * this.pace * this.cad;
        P.hipL = 0.5 * s; P.hipR = -0.5 * s;
        P.knL = 0.12 + 0.85 * Math.max(0, c); P.knR = 0.12 + 0.85 * Math.max(0, -c);
        P.shL = -0.38 * s; P.shR = 0.38 * s; P.elL = P.elR = 0.38; P.tP = 0.07; P.tY = 0.08 * s;
      } else { P.shL = P.shR = 0.08 + 0.02 * Math.sin(this.idleT * 1.3); P.tP = 0.03 + 0.015 * Math.sin(this.idleT * 1.3); const q = Math.sin(this.idleT * 0.7); P.tR = 0.035 * q; P.tY = 0.05 * Math.sin(this.idleT * 0.43); P.knL += 0.12 * Math.max(0, q); P.hipL += 0.06 * Math.max(0, q); P.knR += 0.12 * Math.max(0, -q); P.hipR += 0.06 * Math.max(0, -q); }   // weight from one leg to the other
      if (want) { hop = this.strut(P, s, c, fast ? amp : 0.55, hop); P.tR -= clamp(dy, -0.8, 0.8) * 0.28 * (fast ? 1 : 0.4); }   // and lean into the turns
      this.sv = v = Math.min(v, (mv ? this.sv : 0) + 11 * dt);   // nobody is at full speed at once
    } else if (g === 'limp') {
      const h = this.legSt('L') === 1 ? 'L' : 'R', o = h === 'L' ? 'R' : 'L', hs = h === 'L' ? 1 : -1;
      if (want) {
        const f = (1 + 0.45 * c) * (rg ? 1.5 : 1); v = 0.82 * f; if (mv) this.phase += dt * 4.1 * f;
        const st = Math.max(0, c);
        P['hip' + o] = 0.48 * s; P['kn' + o] = 0.12 + 0.8 * st;
        P['hip' + h] = -0.26 * s - 0.04; P['kn' + h] = 0.06 + 0.36 * st * st;
        P.tR = -hs * 0.17 * st; P.tP = 0.13 + 0.1 * st; P.tY = 0.05 * s;
        P['sh' + h] = 0.3; P['el' + h] = 0.8; P['sa' + h] = 0.02;
        P['sh' + o] = -0.45 * s; P['sa' + o] = 0.22; P['el' + o] = 0.3;
      } else { P.tR = hs * 0.06; P['kn' + h] = 0.3; P['hip' + h] = 0.15; P.tP = 0.08; }
    } else if (g === 'shuffle') {
      if (want) {
        v = rg ? 0.72 : 0.5; if (mv) this.phase += dt * (rg ? 5.6 : 3.9);
        P.hipL = 0.25 * s; P.hipR = -0.25 * s;
        const a = Math.max(0, -c), b = Math.max(0, c);
        P.knL = 0.08 + 0.3 * a * a; P.knR = 0.08 + 0.3 * b * b;
        P.tP = 0.28; P.tR = 0.13 * c; P.shL = -0.15 * s; P.shR = 0.15 * s; P.elL = P.elR = 0.2;
      } else { P.tP = 0.2; P.knL = P.knR = 0.18; P.hipL = P.hipR = 0.09; }
    } else if (g === 'hop') {
      const st = this.legSt('L') === 2 ? 'R' : 'L', o = st === 'L' ? 'R' : 'L', ss = st === 'L' ? 1 : -1, Tc = rg ? 0.56 : 0.78;
      if (mv || this.hopT >= 0.4) { this.hopT += dt / Tc; if (this.hopT >= 1) this.hopT -= Math.floor(this.hopT); }
      else this.hopT = Math.max(0, this.hopT - dt * 0.5);
      let cr;
      if (this.hopT < 0.4) { cr = 0.16 + 0.34 * Math.sin(Math.PI * this.hopT / 0.4); }
      else { const u = (this.hopT - 0.4) / 0.6; cr = 0.16 + 0.1 * Math.sin(Math.PI * u); hop = 0.14 * Math.sin(Math.PI * u); v = (rg ? 0.5 : 0.42) / (0.6 * Tc); }
      const w = Math.sin(this.hopT * 6.283);
      P['hip' + st] = cr + 0.06; P['kn' + st] = 2 * cr;
      P['hip' + o] = 0.5 + 0.25 * w; P['kn' + o] = this.segs['sn' + o].on ? 1.3 : 0.1;
      P.tP = 0.2 + 0.1 * w; P.tR = -ss * 0.11;
      P.saL = P.saR = 0.5 + hop * 2.2; P.shL = P.shR = 0.2; P.elL = P.elR = 0.5;
    } else {
      crawl = true;
      const aL = this.armOk('L'), aR = this.armOk('R'), n = (aL ? 1 : 0) + (aR ? 1 : 0);
      if (want) {
        const k = rg ? 1.6 : 1;
        if (mv) this.phase += dt * (n ? 4.2 : 8) * k;
        v = k * (n === 2 ? 0.5 * (0.5 + 0.5 * Math.abs(c)) : n === 1 ? 0.5 * Math.max(0, aL ? -c : c) : 0.07);
      }
      P.tP = 1.3; P.hP = -1.0; P.tR = (n ? 0.14 : 0.2) * s; P.tY = 0.06 * s;
      const rL = 0.5 + 0.5 * s, rR = 0.5 - 0.5 * s;
      P.saL = 1.75 + 1.1 * rL; P.shL = 0.12; P.elL = 0.2 + 0.55 * (1 - rL);
      P.saR = 1.75 + 1.1 * rR; P.shR = 0.12; P.elR = 0.2 + 0.55 * (1 - rR);
      P.hipL = 0.04 * s; P.hipR = -0.04 * s; P.knL = P.knR = 0.32;
    }

    if (this.build.gut && !crawl) { P.saL += 0.2; P.saR += 0.2; P.abL += 0.06; P.abR += 0.06; }   // arms rest on the belly
    if (this.big && !crawl) { P.saL += 0.32; P.saR += 0.32; P.tP += 0.16; P.elL = Math.max(P.elL, 0.7); P.elR = Math.max(P.elR, 0.7); P.tR += 0.07 * s; }
    if (g !== 'walk' && g !== 'hop') { v *= 1.5; this.phase += (this.phase - ph0) * 0.5; }   // the arena is big: the wounded hurry
    if (!crawl && near > 0 && !armed && !this.big) {   // guard up when close
      for (const q of ['L', 'R']) { P['sh' + q] = lerp(P['sh' + q], q === 'L' ? 0.75 : 0.55, near); P['el' + q] = lerp(P['el' + q], q === 'L' ? 1.7 : 1.4, near); P['sa' + q] = lerp(P['sa' + q], 0.12, near); }
    }
    // Attacks: a gunner lines up and fires, everyone else swings once in reach.
    const fit = chasing && !ent && !reacting && this.stagger <= 0;
    if (this.mage && chasing && !ent && !crawl && this.trick(dt, P, player, dist, up, fit)) { if (this.bl) return; v *= 0.3; }
    else if (this.big) this.brute(dt, P, player, dist, up, chasing && !ent, Math.abs(dy) < 0.5, crawl);
    else if (armed && chasing && !ent && this.los && dist < 30 && !reacting) {
      P.shR = 1.57 + P.tP + Math.atan2(up - 0.05, dist); P.elR = 0.04; P.saR = 0; P.tY = 0; P.shL = 0.25; P.elL = 0.5;
      if (fit && Math.abs(dy) < 0.3) { this.aimT += dt; if (this.aimT > this.nextFire) { this.aimT = 0; this.nextFire = rnd(0.9, 1.9); this.shoot(dist, player); } }
    } else {
      this.aimT = Math.max(0, this.aimT - dt);
      const reach = crawl ? 1.6 : this.bat ? 1.85 : 1.65;
      if (this.atk <= 0) { this.cool -= dt; if (fit && this.cool <= 0 && dist < reach && Math.abs(dy) < 0.6 && level) { this.atk = 1e-4; this.atkHit = false; } }
      else {
        this.atk += dt; const u = this.atk, q = this.armOk('R') ? 'R' : this.armOk('L') ? 'L' : '';
        if (q && !crawl) {
          if (u < 0.42) { P['sh' + q] = 2.5; P['el' + q] = 1.0; P['sa' + q] = 0.25; P.tP -= 0.1; P.tY += (q === 'R' ? -1 : 1) * 0.35; }
          else { P['sh' + q] = 0.75; P['el' + q] = 0.1; P['sa' + q] = -0.15; P.tP += 0.28; P.tY -= (q === 'R' ? -1 : 1) * 0.3; }
        } else P.tP += u < 0.42 ? -0.12 : 0.35;
        if (!this.atkHit && u > 0.5) {
          this.atkHit = true;
          if (dist < reach + 0.25 && !reacting && level) hurtMark(player, (crawl || !q ? 6 : this.mage ? 26 : this.kind === 'heavy' ? 24 : this.bat ? 15 : 12) * (1 - 0.75 * this.tiny) * (0.4 + 0.6 * k0), this.pos); else sfx.swing();
        }
        if (u > 0.85) { this.atk = 0; this.cool = rnd(0.35, 0.9); }
      }
    }
    // Shot-up arms hang loose.
    if (!crawl) for (const q of ['L', 'R']) if (!this.armOk(q)) { P['sh' + q] = 0.1 * Math.sin(this.phase + 0.6) - P.tP * 0.3; P['el' + q] = 0.12; P['sa' + q] = 0.04; }
    v *= this.pace * (1 - 0.4 * this.tiny);
    if (this.stagger > 0) v *= 0.1;
    if (this.big && this.atk > 0) v = 0;
    const light = this.big ? 0.22 : this.mage ? 0.35 : 1;   // how much a push moves them
    v *= facing;
    if (this.fly) this.vel.set(this.fly.x, this.vy, this.fly.z);
    else this.vel.set(Math.sin(this.yaw) * v + this.kb.x * light, this.ground ? 0 : this.vy, Math.cos(this.yaw) * v + this.kb.z * light);
    this.pos.x += this.vel.x * dt; this.pos.z += this.vel.z * dt;
    const thrown = Math.hypot(this.kb.x, this.kb.z); this.kb.multiplyScalar(Math.exp(-6 * dt));
    if (ent) { if ((this.pos.x - ent.ox) * ent.x + (this.pos.z - ent.oz) * ent.z > ent.d) this.enter = null; }
    else if (collideCircle(this.pos, 0.32, this.pos.y)) {
      this.blocked = 0.5;
      if (thrown > 5 && this.slam <= 0 && !this.tank) {   // thrown into a wall
        const at = this.jp('shL'), T0 = this.segs.torso, d = this.kb.clone().setY(0).normalize(); this.slam = 1; this.kb.set(0, 0, 0); this.stagger = 1; T0.hp -= 45; stain(T0);
        for (let i = 0; i < 4; i++) smoke(at, 0.6, 0.8, 0xb8a888); spray(at, d.clone().negate(), 24, 3, 0.6); backSplat(at, d, 5); sfx.thunk(); sfx.thud(0.06); pop('WALL SLAM', 0.8);
        if (T0.hp <= 0) { this.die(at, d.negate(), 3); return; }
      }
    }
    this.rise(dt);
    if (this.leak > 0) {
      this.leak -= dt; this.trail += Math.hypot(this.vel.x, this.vel.z) * dt;
      if (this.trail > (crawl ? 0.28 : 0.5)) { this.trail = 0; if (this.ground) splat(this.pos.x + rnd(-0.12, 0.12), this.pos.y, this.pos.z + rnd(-0.12, 0.12), 'y', crawl ? rnd(0.35, 0.55) : rnd(0.16, 0.32)); }
    }

    if (!crawl) {
      P.hY = clamp(angDiff(this.yaw, Math.atan2(dx, dz)), -1.1, 1.1);
      P.hP = clamp(Math.atan2(this.torsoY + 0.7 - (up + 1.6), dist), -0.5, 0.5);
      if (g === 'walk' && want) { P.hP += this.nodP; P.hY += this.nodY; }
    }
    if (look > 0) {
      const sd = R.side, q = sd === 1 ? 'L' : 'R', o = sd === 1 ? 'R' : 'L';
      if (crawl) { P.tY += sd * 0.5 * look; P.hP = lerp(P.hP, -0.3, look); }
      else if (R.kind === 'arm') {
        const whole = !this.segs['ua' + q].on;
        P.hY = lerp(P.hY, sd * (whole ? 1.05 : 0.7), look); P.hP = lerp(P.hP, whole ? 0.5 : 0.42, look);
        P.tY += sd * 0.35 * look; P.tP += 0.1 * look; P.tR -= sd * 0.08 * look;
        if (!whole) { P['sh' + q] = lerp(P['sh' + q], 1.0, look); P['sa' + q] = lerp(P['sa' + q], 0.2, look); }
        if (this.armOk(o)) { P['sh' + o] = lerp(P['sh' + o], 0.8, look); P['el' + o] = lerp(P['el' + o], 1.25, look); P['sa' + o] = lerp(P['sa' + o], 0, look); }
      } else {
        P.hY = lerp(P.hY, sd * 0.55, look); P.hP = lerp(P.hP, 0.55, look);
        P.tP += 0.32 * look; P.tR -= sd * 0.1 * look; P.tY += sd * 0.2 * look;
        P.saL = lerp(P.saL, 0.65, look); P.saR = lerp(P.saR, 0.65, look);
      }
    }
    const k = damp(14, dt), p = this.pose;
    for (const key in P) p[key] += (P[key] - p[key]) * k;
    const f = this.fl;
    f.vp += (-70 * f.p - 9 * f.vp) * dt; f.vr += (-70 * f.r - 9 * f.vr) * dt;
    f.p = clamp(f.p + f.vp * dt, -0.6, 0.6); f.r = clamp(f.r + f.vr * dt, -0.6, 0.6);
    this.hopNow = hop; this.apply(hop, crawl, dt, false);
  }

  // Everyone has a walk of their own, laid over the plain one. s and c: where in the step they are, a: how hard they run. Returns the height of the bounce.
  strut(P, s, c, a, hop) {
    const legs = k => { P.hipL = (P.hipL - 0.1) * k + 0.1; P.hipR = (P.hipR - 0.1) * k + 0.1; }, knees = k => { P.knL *= k; P.knR *= k; }, arms = (sw, el, sa) => { P.shL = -sw * s; P.shR = sw * s; P.elL = P.elR = el; P.saL = P.saR = sa; };
    this.nodP = 0.05 * a * Math.cos(this.phase * 2); this.nodY = -P.tY * 0.6;   // the head stays on you while the shoulders turn
    P.tR += 0.05 * a * c;
    switch (this.way) {
      case 'waddle': legs(0.68); knees(0.7); arms(0.5 * a, 0.7, 0.42); P.tP *= 0.2; P.tR = 0.2 * a * c; P.tY = 0.2 * a * s; return hop * 0.5;
      case 'lanky': legs(1.16); knees(1.2); arms(0.75 * a, 0.35, 0.16); P.elL += 0.5 * Math.max(0, -s); P.elR += 0.5 * Math.max(0, s); P.tP += 0.16; this.nodP = 0.2 * a * s * s - 0.12; return hop * 1.8;
      case 'dash': knees(1.15); P.shL = -1.05 - 0.12 * s; P.shR = -1.05 + 0.12 * s; P.elL = P.elR = 0.15; P.saL = P.saR = 0.3; P.tP += 0.28; P.tY *= 0.4; this.nodP -= 0.2; return hop * 0.7;   // arms trailing behind
      case 'stomp': knees(1.3); arms(0.55 * a, 0.95, 0.42); P.tP *= 0.6; P.tR = 0.12 * a * c; P.tY = 0.26 * a * s; return hop * 1.5;
      case 'pogo': knees(1.25); arms(1.1 * a, 1.7, 0.3); P.tP += 0.1; P.tR = 0.1 * c; this.nodP = 0.22 * a * Math.cos(this.phase * 2); return 0.13 * a * s * s;
      case 'bang': this.nodP = 0.42 * Math.sin(this.phase * 2) + 0.1; P.tP += 0.1 + 0.08 * Math.sin(this.phase * 2); arms(0.6 * a, 1.5, 0.2); return hop;   // to a beat only they hear
      case 'swagger': arms(0.6 * a, 0.75, 0.36); P.tP *= 0.25; P.tY = 0.3 * a * s; P.tR = 0.1 * a * c; P.abL = P.abR = 0.13; return hop;
      case 'float': legs(1.05); P.shL = 0.5 + 0.35 * c; P.shR = 0.5 - 0.35 * c; P.elL = 0.7 + 0.3 * s; P.elR = 0.7 - 0.3 * s; P.saL = 0.75 + 0.25 * s; P.saR = 0.75 - 0.25 * s; P.tP *= 0.3; P.tR = 0.13 * Math.sin(this.phase * 0.5); this.nodY += 0.2 * Math.sin(this.phase * 0.5); return hop * 1.3;
      case 'skip': knees(1.25); arms(1.0 * a, 0.5, 0.7); P.tP *= 0.3; P.tR = 0.16 * c; this.nodY += 0.25 * s; return 0.2 * a * s * s;
      case 'sway': arms(0.5 * a, 0.9, 0.35); P.tP *= 0.5; P.tR = 0.22 * Math.sin(this.phase * 0.5); P.abL = P.abR = 0.12; return hop;
      case 'glide': legs(0.6); knees(0.5); P.shL = 1.15 + 0.1 * c; P.shR = 1.15 - 0.1 * c; P.elL = P.elR = 0.5; P.saL = P.saR = 0.12; P.tP += 0.08; P.tY *= 0.3; return 0;   // like a ghost
    }
    return hop;
  }

  // A brute stops, rears up and brings both fists down (jump to dodge the shock), or hurls a rock from far away.
  brute(dt, P, foe, dist, up, chasing, facing, crawl) {
    this.rockT -= dt; const arms = this.armOk('L') || this.armOk('R');
    if (this.atk <= 0) {
      this.cool -= dt; if (!chasing || !facing || this.cool > 0 || this.react.t > 0 || !arms) return;
      if (dist < 2.3 * this.k && Math.abs(up) < 1.8) this.move = 'slam';
      else if (!crawl && this.los && this.rockT <= 0 && dist > 7 && dist < 36) this.move = 'rock';
      else return;
      this.atk = 1e-4; this.atkHit = false; sfx.yell(0.42); return;
    }
    const u = this.atk += dt, slam = this.move === 'slam', hands = slam ? ['L', 'R'] : [this.armOk('R') ? 'R' : 'L'], T1 = slam ? 0.95 : 1.05;
    if (u < T1) { for (const q of hands) { P['sh' + q] = 2.75; P['el' + q] = 0.5; P['sa' + q] = 0.15; } P.tP = slam ? -0.22 : -0.3; if (!slam) P.tY += hands[0] === 'R' ? -0.45 : 0.45; }
    else { for (const q of hands) { P['sh' + q] = slam ? 0.75 : 1.2; P['el' + q] = 0.05; P['sa' + q] = 0; } P.tP = slam ? 0.75 : 0.5; }
    if (!this.atkHit && u > T1 + 0.07) {
      this.atkHit = true;
      if (slam) quake(new V3(this.pos.x + Math.sin(this.yaw) * this.k, this.pos.y, this.pos.z + Math.cos(this.yaw) * this.k), 2.9 * this.k, this.boss ? 38 : 24);
      else { throwRock(this, foe, hands[0], dist); this.rockT = rnd(4, 6.5); }
    }
    if (u > T1 + 0.6) { this.atk = 0; this.cool = rnd(0.7, 1.4); }
  }

  // What is worn over the shirt, front at +z.
  dress(style, O, t, put, deco, W) {
    const black = mat(0x141316, 0.6), brass = mat(0xc89a3c, 0.4), white = mat(0xd8d4c6, 0.8), front = 0.118, skull = (x, y, z, k, m) => { deco(t, shape(geoDot, m, 0.036 * k, 0.034 * k, 0.012, x, y, z)); deco(t, box(0.036 * k, 0.024 * k, 0.016, m, x, y - 0.034 * k, z)); for (const sx of [-1, 1]) deco(t, shape(geoDot, black, 0.01 * k, 0.012 * k, 0.008, x + sx * 0.014 * k, y - 0.002, z + Math.sign(z) * 0.011)); };
    const studs = (n, y, rx, rz, m, h) => { for (let i = 0; i < n; i++) { const a = i / n * 6.283, c = deco(t, shape(geoCone, m, 0.009, h, 0.009, Math.sin(a) * rx, y, Math.cos(a) * rz)); c.rotation.set(1.57, 0, 0); c.rotation.order = 'YXZ'; c.rotation.y = a; } };
    if (O.over) {
      put(t, shape(O.belly ? OPENFAT : OPEN, mat(O.over, 0.7), W * 1.04, 1, O.belly ? 0.35 + 0.6 * O.belly : 0.7));
      for (const sx of [-1, 1]) { const c = deco(t, box(0.05, 0.13, 0.012, mat(O.over, 0.7), sx * 0.085 * W, 0.43, 0.118)); c.rotation.set(-0.25, 0, sx * 0.35); }   // lapels
    }
    if (style === 'mage') {   // a cape with a violet lining, bow tie, cards in the pocket
      const cape = put(t, shape(SKIRT, mat(0x15121c, 0.9, true), 1.25, 2.3, 0.42, 0, 0.35, -0.12)); cape.rotation.x = 0.08; const lin = deco(t, shape(SKIRT, mat(0x7a2ac0, 0.8), 1.32, 2.26, 0.3, 0, 0.34, -0.1)); lin.rotation.x = 0.08;
      for (const sx of [-1, 1]) { const c = deco(t, shape(geoCone, mat(0x7a2ac0, 0.8), 0.07, 0.2, 0.02, sx * 0.1, 0.57, -0.05)); c.rotation.z = -sx * 0.35; const b = deco(t, shape(geoCone, mat(0xb02430, 0.6), 0.026, 0.05, 0.014, sx * 0.024, 0.5, 0.11)); b.rotation.z = sx * 1.57; const p = deco(t, box(0.035, 0.05, 0.004, white, 0.1 + sx * 0.012, 0.4, 0.133)); p.rotation.z = -sx * 0.25; }
      for (const y of [0.4, 0.32, 0.24]) deco(t, sph(0.009, brass, 0, y, 0.118));
    } else if (style === 'punk') {
      studs(12, 0.545, 0.075, 0.07, steelMat, 0.05); deco(t, shape(geoCyl, black, 0.07, 0.03, 0.066, 0, 0.545, 0));
      for (const sx of [-1, 1]) for (let i = 0; i < 5; i++) { const c = deco(t, shape(geoCone, steelMat, 0.012, 0.055, 0.012, sx * (0.12 + i * 0.02), 0.525 - i * 0.012, -0.03 + (i % 2) * 0.05)); c.rotation.z = -sx * 0.45; }
      for (let i = 0; i < 4; i++) { const p = deco(t, box(0.04, 0.032, 0.006, mat(pick([0xe8402a, 0xf2c51c, 0xd8d4c6, 0x4fdc3a]), 0.8), pick([-1, 1]) * rnd(0.09, 0.115), 0.2 + i * 0.055, 0.112)); p.rotation.z = rnd(-0.4, 0.4); }   // patches
      for (let i = 0; i < 7; i++) deco(t, shape(geoRing, steelMat, 0.011, 0.014, 0.011, 0.1 + 0.03 * Math.sin(i / 6 * 3.14), 0.03 - 0.07 * Math.sin(i / 6 * 3.14), 0.1 - i * 0.03));   // chain on the hip
    } else if (style === 'metal') {
      const m = mat(pick([0xd8d4c6, 0xc02a2a, 0x9adf5a]), 0.8); skull(0, 0.3, 0.114, 1.5, m); for (let i = 0; i < 7; i++) { const c = deco(t, box(0.007, rnd(0.03, 0.055), 0.006, m, -0.055 + i * 0.018, 0.385, 0.123)); c.rotation.z = rnd(-0.7, 0.7); }   // a band name nobody can read
      for (let i = 0; i < 26; i++) { const a = i / 26 * 6.283; deco(t, shape(geoCyl, brass, 0.0075, 0.05, 0.0075, Math.sin(a) * 0.165 * W, 0.03, Math.cos(a) * 0.12)); }   // cartridge belt
    } else if (style === 'biker') {
      deco(t, shape(geoDot, mat(0xb8662c, 0.8), 0.085, 0.085, 0.012, 0, 0.32, -0.138)); skull(0, 0.33, -0.148, 1.5, white);
      deco(t, box(0.06, 0.045, 0.014, brass, 0, 0.055, front)); for (let i = 0; i < 9; i++) deco(t, shape(geoRing, steelMat, 0.011, 0.014, 0.011, 0.13 + 0.02 * Math.sin(i / 8 * 3.14), 0.03 - 0.11 * Math.sin(i / 8 * 3.14), 0.1 - i * 0.025));
      if (chance(0.6)) for (const sx of [-1, 1]) deco(t, shape(geoDot, mat(pick([0xc02a2a, 0xd8a028]), 0.7), 0.022, 0.022, 0.006, sx * 0.105, 0.34, 0.124));
    } else if (style === 'hippie') {
      for (let i = -5; i <= 5; i++) deco(t, sph(0.014, mat(i % 2 ? 0x5a2f1c : pick([0xd86a2c, 0x3a8a8c]), 0.5), i * 0.02, 0.38 - (25 - i * i) * 0.0055, 0.128)); deco(t, shape(geoRing, brass, 0.026, 0.026, 0.02, 0, 0.215, 0.14)); deco(t, box(0.005, 0.05, 0.006, brass, 0, 0.215, 0.14));
      if (chance(0.5)) for (let i = 0; i < BANDS.length; i++) deco(t, shape(BANDS[i], mat([0xc02a2a, 0xe0b428, 0x3a8a4a, 0x2a6ac0, 0x8a3cc0, 0xe07028][i], 0.9), W, 1, 0.66));
    } else if (style === 'cowboy') {
      const red = mat(pick([0xc02a2a, 0x2a56a0]), 0.9); deco(t, shape(geoSph, red, 0.085, 0.035, 0.08, 0, 0.53, 0.005)); const k = deco(t, shape(geoCone, red, 0.065, 0.12, 0.018, 0, 0.455, 0.112)); k.rotation.x = Math.PI - 0.15;
      for (let i = 0; i < 5; i++) { const c = deco(t, box(0.007, 0.062, 0.007, brass, 0.085, 0.38, 0.13)); c.rotation.z = i * 1.2566; }   // sheriff's star
      for (const sx of [-1, 1]) deco(t, box(0.03, 0.14, 0.07, mat(0x4a2c14, 0.8), sx * 0.165, -0.04, 0.02)); deco(t, shape(geoCyl, mat(0x4a2c14, 0.8), 0.168, 0.04, 0.122, 0, 0.02, 0));
    } else if (style === 'wrestler') {
      const c = mat(O.mask[1], 0.6); for (const sx of [-1, 1]) deco(t, shape(geoSph, t.mat, 0.078, 0.058, 0.04, sx * 0.075, 0.385, 0.098)); deco(t, shape(geoCyl, c, 0.168 * W, 0.06, 0.122, 0, 0.05, 0));
      deco(t, shape(geoSph, brass, 0.075, 0.055, 0.02, 0, 0.055, front)); deco(t, shape(geoDot, mat(O.mask[0], 0.5), 0.035, 0.028, 0.02, 0, 0.055, front + 0.008)); if (chance(0.5)) { const k = put(t, shape(SKIRT, mat(O.mask[0], 0.9, true), 1.1, 1.7, 0.35, 0, 0.36, -0.1)); k.rotation.x = 0.06; }   // some wear a cape
    } else if (style === 'gangster') {
      const tie = mat(pick([0xb02424, 0xc89a3c, 0x2f6a8a]), 0.7); deco(t, box(0.03, 0.03, 0.02, tie, 0, 0.495, 0.098)); const k = deco(t, box(0.038, 0.24, 0.012, tie, 0, 0.36, front + 0.004)); k.rotation.x = -0.05; deco(t, box(0.034, 0.018, 0.008, white, 0.105, 0.4, 0.13)); for (const sx of [-1, 1]) { const c = deco(t, box(0.04, 0.05, 0.014, white, sx * 0.03, 0.51, 0.085)); c.rotation.z = -sx * 0.6; }
    } else if (style === 'lumberjack') {
      const dark = mat(0x1c1614, 0.9); for (const i of [0, 2, 4]) deco(t, shape(BANDS[i], dark, W, 1, 0.65)); for (const x of [-0.13, -0.045, 0.045, 0.13]) deco(t, box(0.012, 0.34, 0.006, dark, x, 0.27, 0.121 - Math.abs(x) * 0.22));
      for (const sx of [-1, 1]) deco(t, box(0.024, 0.42, 0.01, mat(0x5a3418, 0.8), sx * 0.088, 0.27, 0.112));
    } else if (style === 'clown') {
      for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283; deco(t, shape(geoDot, white, 0.034, 0.018, 0.034, Math.sin(a) * 0.1, 0.52 + (i % 2) * 0.012, Math.cos(a) * 0.09)); }
      for (const y of [0.4, 0.29, 0.18]) deco(t, sph(0.027, mat(O.hair, 0.95), 0, y, front + 0.008)); if (chance(0.6)) for (const i of [0, 2, 4]) deco(t, shape(BANDS[i], mat(O.pants, 0.9), W, 1, 0.65));
    } else if (style === 'sailor') {
      if (!O.belly) for (const b of BANDS) deco(t, shape(b, mat(0x24406e, 0.9), W, 1, 0.65)); const n = mat(0x24406e, 0.9); deco(t, shape(geoSph, n, 0.12, 0.03, 0.1, 0, 0.5, -0.02)); const k = deco(t, shape(geoCone, n, 0.045, 0.12, 0.014, 0, 0.43, 0.122)); k.rotation.x = Math.PI - 0.12;
    }
  }
  // Bare forearms: tattoos, wristbands, spikes.
  armArt(style, fa, ua, deco, sx) {
    const ink = mat(0x24404e, 0.8), black = mat(0x141316, 0.6);
    if (style === 'biker') { for (const y of [-0.07, -0.12, -0.185]) deco(fa, shape(geoRing, ink, 0.047, 0.05, 0.04, 0, y, 0)).rotation.x = Math.PI / 2; for (const y of [-0.12, -0.2]) deco(ua, shape(geoDot, ink, 0.03, 0.035, 0.05, sx * 0.045, y, 0)); }
    else for (const y of [-0.2, -0.235]) deco(fa, shape(geoCyl, black, 0.042, 0.03, 0.044, 0, y, 0));
    if (style === 'punk' || style === 'metal') for (let i = 0; i < 7; i++) { const a = i / 7 * 6.283, c = deco(fa, shape(geoCone, steelMat, 0.007, style === 'metal' ? 0.07 : 0.035, 0.007, Math.sin(a) * 0.052, -0.218, Math.cos(a) * 0.054)); c.rotation.order = 'YXZ'; c.rotation.set(1.57, a, 0); }
  }
  // A cartoon face, bigger than life. Every feature is drawn separately, so faces differ in shape, not only in hair.
  faceOf(h, put, deco, skin, hair, o) {
    const S = 1.6, st = o.style, hm = mat(hair, 0.95), tone = (k, m) => mat(new T.Color(skin).lerp(new T.Color(m || 0x000000), k).getHex(), 0.7), shade = tone(0.28), dark = mat(0x17110e, 0.8), white = mat(0xd4cdb8, 0.6), at = [];
    const face = o.mask ? mat(o.mask[0], 0.6) : h.mat, add = (fn, m) => { at.push(m); return fn(h, m); }, P = m => add(put, m), Q = m => add(deco, m), pair = f => { for (const sx of [-1, 1]) f(sx); };
    const sw = rnd(0.88, 1.16), sh = rnd(0.88, 1.2), jw = rnd(0.72, 1.4) * (o.build.gut ? 1.25 : o.build.flat ? 0.82 : 1), jl = (o.reaper ? rnd(1.2, 1.5) : rnd(0.72, 1.28)) * (o.build.way === 'lanky' ? 1.15 : o.build.gut ? 0.9 : 1), eye = rnd(0.72, 1.4), gap = rnd(0.026, 0.037), slim = o.build.flat, stout = !!o.build.gut, odd = chance(0.3) ? rnd(0.65, 0.8) : 1, my = 0.106 - 0.045 * jl, paint = st === 'metal' && chance(0.5), top = 0.165 + 0.088 * sh;
    P(shape(geoSph, h.mat, 0.074 * sw, 0.088 * sh, 0.088, 0, 0.165, -0.008));
    P(shape(geoSph, h.mat, 0.05 * jw, 0.085 * jl, 0.058, 0, 0.1 - 0.03 * jl, 0.022));
    const chin = rnd(0.6, 1.5); Q(shape(geoDot, h.mat, 0.026 * chin, 0.022 * chin, 0.024 * chin, 0, 0.1 - 0.104 * jl, 0.045)); if (chance(0.25)) Q(box(0.004, 0.018, 0.006, shade, 0, 0.1 - 0.104 * jl, 0.045 + 0.023 * chin));
    if (paint) { P(shape(geoSph, mat(0xd6d4ca, 0.8), 0.07 * sw, 0.08 * sh, 0.084, 0, 0.16, -0.002)); P(shape(geoSph, mat(0xd6d4ca, 0.8), 0.051 * jw, 0.08 * jl, 0.0595, 0, 0.1 - 0.03 * jl, 0.0225)); }
    if (stout && !o.heavy) P(shape(geoSph, h.mat, 0.068, 0.034, 0.06, 0, 0.05, 0.016));   // a double chin
    const cheek = rnd(0.7, 1.5) * (stout ? 1.3 : slim ? 0.75 : 1), lidK = rnd(-0.4, 1), slant = st === 'clown' ? -0.2 : rnd(0.15, 0.5), brows = Math.floor(rnd(0, 4)), ears = rnd(0.75, 1.6), patch = !o.reaper && !o.mask && chance(st === 'sailor' ? 0.4 : 0.07) ? pick([-1, 1]) : 0;
    pair(sx => {
      const e = eye * (sx > 0 ? odd : 1), x = sx * gap, sock = o.mask ? mat(o.mask[1], 0.6) : o.reaper || paint || st === 'punk' ? dark : st === 'clown' ? mat(pick([0x2a56c0, 0xc02a2a, 0x3a8a4a]), 0.8) : shade;
      if (!paint) Q(shape(geoDot, face, 0.025 * cheek, 0.019 * cheek, 0.025, sx * 0.043 * sw, 0.106, 0.047));
      Q(shape(geoDot, sock, 0.024 * e + 0.003, 0.021 * e + 0.004, 0.02, x, 0.143, 0.064));
      if (paint || st === 'clown') { const c = Q(shape(geoCone, sock, 0.012, 0.06, 0.01, x, 0.098, 0.0735)); c.rotation.x = Math.PI; }   // war paint running down
      if (patch === sx) { Q(shape(geoDot, dark, 0.026, 0.024, 0.016, x, 0.143, 0.078)); const b = Q(box(0.17, 0.007, 0.004, dark, 0, 0.17, 0.082)); b.rotation.z = -sx * 0.35; }
      else {
        Q(shape(geoSph, st === 'clown' ? mat(0xe8d060, 0.6) : white, 0.0165 * e, 0.0145 * e, 0.016, x, 0.143, 0.0742)); Q(sph(rnd(0.005, 0.0085) * Math.min(1.1, e), mat(0x120c0a, 0.2), x - sx * 0.004, 0.1425, 0.0862));
        if (lidK > 0) { const l = Q(shape(geoDot, paint ? dark : face, 0.0185 * e, 0.0085, 0.0185, x, 0.143 + 0.0145 * e - 0.007 * lidK, 0.0755)); l.rotation.z = sx * slant * 0.7; }
        if (chance(0.45) && !o.mask) Q(shape(geoDot, shade, 0.015 * e, 0.005, 0.01, x, 0.143 - 0.018 * e, 0.075));   // tired eyes
      }
      const by = 0.147 + 0.019 * eye, bm = o.reaper || o.mask ? face : hm;
      if (brows === 0 || o.reaper) Q(box(0.05, 0.013, 0.026, bm, x * 1.05, by, 0.08)).rotation.z = sx * slant;
      else if (brows === 1) for (let i = 0; i < 3; i++) Q(shape(geoDot, bm, 0.013, 0.011, 0.014, sx * (0.013 + i * 0.016), by + (i - 1) * slant * 0.016, 0.088 - i * 0.004)).rotation.z = sx * 0.6;
      else if (brows === 2) { Q(box(0.056, 0.017, 0.024, bm, sx * 0.026, by - 0.002, 0.083)).rotation.z = sx * slant * 0.5; }   // meet in the middle
      else Q(box(0.044, 0.006, 0.02, bm, x * 1.1, by + 0.006, 0.081)).rotation.z = sx * slant * 1.3;
      const ear = Q(shape(geoDot, face, 0.013, 0.03 * ears, 0.02 * ears, sx * (0.076 * sw + 0.004), 0.135, -0.006)); ear.rotation.z = -sx * 0.35 * ears;
      if ((st === 'punk' || st === 'metal' || st === 'biker') && chance(0.7)) Q(shape(geoRing, steelMat, 0.01, 0.01, 0.01, sx * (0.082 * sw + 0.004), 0.135 - 0.03 * ears, 0)).rotation.y = 0.6;
      if (!o.reaper && !o.mask && chance(0.6)) Q(box(0.004, 0.04, 0.006, shade, sx * (0.026 + 0.008 * jw), my + 0.012, 0.074)).rotation.z = sx * 0.35;
    });
    // Noses: sausage, bulb, beak, boxer's, turned up, or broken.
    const n = o.reaper ? 2 : st === 'clown' ? 6 : Math.floor(rnd(0, 6)), k = rnd(0.75, 1.45), nm = o.mask || n === 2 || n === 3 || paint ? face : tone(0.3, 0xc0402c);
    if (n === 0) { Q(shape(geoDot, nm, 0.0135 * k, 0.036, 0.02, 0, 0.12, 0.088)).rotation.x = -0.35; Q(shape(geoSph, nm, 0.0155 * k, 0.016 * k, 0.036 * k, 0, 0.1, 0.108)).rotation.x = 0.25; }
    else if (n === 1) { Q(shape(geoDot, nm, 0.013, 0.034, 0.018, 0, 0.122, 0.087)).rotation.x = -0.35; Q(sph(0.0235 * k, nm, 0, 0.1, 0.105)); pair(sx => Q(shape(geoDot, nm, 0.012 * k, 0.011 * k, 0.013, sx * 0.02 * k, 0.096, 0.095))); }
    else if (n === 2) { Q(shape(geoDot, nm, 0.0125, 0.042 * (o.reaper ? 1.3 : 1), 0.021, 0, 0.124, 0.09)).rotation.x = -0.3; Q(shape(geoSph, nm, 0.0125, 0.034 * k, 0.016, 0, 0.098, 0.108)).rotation.x = -0.75; }
    else if (n === 3) { Q(shape(geoDot, nm, 0.017, 0.03, 0.013, 0, 0.124, 0.084)); Q(shape(geoSph, nm, 0.032 * k, 0.015, 0.018, 0, 0.1, 0.09)); }
    else if (n === 4) { Q(shape(geoDot, nm, 0.012, 0.03, 0.016, 0, 0.12, 0.086)); const s2 = Q(shape(geoCyl, nm, 0.019 * k, 0.022, 0.016 * k, 0, 0.108, 0.1)); s2.rotation.x = 1.25; pair(sx => Q(shape(geoDot, dark, 0.004 * k, 0.006 * k, 0.004, sx * 0.0075 * k, 0.108, 0.1115))); }
    else if (n === 5) { Q(shape(geoDot, nm, 0.0125, 0.026, 0.018, 0.004, 0.132, 0.087)).rotation.z = 0.35; Q(shape(geoDot, nm, 0.014, 0.024, 0.02, -0.003, 0.11, 0.095)).rotation.z = -0.5; Q(sph(0.0165 * k, nm, 0.005, 0.098, 0.103)); }
    else Q(sph(0.03 * k, mat(0xd01c1c, 0.35), 0, 0.106, 0.105));
    // Mouths: a line, a shout, a sneer with a gold tooth, thick lips, or a sulk.
    const mz = 0.074, m = st === 'clown' ? 1 : Math.floor(rnd(0, 5)), lip = o.mask ? mat(o.mask[1], 0.6) : paint ? dark : st === 'clown' ? mat(0xc01c24, 0.5) : tone(0.4, 0x7a1c1c), wide = 0.6 + 0.4 * jw;
    if (!o.heavy && !o.ally) {
      if (o.mask || st === 'clown') Q(shape(geoSph, lip, 0.041 * wide, 0.025, 0.014, 0, my, mz - 0.003));
      if (m === 0) Q(box(0.044 * wide, 0.006, 0.012, mat(0x4a1f1a, 0.7), 0, my, mz + 0.002)).rotation.z = rnd(-0.15, 0.15);
      else if (m === 1) { Q(shape(geoSph, dark, 0.029 * wide, 0.016, 0.012, 0, my, mz + 0.002)); for (let i = -2; i <= 2; i++) { if (chance(0.2)) continue; if (st === 'clown') Q(shape(geoCone, white, 0.005, 0.016, 0.004, i * 0.0095 * wide, my + 0.006, mz + 0.0135)).rotation.x = Math.PI; else Q(box(0.008 * wide, 0.009, 0.004, white, i * 0.0092 * wide, my + 0.008, mz + 0.0125)); } }
      else if (m === 2) { const c = Q(box(0.046 * wide, 0.014, 0.01, white, 0.004, my, mz + 0.002)); c.rotation.z = 0.2; for (let i = -2; i <= 2; i++) Q(box(0.0018, 0.015, 0.004, dark, 0.004 + i * 0.009 * wide, my + i * 0.0018, mz + 0.0075)); Q(box(0.0075, 0.013, 0.004, mat(0xe0a828, 0.3), 0.017 * wide, my + 0.003, mz + 0.0085)); }
      else if (m === 3) { Q(shape(geoDot, lip, 0.027 * wide, 0.0085, 0.012, 0, my + 0.006, mz + 0.002)); Q(shape(geoDot, lip, 0.024 * wide, 0.01, 0.013, 0, my - 0.007, mz)); }
      else pair(sx => Q(box(0.026 * wide, 0.006, 0.012, mat(0x4a1f1a, 0.7), sx * 0.011 * wide, my - 0.002, mz + 0.002)).rotation.z = -sx * 0.4);
      if (!o.mask && !o.reaper && !paint && st !== 'clown') {
        if (chance(0.3)) { const c = Q(box(0.005, 0.075, 0.005, mat(0xc88a7c, 0.7), pick([-1, 1]) * 0.034, 0.128, 0.086)); c.rotation.z = rnd(-0.4, 0.4); }   // a scar
        if (chance(0.25)) Q(sph(0.0062, tone(0.35, 0x3a1410), pick([-1, 1]) * rnd(0.02, 0.045), rnd(0.07, 0.115), 0.074));
      }
    }
    // Beards. l is their length.
    const beard = (l, fork) => { for (const [x, y, q, z] of [[0, 0.02, 0.1, 0.045], [-0.028, 0.035, 0.085, 0.036], [0.028, 0.035, 0.085, 0.036], [-0.046, 0.06, 0.06, 0.018], [0.046, 0.06, 0.06, 0.018]]) if (x || !fork) Q(shape(geoSph, hm, 0.026 * Math.max(1, jw * 0.95), q * l, 0.028, x * Math.max(1, jw), my + 0.012 + (y - 0.02) - q * l * 0.62, z)).rotation.z = x * (fork ? -3 : 3); };
    const tache = (l, drop) => pair(sx => { Q(shape(geoSph, hm, 0.03 * l, 0.0115, 0.014, sx * 0.026 * l, my + 0.018, 0.087)).rotation.z = -sx * 0.3; if (drop) Q(shape(geoDot, hm, 0.01, 0.05, 0.012, sx * 0.05 * l, my - 0.02, 0.074)); else { const e = Q(shape(geoCone, hm, 0.0085, 0.045, 0.0085, sx * 0.058 * l, my + 0.016, 0.08)); e.rotation.z = -sx * 0.7; } });
    const stubble = () => Q(shape(geoSph, tone(0.4, 0x1c1814), 0.0505 * jw + 0.0012, 0.07 * jl, 0.0592, 0, 0.088 - 0.03 * jl, 0.0222));
    const cap = (m2, a, b, c, tilt) => { const q = P(shape(GEO.cap, m2, 0.0755 * sw * a, 0.09 * sh * b, 0.0905 * c, 0, 0.165, -0.01)); q.rotation.x = tilt; return q; };
    const shades = (rim, glass, big2) => { pair(sx => { for (const [c, q, z] of [[rim, 0.0285 * big2, 0.0905], [glass, 0.023 * big2, 0.094]]) Q(shape(geoCyl, c, q, 0.008, q, sx * 0.033, 0.143, z)).rotation.x = Math.PI / 2; Q(box(0.005, 0.006, 0.09, rim, sx * 0.07 * sw, 0.148, 0.045)); }); Q(box(0.02, 0.006, 0.008, rim, 0, 0.147, 0.094)); };
    const fan = (n2, from, to, len, m2, x, lean) => { for (let i = 0; i < n2; i++) { const a = from + (to - from) * i / (n2 - 1), l = len * (0.85 + 0.3 * Math.sin(i / (n2 - 1) * 3.14)), c = Q(shape(geoCone, m2, 0.015, l, 0.033, x, 0.165 + Math.cos(a) * (0.084 * sh + l * 0.42), -0.008 - Math.sin(a) * (0.084 + l * 0.42))); c.rotation.set(-a, 0, lean); } };
    let mark = 0; const hatOn = () => { mark = at.length; }, hatOff = () => { for (let i = mark; i < at.length; i++) at[i].userData.hat = true; };
    if (o.reaper) {
      const cloth = mat(0x15171d, 0.95), lining = mat(pick([0x2a4a8c, 0x7a1c24, 0x2c6a4c, 0x5a3a8c]), 0.9), hood = P(shape(HOOD, cloth, 0.112, 0.15, 0.125, 0, 0.125, -0.012)); hood.rotation.x = -0.12; Q(shape(HOOD, lining, 0.104, 0.14, 0.121, 0, 0.125, -0.008)).rotation.x = -0.12;
      Q(shape(geoCone, cloth, 0.06, 0.11, 0.06, 0, 0.255, -0.07)).rotation.x = -0.9; if (chance(0.3)) beard(0.9, true);
    } else if (o.ally) {
      const c = mat(HUES[o.hue % 4], 0.7); P(shape(geoSph, mat(0x24262a, 0.95, true), 0.064, 0.07, 0.074, 0, 0.066, 0.022)); cap(c, 1.25, 1.3, 1.24, -0.36); Q(shape(geoCyl, c, 0.104, 0.012, 0.122, 0, 0.185, -0.004));
    } else if (o.heavy) {   // armoured heads, five kinds
      const kind = Math.floor(rnd(0, 5)), green = mat(pick([0x4a5238, 0x5a5648, 0x3a4650]), 0.7), iron = mat(0x6e7478, 0.5); if (chance(0.5) && kind !== 3) beard(0.8); else if (kind !== 3) P(shape(geoSph, mat(pick([0x24262a, 0x7a2420, 0x2c4a5c]), 0.95, true), 0.054 * jw + 0.006, 0.07 * jl, 0.066, 0, 0.062, 0.022));
      hatOn(); if (kind === 0) { cap(green, 1.24, 1.26, 1.22, -0.36); Q(shape(geoCyl, green, 0.108 * sw, 0.012, 0.124, 0, 0.187, -0.004)); }
      else if (kind === 1) { cap(iron, 1.2, 1.24, 1.18, -0.36); Q(shape(geoCyl, mat(0xa07830, 0.5), 0.096 * sw, 0.022, 0.112, 0, 0.187, -0.008)); Q(box(0.016, 0.07, 0.012, iron, 0, 0.152, 0.103)); pair(sx => { Q(shape(geoSph, mat(boneCol, 0.7), 0.045, 0.02, 0.02, sx * 0.115, 0.21, -0.01)).rotation.z = sx * 0.4; Q(shape(geoCone, mat(boneCol, 0.7), 0.017, 0.1, 0.017, sx * 0.15, 0.27, -0.01)).rotation.z = sx * 0.12; }); }   // viking
      else if (kind === 2) { cap(iron, 1.26, 1.26, 1.24, -0.3); P(box(0.15, 0.15, 0.07, iron, 0, 0.105, 0.11)); Q(box(0.12, 0.02, 0.01, mat(0x0c0a0a, 0.3), 0, 0.142, 0.143)); for (let i = -2; i <= 2; i++) Q(box(0.006, 0.05, 0.006, dark, i * 0.02, 0.075, 0.144)); }   // welder
      else if (kind === 3) { const rub = mat(0x2a2c28, 0.8); cap(green, 1.24, 1.26, 1.22, -0.36); P(shape(geoSph, rub, 0.06 * sw, 0.085, 0.066, 0, 0.1, 0.026)); shades(rub, mat(0xc8a040, 0.25), 1.15); Q(shape(geoCyl, mat(0x4a5038, 0.6), 0.028, 0.05, 0.028, 0, 0.062, 0.115)).rotation.x = 1.2; pair(sx => Q(shape(geoCyl, mat(0x4a5038, 0.6), 0.02, 0.03, 0.02, sx * 0.055, 0.06, 0.075)).rotation.z = 1.57); }   // gas mask
      else { cap(dark, 1.22, 1.3, 1.2, -0.36); Q(shape(geoCone, mat(0xc89a3c, 0.4), 0.018, 0.11, 0.018, 0, 0.165 + 0.117 * sh + 0.045, -0.01)); Q(shape(geoCyl, dark, 0.1 * sw, 0.012, 0.125, 0, 0.187, 0.002)); }
      hatOff(); if (kind === 4) tache(1.15);
    } else if (st === 'mage') {
      cap(hm, 1.04, 1.03, 1.04, -0.5); tache(1.35); Q(shape(geoCone, hm, 0.016, 0.075, 0.014, 0, my - 0.055, 0.058)).rotation.x = Math.PI; Q(shape(geoRing, mat(0xe0b040, 0.3), 0.024, 0.024, 0.02, gap, 0.143, 0.088));   // a monocle
      hatOn(); const m2 = mat(0x16131c, 0.6), v2 = mat(0x7a2ac0, 0.6); P(shape(geoCyl, m2, 0.128, 0.009, 0.14, 0, 0.212, 0.002)); P(shape(geoCyl, m2, 0.083 * sw, 0.17, 0.088, 0, 0.298, -0.008)); Q(shape(geoCyl, m2, 0.092 * sw, 0.012, 0.097, 0, 0.382, -0.008)); Q(shape(geoCyl, v2, 0.085 * sw, 0.03, 0.09, 0, 0.232, -0.008)); hatOff();
    } else if (st === 'punk') {
      const cut = Math.floor(rnd(0, 4)), two = chance(0.4) ? mat(pick([0x4fdc3a, 0xff3d8e, 0xf2c51c, 0x2fb4f0]), 0.9) : hm; Q(shape(GEO.cap, tone(0.35, 0x17120f), 0.0765 * sw, 0.0905 * sh, 0.0905, 0, 0.165, -0.0085)).rotation.x = -0.5;
      if (cut < 2) { fan(11, -0.85, 1.9, cut ? 0.16 : 0.1, hm, 0, 0); if (cut) fan(9, -0.7, 1.7, 0.07, two, 0.008, 0); }
      else if (cut === 2) for (let i = 0; i < 22; i++) { const a = i * 2.4, q = Math.sqrt((i + 0.5) / 22) * 1.25, l = 0.115, dx = Math.sin(q) * Math.cos(a), dz = Math.sin(q) * Math.sin(a) - 0.25, dy = Math.cos(q) + 0.1, c = Q(shape(geoCone, i % 3 ? hm : two, 0.015, l, 0.015, dx * (0.07 * sw + l * 0.4), 0.165 + dy * (0.08 * sh + l * 0.4), -0.01 + dz * (0.08 + l * 0.4))); c.quaternion.setFromUnitVectors(UP, _a.set(dx, dy, dz).normalize()); }   // spikes all over
      else { fan(8, -0.7, 1.6, 0.09, hm, 0.03, -0.45); fan(8, -0.7, 1.6, 0.09, two, -0.03, 0.45); }
      Q(shape(geoRing, steelMat, 0.0095, 0.0095, 0.01, 0, 0.086, 0.108)); if (chance(0.6)) pair(sx => Q(sph(0.0042, steelMat, sx * 0.02, my - 0.012, mz + 0.004))); if (chance(0.5)) for (let i = 0; i < 3; i++) Q(sph(0.004, steelMat, 0.05 * sw + i * 0.003, 0.172 - i * 0.008, 0.075 - i * 0.006)); if (chance(0.35)) stubble();
    } else if (st === 'metal') {   // long hair past the shoulders
      const l = rnd(0.8, 1.25); cap(hm, 1.09, 1.07, 1.08, -0.5); Q(shape(geoSph, hm, 0.086 * sw, 0.17 * l, 0.036, 0, 0.17 - 0.13 * l, -0.078));
      pair(sx => { for (let i = 0; i < 4; i++) Q(shape(geoSph, hm, 0.017, (0.15 - i * 0.012) * l, 0.021, sx * (0.079 * sw + (i % 2) * 0.007), 0.185 - 0.135 * l, 0.036 - i * 0.027)).rotation.z = sx * 0.06; Q(shape(geoSph, hm, 0.036, 0.014, 0.03, sx * 0.034, top - 0.017, 0.045)).rotation.z = -sx * 0.6; if (chance(0.5)) Q(shape(geoCone, hm, 0.008, 0.14, 0.008, sx * 0.05, 0.15, 0.078)).rotation.set(Math.PI, 0, sx * 0.1); });
      const b = Math.floor(rnd(0, 4)); if (!paint) { if (b === 0) { tache(0.9, true); } else if (b === 1) { Q(shape(geoSph, hm, 0.015, 0.075, 0.016, 0, my - 0.075, 0.056)); Q(sph(0.008, mat(0xc89a3c, 0.4), 0, my - 0.12, 0.058)); } else if (b === 2) beard(1.1); }
      if (chance(0.3)) shades(dark, dark, 1);
    } else if (st === 'biker') {
      const b = Math.floor(rnd(0, 3)); if (b === 0) beard(1.3); else if (b === 1) beard(1.15, true); else stubble(); tache(1.15, b === 2);
      const c = Math.floor(rnd(0, 4)); hatOn();
      if (c < 2) { const m2 = mat(c ? 0x1c1c20 : pick([0xb02424, 0x24508c]), 0.95, true); cap(m2, 1.08, 1.06, 1.08, -0.38); pair(sx => { const q = Q(shape(geoCone, m2, 0.02, 0.09, 0.01, sx * 0.025, 0.12, -0.115)); q.rotation.set(Math.PI + 0.3, 0, sx * 0.4); }); Q(sph(0.017, m2, 0, 0.165, -0.105)); for (let i = 0; i < 9; i++) Q(sph(0.0052, white, (i % 3 - 1) * 0.04, 0.215 + 0.012 * Math.floor(i / 3), 0.068 - Math.floor(i / 3) * 0.03)); }
      else if (c === 2) { cap(mat(0x18181b, 0.35), 1.26, 1.2, 1.2, -0.3); Q(shape(geoCyl, steelMat, 0.0965 * sw, 0.008, 0.108, 0, 0.187, -0.01)); pair(sx => Q(box(0.008, 0.11, 0.01, dark, sx * 0.07 * sw, 0.1, 0.02))); }   // half helmet
      else pair(sx => { for (let i = 0; i < 4; i++) Q(shape(geoCone, hm, 0.022, 0.07, 0.022, sx * 0.08 * sw, 0.14 + i * 0.012, 0 - i * 0.022)).rotation.z = -sx * (1.9 + i * 0.1); Q(shape(geoSph, hm, 0.018, 0.11, 0.018, 0.01 * sx, 0.06, -0.09)); });   // bald on top, tail at the back
      if (c < 3) hatOff();
      if (chance(0.75)) shades(dark, chance(0.7) ? mat(0x0e0c0c, 0.15) : mat(0xe08a20, 0.25), rnd(0.9, 1.15));
    } else if (st === 'hippie') {
      const c = Math.floor(rnd(0, 3)); if (chance(0.75)) { beard(rnd(0.8, 1.25)); tache(1); } else tache(1.1, true);
      cap(hm, 1.07, 1.06, 1.06, -0.5);
      if (c === 0) { Q(sph(0.036, hm, 0, top + 0.03, -0.03)); Q(shape(geoCyl, dark, 0.02, 0.012, 0.02, 0, top + 0.003, -0.026)); for (let i = 0; i < 9; i++) { const a = i * 0.7, q = Q(shape(geoCone, hm, 0.0045, 0.06, 0.0045, Math.cos(a) * 0.04, top + 0.037 + 0.02 * Math.sin(i * 3), -0.03 + Math.sin(a) * 0.04)); q.rotation.set(Math.sin(a) * 1.1, 0, -Math.cos(a) * 1.1); } }
      else if (c === 1) for (let i = 0; i < 26; i++) { const a = i * 2.4, y = 1 - i / 26 * 1.25, q = Math.sqrt(Math.max(0, 1 - y * y)); if (Math.sin(a) * q > 0.45 && y < 0.65) continue; Q(sph(0.034, hm, Math.cos(a) * q * 0.092, 0.175 + y * 0.095, -0.015 + Math.sin(a) * q * 0.09)); }   // a great round mop
      else pair(sx => { for (let i = 0; i < 4; i++) Q(shape(geoSph, hm, 0.012, 0.12, 0.014, sx * (0.08 * sw + 0.004 * i), 0.07, 0.03 - i * 0.028)); });
      Q(shape(geoCyl, mat(pick([0xc02a2a, 0x3a8a8c, 0xe0a828]), 0.9), 0.0775 * sw * 1.06, 0.016, 0.0965, 0, 0.192, -0.008)); if (chance(0.65)) shades(mat(0x6a2c0c, 0.4), mat(pick([0xf08a24, 0xd04a8c, 0x4a9adf]), 0.25), rnd(0.95, 1.25));
    } else if (st === 'cowboy') {
      cap(hm, 1.03, 1.02, 1.03, -0.5); hatOn(); const m2 = mat(pick([0x5c3a20, 0x2a2420, 0xb89a68, 0x8a4a28]), 0.85), wd = rnd(1, 1.25); P(shape(geoCyl, m2, 0.135 * wd, 0.01, 0.16 * wd, 0, 0.21, 0)); pair(sx => Q(shape(geoSph, m2, 0.05, 0.011, 0.13 * wd, sx * 0.13 * wd, 0.228, 0)).rotation.z = sx * 0.55);
      const c = P(shape(geoCyl, m2, 0.082 * sw, 0.1, 0.09, 0, 0.26, -0.008)); c.rotation.x = 0; Q(shape(geoSph, m2, 0.082 * sw, 0.03, 0.09, 0, 0.31, -0.008)); Q(shape(geoDot, mat(0x2a1a10, 0.9), 0.02, 0.012, 0.07, 0, 0.336, 0)); Q(shape(geoCyl, dark, 0.084 * sw, 0.02, 0.092, 0, 0.226, -0.008)); hatOff();
      pair(sx => Q(shape(geoDot, hm, 0.012, 0.045, 0.024, sx * 0.076 * sw, 0.13, 0.012))); if (chance(0.7)) tache(rnd(1, 1.45), chance(0.4)); if (chance(0.4)) stubble(); if (chance(0.5)) Q(shape(geoCyl, mat(0xc8b060, 0.9), 0.0025, 0.07, 0.0025, 0.035, my - 0.004, 0.098)).rotation.set(1.2, 0, -0.5);   // a straw
    } else if (st === 'wrestler') {
      const two = mat(o.mask[1], 0.6); const c = Math.floor(rnd(0, 3));
      if (c === 0) fan(7, -0.6, 1.8, 0.045, two, 0, 0); else if (c === 1) pair(sx => Q(shape(geoCone, two, 0.02, 0.09, 0.02, sx * 0.055, top + 0.005, 0)).rotation.z = -sx * 0.5); else for (let i = 0; i < 5; i++) Q(box(0.007, 0.05, 0.006, two, 0, 0.205, 0.078)).rotation.set(-0.4, 0, i * 1.2566);
      pair(sx => { const q = Q(shape(geoCone, two, 0.014, 0.07, 0.012, sx * 0.06, 0.155, 0.058)); q.rotation.z = -sx * 1.3; });
    } else if (st === 'gangster') {
      const m2 = mat(pick([0x24262c, 0x3a3430, 0x5a5048]), 0.85); cap(hm, 1.03, 1.02, 1.03, -0.5); hatOn(); P(shape(geoCyl, m2, 0.112, 0.009, 0.13, 0, 0.212, 0.004)).rotation.x = 0.1; P(shape(geoCyl, m2, 0.08 * sw, 0.075, 0.088, 0, 0.248, -0.008)); pair(sx => Q(shape(geoSph, m2, 0.036, 0.022, 0.082, sx * 0.038, 0.284, -0.008))); Q(shape(geoCyl, mat(pick([0x101012, 0x7a1c1c]), 0.9), 0.082 * sw, 0.022, 0.09, 0, 0.226, -0.008)); hatOff();
      if (chance(0.5)) Q(box(0.044, 0.005, 0.008, hm, 0, my + 0.018, 0.084)); else stubble();
      if (chance(0.7)) { Q(shape(geoCyl, mat(0x5a3418, 0.8), 0.0075, 0.075, 0.0075, 0.022, my + 0.002, 0.112)).rotation.set(1.45, 0, -0.3); Q(sph(0.008, mat(0xff6a20, 0.4), 0.033, my + 0.006, 0.149)); } if (chance(0.35)) shades(dark, dark, 0.95);
    } else if (st === 'lumberjack') {
      beard(rnd(0.9, 1.3)); tache(1.1); cap(hm, 1.03, 1.02, 1.03, -0.48);
      if (chance(0.7)) { hatOn(); const m2 = mat(pick([0xa5482c, 0x3a6670, 0xb0843c, 0x2f6a4a]), 0.95, true); cap(m2, 1.1, 1.18, 1.1, -0.4); Q(shape(geoCyl, m2, 0.0865 * sw, 0.026, 0.1, 0, 0.196, -0.012)); if (chance(0.6)) Q(sph(0.021, white, 0, top + 0.03, -0.045)); hatOff(); } else for (let i = 0; i < 6; i++) Q(shape(geoCone, hm, 0.02, 0.06, 0.016, -0.05 + i * 0.02, top - 0.016, 0.045)).rotation.set(1.1, 0, (i - 2.5) * -0.25);
    } else if (st === 'clown') {
      pair(sx => { for (let i = 0; i < 7; i++) Q(sph(rnd(0.022, 0.034), hm, sx * (0.085 * sw + 0.02 * (i % 2)), 0.13 + i * 0.013, 0.01 - (i % 3) * 0.03)); }); const c = Math.floor(rnd(0, 3));
      hatOn(); if (c === 0) { const q = Q(shape(geoCone, mat(pick([0x2a56c0, 0xe0b428, 0x3a8a4a]), 0.8), 0.036, 0.12, 0.036, 0.03, top + 0.045, 0)); q.rotation.z = -0.3; Q(sph(0.014, white, 0.05, top + 0.105, 0)); } else if (c === 1) { Q(shape(geoCyl, dark, 0.05, 0.006, 0.055, -0.02, top + 0.002, 0)); Q(shape(geoCyl, dark, 0.032, 0.05, 0.035, -0.02, top + 0.027, 0)); } else for (let i = 0; i < 3; i++) Q(shape(geoCone, hm, 0.014, 0.08, 0.014, (i - 1) * 0.02, top + 0.025, -0.01)).rotation.z = (1 - i) * 0.5;
      if (c < 2) hatOff();
    } else if (st === 'sailor') {
      if (chance(0.7)) beard(0.75); else stubble(); if (chance(0.35)) tache(1); cap(hm, 1.03, 1.02, 1.03, -0.48); hatOn();
      if (chance(0.5)) { P(shape(geoCyl, white, 0.088 * sw, 0.03, 0.095, 0, top - 0.022, -0.012)).rotation.x = -0.12; Q(shape(geoSph, white, 0.07, 0.022, 0.075, 0, top - 0.005, -0.014)); } else { const n2 = mat(0x1c2a44, 0.8); P(shape(geoCyl, n2, 0.084 * sw, 0.03, 0.096, 0, top - 0.032, -0.01)); P(shape(geoSph, white, 0.1 * sw, 0.026, 0.11, 0, top - 0.006, -0.01)); Q(shape(geoCyl, dark, 0.06, 0.006, 0.05, 0, top - 0.042, 0.075)).rotation.x = 0.25; Q(sph(0.011, mat(0xc89a3c, 0.4), 0, top - 0.03, 0.09)); }   // captain
      hatOff();
      if (chance(0.7)) { Q(shape(geoCyl, mat(0x4a2c16, 0.7), 0.0045, 0.05, 0.0045, 0.025, my - 0.004, 0.096)).rotation.set(1.3, 0, -0.35); Q(shape(geoCyl, mat(0x4a2c16, 0.7), 0.0125, 0.03, 0.0125, 0.034, my + 0.004, 0.122)); }
    }
    // The lids that close in death fit the eyes they cover.
    pair(sx => { const lid = deco(h, shape(geoSph, face, 0.0205 * eye, 0.0185 * eye, 0.0185, sx * gap, 0.143, 0.0745)); lid.visible = false; this.lids.push(lid); at.push(lid); });
    for (const q of at) { q.position.y -= 0.05; q.position.multiplyScalar(S); q.position.y += 0.05; q.scale.multiplyScalar(S); }
  }
  // Direction of the next step on the way to the player; jumps when the way leads up.
  route(g) {
    if (!this.ground && this.nav) return this.nav;
    const F = flows[g === 'walk' ? 0 : 1], n = nearNode(this.pos); if (n < 0) return null;
    if (NAV.y[n] < this.pos.y - 0.7 && this.nav) return this.nav;   // toes over a ledge: finish the step instead of turning back
    let k = F.next[n]; if (k < 0) return null;
    const kind = F.kind[n]; let tx = NAV.x[k], tz = NAV.z[k];
    if (typeof kind === 'object') { tx = kind.x; tz = kind.z; }
    else if (kind === 'walk' && F.kind[k] === 'walk' && F.next[k] >= 0 && Math.abs(NAV.y[k] - NAV.y[n]) < 0.1 && Math.abs(NAV.y[F.next[k]] - NAV.y[n]) < 0.1) { k = F.next[k]; tx = NAV.x[k]; tz = NAV.z[k]; }
    const x = tx - this.pos.x, z = tz - this.pos.z, d = Math.hypot(x, z) || 1; this.nav = { x: x / d, z: z / d };
    if (kind === 'jump' && this.ground && d < 1.5 && Math.abs(angDiff(this.yaw, Math.atan2(x, z))) < 0.5) { this.vy = 7.6; this.ground = false; }
    return this.nav;
  }
  // Gravity, stairs, ledges and jump pads.
  rise(dt) {
    const pad = this.ground && !this.enter && this.gaitName === 'walk' && padAt(this.pos);
    if (pad) { this.vy = pad.vy; this.ground = false; this.fly = { x: pad.vx, z: pad.vz }; sfx.pad(0.4); }
    const g = groundAt(this.pos, 0.3, this.pos.y);
    if (this.ground && this.pos.y - g < 0.45) { this.pos.y = g; this.vy = 0; }
    else {
      this.vy -= JUMP_G * dt; this.pos.y += this.vy * dt; this.ground = false;
      if (this.vy <= 0 && this.pos.y <= g) { this.pos.y = g; this.vy = 0; this.ground = true; this.fly = null; }
    }
    this.drawY = this.ground ? this.drawY + (this.pos.y - this.drawY) * damp(16, dt) : this.pos.y;
  }

  // Write the pose onto the joints, then lower or raise the body until a foot touches the floor.
  apply(hop, crawl, dt, snap) {
    const p = this.pose, N = this.N, f = this.fl, fm = (crawl ? 0.25 : 1) * (this.big ? 0.35 : 1);
    if (this.glow) this.glow.scale.setScalar(0.122 + 0.012 * Math.sin(clock * 6));
    this.root.position.set(this.pos.x, this.drawY, this.pos.z); this.root.rotation.y = this.yaw;
    this.torso.rotation.set(p.tP + f.p * fm, p.tY, p.tR + f.r * fm);
    this.headN.rotation.set(p.hP, p.hY, 0);
    for (const [s, sx] of [['L', 1], ['R', -1]]) {
      N['sh' + s].rotation.set(-p['sh' + s], 0, sx * p['sa' + s]);
      N['el' + s].rotation.x = -p['el' + s];
      N['hip' + s].rotation.set(-p['hip' + s], 0, sx * p['ab' + s]);
      N['kn' + s].rotation.x = p['kn' + s];
    }
    let yT = 0.13;
    if (crawl) yT = 0.13 + 0.012 * Math.sin(this.phase * 2);
    else {
      this.torso.position.y = 1; this.root.updateMatrixWorld(true);
      let m = Infinity;
      for (const s of ['L', 'R']) {
        if (!this.segs['th' + s].on || !this.segs['sn' + s].on) continue;
        const kn = N['kn' + s];
        m = Math.min(m, kn.localToWorld(_a.set(0, -D.sole, -0.06)).y, kn.localToWorld(_a.set(0, -D.sole, 0.17)).y);
      }
      if (m !== Infinity) yT = 1 - (m - this.drawY) / this.k;
    }
    if (snap) this.torsoY = yT;
    else this.torsoY += (yT - this.torsoY) * damp(crawl ? 7 : (this.torsoY - yT > 0.25 ? 9 : 40), dt);
    this.torso.position.y = this.torsoY + hop;
    this.root.updateMatrixWorld(true);
  }

  // ref: the part that was hit, which ices over first.
  // Vanishes in smoke and steps out of another cloud a few metres on. Smoke rises there first, so watch for it.
  spot(foe) {
    let best = null, bs = -1e9; const a0 = Math.atan2(this.pos.x - foe.pos.x, this.pos.z - foe.pos.z);
    for (let i = 0; i < 40; i++) {
      const k = Math.floor(Math.random() * NAV.x.length), x = NAV.x[k], y = NAV.y[k], z = NAV.z[k], d = Math.hypot(x - this.pos.x, z - this.pos.z), f = Math.hypot(x - foe.pos.x, z - foe.pos.z);
      if (d < 3 || d > 8 || Math.abs(y - this.pos.y) > 3.2 || f < 2.6) { if (d > 8 && i > 0 && this.tries++ < 1500) i--; continue; }
      if (bots.some(b => b !== this && Math.hypot(b.pos.x - x, b.pos.z - z) < 1) || !clearLine(x, y + 0.4, z, x, y + 2.5, z)) continue;
      const v = (clearLine(x, y + 1.6, z, foe.pos.x, foe.pos.y + 1.3, foe.pos.z) ? 4 : 0) + Math.abs(angDiff(a0, Math.atan2(x - foe.pos.x, z - foe.pos.z))) * 1.6 - Math.abs(f - 7) * 0.35 + rnd(0, 1.5);   // in sight, and preferably round your other side
      if (v > bs) { bs = v; best = new V3(x, y, z); }
    }
    return best;
  }
  vanish(to) { this.bl = { t: 0, to, there: false }; this.atk = this.wind = this.aimT = 0; if (to.distanceTo(player.pos) < 40) sfx.blink(clamp(1.2 - this.pos.distanceTo(player.pos) / 40, 0.2, 1)); this.cloud(this.pos, 7); this.cloud(to, 4); }
  cloud(p, n) { for (let i = 0; i < n; i++) smoke(_a.set(p.x + rnd(-0.4, 0.4), p.y + rnd(0.2, 2.1), p.z + rnd(-0.4, 0.4)), rnd(0.8, 1.3), rnd(0.7, 1.1), i % 2 ? 0x9a4ae0 : 0x3a2a4c); burst(_b.set(p.x, p.y + 1.2, p.z), n * 4, UP, 2.6, 1, 0xc878ff); }
  whole() { if (this.bl) { this.root.scale.setScalar(this.k); if (this.bl.there) this.root.position.y = this.drawY; this.root.updateMatrixWorld(true); } }
  blinking(dt) {   // 0.25 s to shrink away, 0.3 s gone, 0.25 s to come back
    const B = this.bl; B.t += dt; const t = B.t;
    if (t > 0.25 && !B.there) { B.there = true; this.pos.copy(B.to); this.drawY = B.to.y; this.vy = 0; this.ground = true; this.fly = this.enter = null; this.kb.set(0, 0, 0); this.vel.set(0, 0, 0); if (this.to) this.to.copy(B.to); const m = markFor(this); this.yaw = Math.atan2(m.pos.x - this.pos.x, m.pos.z - this.pos.z); if (this.toYaw !== undefined) this.toYaw = this.yaw; }
    const q = t < 0.25 ? 1 - t / 0.25 : t < 0.55 ? 0 : Math.min(1, (t - 0.55) / 0.25), w = this.k * Math.max(0.03, q);
    if (B.there && t < 0.55 && Math.random() < dt * 25) this.cloud(B.to, 1);
    if (B.there && t >= 0.55 && !B.puff) { B.puff = true; this.cloud(B.to, 8); }
    this.apply(0, this.crawling || this.gaitName === 'crawl', dt, false); this.root.scale.set(w, this.k, w); this.root.rotation.y = this.yaw + (1 - q) * 7;
    if (B.there && t < 0.55) this.root.position.y = -60; this.root.updateMatrixWorld(true);
    if (t >= 0.8) { this.whole(); this.root.position.y = this.drawY; this.root.rotation.y = this.yaw; this.bl = null; }
  }
  // Between two jumps he throws a fan of cards, or strikes with the wand if you are close. Returns true while his arm is busy.
  trick(dt, P, foe, dist, up, fit) {
    const low = 1 - vigour(this); this.blT -= dt; this.trickT -= dt;
    if ((this.blT <= 0 || (this.sum > this.segs.torso.max * 0.09 && this.blT < 2.6)) && this.atk <= 0 && this.wind <= 0 && this.ground) {
      this.tries = 0; const to = this.spot(foe); this.sum = 0; this.blT = to ? lerp(3.2, 1.9, low) * rnd(0.85, 1.15) : 0.5; if (to) { tellAll(['blk', this.id, pack(to)]); this.trickT = Math.max(this.trickT, 1.1); this.vanish(to); return true; }
    }
    if (!this.armOk('R')) return false;
    if (this.wind <= 0) { if (this.trickT > 0 || !fit || !this.los || dist < 3 || dist > 26) return false; this.wind = 1e-4; }
    this.wind += dt; const u = this.wind;
    if (u < 0.5) { P.shR = 2.4; P.elR = 1.3; P.saR = 0.5; P.shL = 0.6; P.saL = 0.9; P.tY -= 0.4; P.tP -= 0.1; } else { P.shR = 1.5 + Math.atan2(up, dist); P.elR = 0.05; P.saR = -0.1; P.tY += 0.35; }
    if (u > 0.55 && !this.thrown) {
      this.thrown = true; const p = this.N.elR.localToWorld(new V3(0, -0.4, 0.1)), t = dist / 15, a = Math.atan2(foe.pos.x + foe.vel.x * t * 0.5 - p.x, foe.pos.z + foe.vel.z * t * 0.5 - p.z), n = low > 0.5 ? 2 : 1, vy = (foe.pos.y + 1.1 - p.y) / Math.max(dist, 1) * 15;
      for (let i = -n; i <= n; i++) addFoe('card', p.clone(), new V3(Math.sin(a + i * 0.13) * 15, vy, Math.cos(a + i * 0.13) * 15), this.pos.clone());
    }
    if (u > 0.95) { this.wind = 0; this.thrown = false; this.trickT = lerp(1.9, 1.1, low) * rnd(0.85, 1.2); }
    return true;
  }

  chill(amount, ref) {
    if (!this.alive || this.frozen > 0) return;
    this.by = credit; this.burn = 0; this.cold = Math.min(1, this.cold + amount * (this.boss ? 0.09 : this.tank ? 0.2 : this.kind === 'heavy' ? 0.55 : 1));
    for (const k in this.segs) { const s = this.segs[k]; if (!s.on) continue; s.ice = Math.max(s.ice, this.cold * 0.45, s === ref ? Math.min(1, s.ice + 0.4) : 0); stain(s); }
    if (ref && ref.on) addShard(ref);
    if (this.cold >= 1) this.freeze(3.4);
  }
  freeze(t) {
    if (this.bl) return;
    if (!this.alive || this.frozen > 0) return;
    this.by = credit; this.frozen = this.tank ? t * 0.45 : t; this.cold = 1; this.burn = this.bleed = this.leak = 0; this.kb.set(0, 0, 0); this.fly = null; this.atk = 0;
    this.root.traverse(o => { if (o.isMesh && o.layers.mask & 1) { o.userData.was = o.material; o.material = iceMat; } });
    for (const n of ['torso', 'head', 'uaL', 'uaR', 'thL', 'thR']) if (this.segs[n].on) addShard(this.segs[n]);
    burst(this.jp('hd'), 24, UP, 2, 1, 0xd8f6ff); sfx.freeze(); pop('FROZEN, SHATTER IT', 0.9);
  }
  thaw() {
    this.frozen = 0; this.cold = 0.35; this.stagger = 0.3;
    this.root.traverse(o => { if (o.userData.was) { o.material = o.userData.was; o.userData.was = null; } });
    for (const k in this.segs) { const s = this.segs[k]; if (s.on) { s.ice = Math.min(s.ice, 0.35); stain(s); dropShards(s); } }
  }
  ignite(t) {
    if (!this.alive || this.enter) return;
    this.by = credit;
    if (this.frozen > 0) this.thaw();
    if (this.burn <= 0) sfx.ignite();
    this.cold = 0; for (const k in this.segs) { const s = this.segs[k]; if (s.on && s.ice) { s.ice = 0; stain(s); dropShards(s); } }
    this.burn = Math.max(this.burn, t);
  }

  shoot(dist, player) {
    if (this.frost) { throwFrost(this, dist, player); return; }
    const from = this.N.elR.localToWorld(new V3(0, -0.5, 0.045)), sp = Math.hypot(player.vel.x, player.vel.z);
    const hit = Math.random() < clamp(0.68 - dist * 0.025 - sp * 0.06, 0.12, 0.7);
    const to = new V3(player.pos.x, player.pos.y + 1.35, player.pos.z);
    if (!hit) { to.x += rnd(0.35, 0.9) * (Math.random() < 0.5 ? 1 : -1); to.y += rnd(-0.3, 0.6); }
    const dir = to.clone().sub(from).normalize();
    burst(from, 8, dir, 3, 0.35, 0xffc46b); this.fl.vp -= 0.8; sfx.enemyShot(dist);
    if (hit) { tracer(from, to.addScaledVector(dir, -0.5)); hurtMark(player, rnd(7, 12) * (0.4 + 0.6 * this.spd), this.pos); tellAll(['es', this.id, pack(to), 1]); return; }
    ray.set(from, dir); const h = ray.intersectObjects(statics, false)[0];
    if (h) { tellAll(['es', this.id, pack(h.point), 0]); tracer(from, h.point); const n = h.face.normal.clone().transformDirection(h.object.matrixWorld); burst(h.point, 5, n, 1.8, 0.8, 0xffe2b0); decal(h.point, n); }
  }

  onHit(ref, point, dir, w) {
    if (this.tiny > 0) w = Object.assign({}, w, { dmg: w.dmg * (1 + this.tiny) });
    if (this.frozen > 0) w = Object.assign({}, w, { dmg: w.dmg * (this.tank ? 2 : 3) });   // ice is brittle
    this.by = credit; tellAll(['bl', this.id, ref.name, pack(point), pack(dir), Math.round(w.blood || 0)], credit);
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw);
    const lx = dir.x * cy - dir.z * sy, lz = dir.x * sy + dir.z * cy;
    const k = w.fl * (ref.name === 'torso' || ref.name === 'head' ? 1 : 0.6);
    this.fl.vp += lz * k; this.fl.vr -= lx * k;
    this.kb.x += dir.x * w.J * 0.16; this.kb.z += dir.z * w.J * 0.16;
    this.sum += w.dmg * (ref.name === 'head' ? HEAD_MULT : 1); if (!this.tank) this.stagger = Math.min(0.6, this.stagger + 0.14);
    const head = ref.name === 'head', limb = !head && ref.name !== 'torso', T0 = this.segs.torso;
    if (head && ref.hat && ref.hatTry !== frameNo) { ref.hatTry = frameNo; if (Math.random() < (ref.hp <= w.dmg * HEAD_MULT ? 0.25 : 0.6)) { tellAll(['hat', this.id, pack(dir)]); throwHat(ref, dir, w.J); } }
    const saw = w.cut === 'slice'; ref.hp -= w.dmg * (head ? HEAD_MULT : limb && saw ? 1.6 : 1); stain(ref);   // the saw is for limbs, it hardly hurts the rest
    this.leak = Math.max(this.leak, 5);
    if (limb) { T0.hp -= w.dmg * (saw ? 0.06 : 0.3); stain(T0); }
    if (head && ref.hp <= 0) { this.die(point, dir, w.J, true, w.cut); return [false, true]; }
    if (limb && ref.hp <= 0) {
      if (canTear(ref, w)) { this.sever(ref.name, dir, w.J, w.cut); if (T0.hp <= 0) { this.die(point, dir, w.J); return [true, true]; } return [true, false]; }
      if (!ref.broken) { ref.broken = true; this.cripple(ref.name); }
    }
    if (T0.hp <= 0) { this.die(point, dir, w.J, false, w.cut === 'volt' ? 'volt' : undefined); return [false, true]; }
    if (Math.random() < 0.5) sfx.grunt(this.pitch);
    return [false, false];
  }

  // Shrink ray: they get smaller, weaker and slower, and can be stepped on. It wears off.
  shrink(a) {
    if (!this.alive || this.bl) return; const was = this.tiny;
    this.by = credit; this.tinyT = 6; this.tiny = Math.min(1, was + a * (this.tank ? 0.3 : this.kind === 'heavy' ? 0.7 : 1)); this.size();
    if (was < 1 && this.tiny >= 1) { sfx.squeak(); burst(this.jp('hd'), 20, UP, 2, 1, 0x9dff5a); if (!this.tank && credit === net.id) pop('TINY. RUN IT OVER', 0.9); }
  }
  size() { this.k0 = this.k0 || this.k; this.pitch0 = this.pitch0 || this.pitch; this.k = this.k0 * lerp(1, this.tank ? 0.6 : 0.36, this.tiny); this.pitch = this.pitch0 * (1 + this.tiny); this.root.scale.setScalar(this.k); }
  small(dt) {   // true once somebody has stepped on them
    this.tinyT -= dt; if (this.tinyT <= 0) { this.tiny = Math.max(0, this.tiny - dt * 0.8); this.size(); }
    if (this.tiny < 0.8 || this.tank || this.enter) return false;
    const m = marks().find(m => !m.dead && Math.hypot(m.pos.x - this.pos.x, m.pos.z - this.pos.z) < 0.6 && Math.abs(m.pos.y - this.pos.y) < 0.9); if (!m) return false;
    as(m === player ? net.id : m.id, () => { this.by = credit; this.die(this.pos.clone(), UP, 1, false, 'squash'); }); return true;
  }
  // Harpoon: flies in an arc and lands in front of whoever pulls.
  yank(q) {
    if (!this.alive || this.tank || this.enter || this.frozen > 0) return;
    const dx = q.x - this.pos.x, dz = q.z - this.pos.z, d = Math.hypot(dx, dz) || 1, l = Math.max(0, d - 1.7), t = clamp(l / 17, 0.2, 1);
    this.by = credit; this.fly = { x: dx / d * l / t, z: dz / d * l / t }; this.vy = JUMP_G * t / 2 + (q.y - this.pos.y) / t; this.ground = false; this.stagger = t + 1.2; this.atk = this.aimT = 0; this.kb.set(0, 0, 0); this.fl.vp += 4;
  }

  // A push from something other than a bullet. hp: damage, k: push, stagger: seconds off balance, vp and vr: flinch, up: thrown into the air, J: push of the body if it kills.
  jolt(o) {
    this.by = credit; const T0 = this.segs.torso;
    if (o.k) { this.kb.x += o.k[0]; this.kb.z += o.k[1]; }
    if (o.stagger) { this.stagger = Math.max(this.stagger, o.stagger); if (!this.tank) this.atk = this.aimT = 0; }
    if (o.up && !this.tank && !this.enter && this.frozen <= 0) { this.vy = o.up; this.ground = false; this.fly = { x: o.k ? o.k[0] * 0.5 : 0, z: o.k ? o.k[1] * 0.5 : 0 }; }
    this.fl.vp += o.vp || 0; this.fl.vr += o.vr || 0;
    if (o.hp) { T0.hp -= o.hp; stain(T0); if (T0.hp <= 0) this.die(this.jp('hd'), new V3(o.d[0], o.d[1], o.d[2]), o.J || 2); }
  }

  // Shared reaction to losing the use of a limb.
  cripple(name) {
    const side = name[2] === 'L' ? 1 : -1, arm = name[0] === 'u' || name[0] === 'f', R = this.react;
    R.dur = R.t = this.rage ? 0.8 : 1.4; R.side = side; R.kind = arm ? 'arm' : 'leg'; R.yaw0 = this.yaw; R.turn = arm ? 0.5 : 0.3;
    this.fl.vr += 2.6 * side; this.fl.vp -= 1.6; this.atk = 0;
    this.kb.x -= Math.sin(this.yaw) * 1.3; this.kb.z -= Math.cos(this.yaw) * 1.3;
    this.leak = 14; this.bleed += 2; sfx.scream(this.pitch);
  }

  // Break a limb off at its joint and hand it to the physics world.
  sever(name, dir, J, cut) {
    const seg = this.segs[name];
    if (!seg.on) return null;
    this.whole();
    const chain = [seg], dn = DISTAL[name];
    if (dn && this.segs[dn].on) chain.push(this.segs[dn]);
    for (const c of chain) c.on = false;
    tellAll(['sev', this.id, name, pack(dir), +J.toFixed(1), cut || '', this.by]);
    const v = this.vel.clone();
    const B = tear(chain, n => ({ p: this.jp(n), v }), seg, name, dir, J, cut);
    stats.limbs++; this.stagger = Math.max(this.stagger, 0.45);
    if (name !== 'head') { const b = this.bleed; this.cripple(name); this.bleed += name[0] === 'u' || name[0] === 't' ? 7 : 4; if (cut === 'slice') this.bleed = b + 1.2; }   // a clean cut: they fight on for a good while
    if (cut === 'ice') this.leak = 0; else sfx.sever();
    return B;
  }

  // head: killed by a head shot; 2 when it takes the head off, which the host decides for everyone.
  die(point, dir, J, head, cut) {
    if (!this.alive) return;
    if (head && !guest() && Math.random() < (cut === 'drop' || cut === 'shred' ? 0.75 : 1)) head = 2;
    this.whole(); if (this.mage) this.cloud(this.pos, 8);
    this.alive = false; const ice = this.frozen > 0 || (this.cold > 0.6 && cut === 'ice');
    tellAll(['die', this.id, pack(point), pack(dir), +J.toFixed(1), +head || 0, cut || '', this.by, ice ? 1 : 0, this.burn > 0 ? 1 : 0]);
    if (this.glow) this.glow.visible = false;
    if (Math.random() < 0.7) for (const l of this.lids) l.visible = true;
    this.squashed = cut === 'squash';
    if (ice) sfx.shatter(); else if (this.squashed) sfx.squish(); else if (head) sfx.sever(); else sfx.scream(this.pitch * 0.85);
    const hs = this.segs.head; if (!head && hs.on && hs.hat && J > 5 && Math.random() < 0.5) { this.root.updateMatrixWorld(true); throwHat(hs, dir, J); }   // a blast takes hats along
    const refs = Object.values(this.segs).filter(s => s.on), v = this.vel.clone();
    this.root.updateMatrixWorld(true);
    const B = createBody(refs, n => ({ p: this.jp(n), v }));
    impulse(B, point, dir, J * 1.3, 0.45); lastTorn = lastTorn || B;
    if (ice) {   // falls to pieces
      const at = B.pts[0].p.clone(); for (const n of ['faL', 'faR', 'uaL', 'uaR', 'snL', 'snR', 'thL', 'thR', 'head']) detach(B, n, dir, Math.max(3, J), 'ice');
      iceBody(B); throwIce(at, dir, 26, 4.5); burst(at, 40, UP, 3.5, 1.4, 0xd8f6ff); for (let i = 0; i < 5; i++) smoke(at, 0.8, 1, 0xd8f2ff);
    } else if (cut === 'squash') {   // nothing left but a stain
      const at = this.pos.clone(); removeBody(B); lastTorn = null; at.y += 0.05; throwGibs(at, UP, 9, 3); spray(at, UP, 60, 2.6, 1.4); for (let i = 0; i < 4; i++) splat(at.x + rnd(-0.3, 0.3), this.pos.y, at.z + rnd(-0.3, 0.3), 'y', rnd(0.3, 0.7));
    } else {
      if (cut === 'char') { blacken(B); B.fx = { kind: 'fire', t: 1.8 }; } else if (cut === 'volt') B.fx = { kind: 'volt', t: 2.6 };
      if (head === 2 && hs.on) { hs.on = false; detach(B, 'head', _d.copy(dir).setY(dir.y + 0.5).normalize().clone(), clamp(J, 3, 9), cut); sfx.sever(); }
    }
    scene.remove(this.root);
    const i = bots.indexOf(this); if (i >= 0) bots.splice(i, 1);
    stats.down++; respawnT = 0; onKill(this, !!head);
    trimBodies();
  }
}

function collideCircle(pos, r, feetY) {
  let hit = false;
  pos.x = clamp(pos.x, -HX + r, HX - r); pos.z = clamp(pos.z, -HZ + r, HZ - r);
  for (const c of boxesAt(pos)) {
    if (feetY >= c.max.y - STEP || feetY + 1.75 <= c.min.y) continue;
    const cx = clamp(pos.x, c.min.x, c.max.x), cz = clamp(pos.z, c.min.z, c.max.z);
    const dx = pos.x - cx, dz = pos.z - cz, d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    if (d2 > 1e-8) { const d = Math.sqrt(d2); pos.x = cx + dx / d * r; pos.z = cz + dz / d * r; }
    else {
      const l = pos.x - c.min.x, rr = c.max.x - pos.x, n = pos.z - c.min.z, f = c.max.z - pos.z, m = Math.min(l, rr, n, f);
      if (m === l) pos.x = c.min.x - r; else if (m === rr) pos.x = c.max.x + r; else if (m === n) pos.z = c.min.z - r; else pos.z = c.max.z + r;
    }
    hit = true;
  }
  return hit;
}
function groundAt(pos, r, feetY) {
  let g = 0;
  for (const c of boxesAt(pos)) {
    if (feetY >= c.max.y - STEP && pos.x > c.min.x - r * 0.5 && pos.x < c.max.x + r * 0.5 && pos.z > c.min.z - r * 0.5 && pos.z < c.max.z + r * 0.5) g = Math.max(g, c.max.y);
  }
  return g;
}
// Underside of whatever is above your head.
function roofAt(pos, r, feetY) {
  let y = RH;
  for (const c of boxesAt(pos)) if (c.min.y > feetY + 1.2 && pos.x > c.min.x - r && pos.x < c.max.x + r && pos.z > c.min.z - r && pos.z < c.max.z + r) y = Math.min(y, c.min.y);
  return y;
}

/* ---------- physics: points joined by sticks (Verlet), for ragdolls and loose limbs ---------- */
const SUB = 1 / 120, GRAV = 9.8 * SUB * SUB;
const PRAD = { sh: [0.11, 0.42], hi: [0.11, 0.42], hd: [0.115, 1], el: [0.055, 1], ha: [0.05, 1.15], kn: [0.07, 1], ft: [0.065, 1.15], h0: [0.1, 1], h1: [0.1, 1] };
let acc = 0, alpha = 1;

function createBody(refs, src) {
  const names = new Set(refs.map(r => r.name)), hasT = names.has('torso');
  const B = { P: {}, pts: [], sticks: [], segs: [], asleep: false, still: 0, torso: hasT, g: 1 };   // g: share of gravity; a point with a pin is held in place
  const P = n => {
    let pt = B.P[n];
    if (!pt) {
      const s = src(n); let r = PRAD[n.slice(0, 2)][0], w = PRAD[n.slice(0, 2)][1];
      if (!hasT && n[0] === 's') { r = 0.055; w = 1; }
      if (!hasT && n[1] === 'i') { r = 0.07; w = 1; }
      pt = { p: s.p.clone(), q: s.p.clone().addScaledVector(s.v, -SUB), r, w, c: false };
      B.P[n] = pt; B.pts.push(pt);
    }
    return pt;
  };
  const link = (a, b, mode, len) => { const A = P(a), Bp = P(b); B.sticks.push({ a: A, b: Bp, len: len === undefined ? A.p.distanceTo(Bp.p) : len, mode: mode || 0 }); };

  for (const ref of refs) {
    ref.owner = B;
    if (ref.name === 'torso') { B.segs.push({ ref, kind: 'torso' }); scene.attach(ref.vis); ref.vis.updateMatrixWorld(true); }
    else if (ref.name === 'head') {
      if (hasT) B.segs.push({ ref, kind: 'rigid' });
      else { B.segs.push({ ref, kind: 'free', a: P('h0'), b: P('h1'), ax: 1, off: 0.06 }); scene.attach(ref.vis); ref.vis.updateMatrixWorld(true); }
    } else {
      const s = ref.name[2], e = ENDS[ref.name.slice(0, 2)];
      B.segs.push({ ref, kind: 'free', a: P(e[0] + s), b: P(e[1] + s), ax: -1, off: 0 });
      scene.attach(ref.vis); ref.vis.updateMatrixWorld(true);
    }
  }
  if (hasT) {
    link('shL', 'shR'); link('hipL', 'hipR'); link('shL', 'hipL'); link('shR', 'hipR'); link('shL', 'hipR'); link('shR', 'hipL');
    if (names.has('head')) {
      link('hd', 'shL'); link('hd', 'shR'); link('hd', 'hipL'); link('hd', 'hipR');
      const tv = refs.find(r => r.name === 'torso').vis, hv = refs.find(r => r.name === 'head').vis;
      if (hv.parent !== tv) { tv.attach(hv); hv.updateMatrixWorld(true); }
    }
  } else if (names.has('head')) link('h0', 'h1');
  for (const s of ['L', 'R']) {
    const o = s === 'L' ? 'R' : 'L';
    if (names.has('ua' + s)) link('sh' + s, 'el' + s);
    if (names.has('fa' + s)) link('el' + s, 'ha' + s);
    if (names.has('ua' + s) && names.has('fa' + s)) link('sh' + s, 'ha' + s, 1, 0.2);
    if (names.has('th' + s)) link('hip' + s, 'kn' + s);
    if (names.has('sn' + s)) link('kn' + s, 'ft' + s);
    if (names.has('th' + s) && names.has('sn' + s)) link('hip' + s, 'ft' + s, 1, 0.36);
    if (hasT) {
      if (names.has('ua' + s)) link('el' + s, 'sh' + o, 1, 0.36);
      if (names.has('th' + s)) { link('kn' + s, 'sh' + s, 1, 0.4); link('kn' + s, 'sh' + o, 1, 0.45); }
    }
  }
  if (names.has('thL') && names.has('thR')) {
    link('knL', 'knR', 1, 0.17);
    if (names.has('snL') && names.has('snR')) link('ftL', 'ftR', 1, 0.14);
  }
  // Giants keep their size as ragdolls.
  const k = B.k = refs[0].vis.getWorldScale(new V3()).x; if (Math.abs(k - 1) > 0.01) { for (const pt of B.pts) pt.r *= k; for (const s of B.sticks) if (s.mode) s.len *= k; }
  bodies.push(B);
  return B;
}

function collidePt(pt, first) {
  const p = pt.p, q = pt.q, r = pt.r;
  if (p.y < r) {
    if (first) { const vy = p.y - q.y; q.y = vy < -0.006 ? r + vy * 0.12 : r; if (vy < -0.022) thud = Math.max(thud, -vy); }
    p.y = r; pt.c = true;
  } else if (p.y > RH - r) p.y = RH - r;
  if (p.x < -HX + r) { if (first) q.x = -HX + r + (p.x - q.x) * 0.3; p.x = -HX + r; }
  else if (p.x > HX - r) { if (first) q.x = HX - r + (p.x - q.x) * 0.3; p.x = HX - r; }
  if (p.z < -HZ + r) { if (first) q.z = -HZ + r + (p.z - q.z) * 0.3; p.z = -HZ + r; }
  else if (p.z > HZ - r) { if (first) q.z = HZ - r + (p.z - q.z) * 0.3; p.z = HZ - r; }
  for (const c of boxesAt(p)) {
    const x1 = p.x - (c.min.x - r), x2 = (c.max.x + r) - p.x, y2 = (c.max.y + r) - p.y, y1 = c.min.y > 0 ? p.y - (c.min.y - r) : 9, z1 = p.z - (c.min.z - r), z2 = (c.max.z + r) - p.z;
    if (x1 <= 0 || x2 <= 0 || y2 <= 0 || y1 <= 0 || z1 <= 0 || z2 <= 0) continue;
    const m = Math.min(x1, x2, y1, y2, z1, z2);
    if (m === y2) { p.y = c.max.y + r; pt.c = true; }
    else if (m === y1) p.y = c.min.y - r;
    else if (m === x1) p.x = c.min.x - r; else if (m === x2) p.x = c.max.x + r;
    else if (m === z1) p.z = c.min.z - r; else p.z = c.max.z + r;
  }
}

function stepBody(B) {
  const pts = B.pts, sticks = B.sticks;
  for (const pt of pts) {
    const p = pt.p, q = pt.q;
    if (pt.pin) { q.copy(p); p.lerp(pt.pin, 0.5); pt.c = false; continue; }
    const vx = (p.x - q.x) * 0.9985, vy = (p.y - q.y) * 0.9985, vz = (p.z - q.z) * 0.9985;
    q.copy(p); p.x += vx; p.y += vy - GRAV * B.g; p.z += vz; pt.c = false;
    collidePt(pt, true);
  }
  for (let i = 0; i < 6; i++) {
    for (const s of sticks) {
      const a = s.a, b = s.b;
      const dx = b.p.x - a.p.x, dy = b.p.y - a.p.y, dz = b.p.z - a.p.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
      if (d < 1e-7 || (s.mode === 1 && d >= s.len)) continue;
      const aw = a.pin ? 0 : a.w, bw = b.pin ? 0 : b.w; if (aw + bw === 0) continue;
      const k = (d - s.len) / d / (aw + bw), ka = k * aw, kb = k * bw;
      a.p.x += dx * ka; a.p.y += dy * ka; a.p.z += dz * ka;
      b.p.x -= dx * kb; b.p.y -= dy * kb; b.p.z -= dz * kb;
    }
    for (const pt of pts) if (!pt.pin) collidePt(pt, false);
  }
  let m = 0;
  for (const pt of pts) {
    const p = pt.p, q = pt.q;
    if (pt.c) { q.x = p.x - (p.x - q.x) * 0.9; q.z = p.z - (p.z - q.z) * 0.9; }
    const d = p.distanceToSquared(q); if (d > m) m = d;
  }
  if (m < 5e-7) {
    B.still += SUB;
    if (B.still > 0.8) {
      B.asleep = true; for (const pt of pts) pt.q.copy(pt.p);
      if (!B.pooled && pts.length) { B.pooled = true; const a = B.torso ? B.P.hipL : pts[0]; puddleAt(a.p.x, B.pinned ? groundAt(a.p, 0.02, a.p.y) : Math.max(0, a.p.y - a.r), a.p.z, B.torso ? rnd(1.5, 2.2) : rnd(0.5, 0.8)); }
    }
  }
  else B.still = 0;
}

const _a = new V3(), _b = new V3(), _c = new V3(), _d = new V3(), _x = new V3(), _y = new V3(), _z = new V3();
const _q = new T.Quaternion(), _m = new T.Matrix4();
const ip = (pt, out) => out.copy(pt.q).lerp(pt.p, alpha);
function syncBody(B) {
  for (const s of B.segs) {
    const vis = s.ref.vis;
    if (s.kind === 'free') {
      ip(s.a, _a); ip(s.b, _b); _x.copy(_b).sub(_a);
      const l = _x.length(); if (l < 1e-6) continue;
      _x.multiplyScalar(1 / l);
      _y.set(0, s.ax, 0).applyQuaternion(vis.quaternion);
      _q.setFromUnitVectors(_y, _x);
      vis.quaternion.premultiply(_q).normalize();
      vis.position.copy(_a).addScaledVector(_x, -s.off * B.k);
    } else if (s.kind === 'torso') {
      ip(B.P.shL, _a); ip(B.P.shR, _b); ip(B.P.hipL, _c); ip(B.P.hipR, _d);
      _x.copy(_a).sub(_b).add(_c).sub(_d).normalize();
      _y.copy(_a).add(_b).sub(_c).sub(_d).normalize();
      _z.crossVectors(_x, _y).normalize(); _y.crossVectors(_z, _x);
      _m.makeBasis(_x, _y, _z); vis.quaternion.setFromRotationMatrix(_m);
      vis.position.copy(_c).add(_d).multiplyScalar(0.5).addScaledVector(_y, -D.hipY * B.k);
    }
  }
}

function wake(B) { B.asleep = false; B.still = 0; }
function impulse(B, point, dir, J, rad) {
  for (const pt of B.pts) {
    const w = 1 / (1 + pt.p.distanceToSquared(point) / (rad * rad));
    pt.p.addScaledVector(dir, J * w * pt.w * SUB);
    collidePt(pt, false);
  }
  wake(B);
}
function kick(B, dir, J, r = 1) {
  for (const pt of B.pts) {
    pt.p.x += (dir.x * J * 0.9 + rnd(-1.2, 1.2) * r) * SUB;
    pt.p.y += (dir.y * J * 0.9 + rnd(1.2, 2.6) * r) * SUB;
    pt.p.z += (dir.z * J * 0.9 + rnd(-1.2, 1.2) * r) * SUB;
    collidePt(pt, false);
  }
  wake(B);
}

// Split a limb (or the head) off a body that is already a ragdoll.
function detach(B, name, dir, J, cut) {
  const dn = DISTAL[name];
  const ch = B.segs.filter(s => s.ref.name === name || s.ref.name === dn);
  if (B.fade || !ch.length || ch.length === B.segs.length) return null;
  const refs = ch.map(s => s.ref), seg = refs.find(r => r.name === name);
  if (!seg) return null;
  const vel = pt => pt.p.clone().sub(pt.q).divideScalar(SUB);
  const src = n => {
    if (n === 'h0' || n === 'h1') return { p: seg.vis.localToWorld(new V3(0, n === 'h0' ? 0.06 : 0.18, 0)), v: B.P.hd ? vel(B.P.hd) : new V3() };
    return { p: B.P[n].p, v: vel(B.P[n]) };
  };
  const drop = new Set();
  if (name === 'head') { if (B.P.hd) drop.add(B.P.hd); }
  else {
    const keep = B.P[ENDS[name.slice(0, 2)][0] + name[2]];
    for (const s of ch) { if (s.a !== keep) drop.add(s.a); if (s.b !== keep) drop.add(s.b); }
  }
  tear([seg].concat(refs.filter(r => r !== seg)), src, seg, name, dir, J * 0.8, cut);
  B.pts = B.pts.filter(p => !drop.has(p));
  B.sticks = B.sticks.filter(s => !drop.has(s.a) && !drop.has(s.b));
  for (const n in B.P) if (drop.has(B.P[n])) delete B.P[n];
  B.segs = B.segs.filter(s => ch.indexOf(s) < 0);
  wake(B);
  stats.limbs++;
  return true;
}

function bodyHit(B, ref, point, dir, w) {
  impulse(B, point, dir, w.J, 0.28); if (ref.hat && Math.random() < 0.5) throwHat(ref, dir, w.J);
  ref.hp -= w.dmg; stain(ref);
  if (ref.name !== 'torso' && canTear(ref, w) && !ref.cut) {
    if (detach(B, ref.name, dir, w.J, w.cut)) { if (w.cut !== 'ice') sfx.sever(); return true; }
  }
  return false;
}

function removeBody(B) {
  for (const s of B.segs) {
    s.ref.mat.dispose();
    if (s.kind === 'rigid') continue;
    const v = s.ref.vis;
    v.traverse(o => { if (o.isMesh) parts.delete(o); });
    if (v.parent) v.parent.remove(v);
  }
  const i = bodies.indexOf(B); if (i >= 0) bodies.splice(i, 1);
}
function trimBodies() {
  let t = 0, l = 0;
  for (const B of bodies) { if (B.torso) t++; else l++; }
  for (let i = 0; i < bodies.length && (t > 7 || l > 30);) {
    const B = bodies[i];
    if (B.torso && t > 7) { removeBody(B); t--; }
    else if (!B.torso && l > 30) { removeBody(B); l--; }
    else i++;
  }
}

/* ---------- wounds, sparks, casings, bullet marks, tracers ---------- */
const STUMP = { fa: [0, -D.ua, 0, 0, -1, 0, 0.043], sn: [0, -D.th, 0, 0, -1, 0, 0.058], ua: [0.18, D.shY, 0, 1, 0, 0, 0.055], th: [D.hipX, -0.085, 0, 0, -1, 0, 0.06], he: [0, 0.525, 0, 0, 1, 0, 0.05] };
function addStump(host, name, C) {
  const k = name.slice(0, 2), d = STUMP[k], sx = name[2] === 'R' ? -1 : 1;
  const wide = k === 'ua' && host.userData.wide || 1;
  const cap = new T.Mesh(geoCyl, C.bleed ? stumpMat : C.ash || C.black ? ashMat : iceMat);
  cap.scale.set(d[6], 0.03, d[6]); cap.position.set(d[0] * sx * wide, d[1], d[2]);
  if (k === 'ua') cap.rotation.z = Math.PI / 2;
  host.add(cap);
  const pos = new V3(d[0] * sx * wide, d[1], d[2]), dir = new V3(d[3] * sx, d[4], d[5]);
  if (C.bleed) emitters.push({ host, pos, dir, t: 6, acc: 0 });
  host.updateWorldMatrix(true, false);
  const wp = host.localToWorld(pos.clone()), wd = dir.clone().transformDirection(host.matrixWorld);
  if (!C.blood) { burst(wp, 30, wd, 2.2, 0.9, C.ash ? 0xff8a30 : 0x6fe4ff); smoke(wp, 0.3, 0.8, C.ash || C.black ? 0x3a3634 : 0x9fb8c0); return; }   // burned shut: no blood
  spray(wp, wd, Math.round(90 * C.blood), 4.2, 0.7); spray(wp, UP, Math.round(30 * C.blood), 3.4, 0.6); mist(wp, 0.9 * C.blood); mist(wp, 0.6, wd); mist(wp, 0.5);
}
// Bullet hole that stays on the body part.
const woundGeo = new T.CircleGeometry(0.017, 9), woundMat = new T.MeshStandardMaterial({ color: col(0x3a0303), roughness: 0.25, polygonOffset: true, polygonOffsetFactor: -2, side: T.DoubleSide });
function wound(ref, point, n) {
  if (ref.wounds >= 9) return; ref.wounds++;
  const m = new T.Mesh(woundGeo, woundMat); ref.vis.updateWorldMatrix(true, false);
  ref.vis.add(m); m.position.copy(ref.vis.worldToLocal(_a.copy(point).addScaledVector(n, 0.004)));
  m.quaternion.setFromUnitVectors(_z.set(0, 0, 1), n).premultiply(ref.vis.getWorldQuaternion(_q).invert()); m.scale.setScalar(rnd(0.7, 1.3));
}
function markCut(seg) { seg.cut = true; if (seg.joint) { seg.joint.material = stumpMat; seg.joint.layers.set(0); delete seg.joint.updateMatrixWorld; seg.joint.scale.multiplyScalar(1.04); } }
function inScene(o) { while (o.parent) o = o.parent; return o === scene; }

const NSP = 520, sp = [], spPos = new Float32Array(NSP * 3), spCol = new Float32Array(NSP * 3);
for (let i = 0; i < NSP; i++) { sp.push({ p: new V3(), v: new V3(), life: 0, max: 1, r: 1, g: 1, b: 1 }); spPos[i * 3 + 1] = -99; }
let spNext = 0;
const spGeo = new T.BufferGeometry();
spGeo.setAttribute('position', new T.BufferAttribute(spPos, 3)); spGeo.setAttribute('color', new T.BufferAttribute(spCol, 3));
const spMesh = new T.Points(spGeo, new T.PointsMaterial({ size: 0.055, vertexColors: true, blending: T.AdditiveBlending, depthWrite: false, transparent: true }));
spMesh.frustumCulled = false; scene.add(spMesh);
function spark(p, dir, speed, spread, hex) {
  const s = sp[spNext]; spNext = (spNext + 1) % NSP;
  s.p.copy(p);
  s.v.set(dir.x + rnd(-spread, spread), dir.y + rnd(-spread, spread), dir.z + rnd(-spread, spread)).multiplyScalar(speed * rnd(0.5, 1.25));
  s.life = s.max = rnd(0.25, 0.7);
  s.r = (hex >> 16 & 255) / 255; s.g = (hex >> 8 & 255) / 255; s.b = (hex & 255) / 255;
}
function burst(p, n, dir, speed, spread, hex) { for (let i = 0; i < n; i++) spark(p, dir, speed, spread, hex); }
function updateSparks(dt) {
  for (let i = 0; i < NSP; i++) {
    const s = sp[i], j = i * 3;
    if (s.life <= 0) continue;
    s.life -= dt;
    if (s.life <= 0) { spPos[j + 1] = -99; continue; }
    s.v.y -= 9.8 * dt; s.p.addScaledVector(s.v, dt);
    if (s.p.y < 0.012) { s.p.y = 0.012; s.v.y *= -0.4; s.v.x *= 0.7; s.v.z *= 0.7; }
    const f = s.life / s.max;
    spPos[j] = s.p.x; spPos[j + 1] = s.p.y; spPos[j + 2] = s.p.z;
    spCol[j] = s.r * f; spCol[j + 1] = s.g * f; spCol[j + 2] = s.b * f;
  }
  spGeo.attributes.position.needsUpdate = true; spGeo.attributes.color.needsUpdate = true;
}

const NCH = 180, ch = [], chPos = new Float32Array(NCH * 3);
for (let i = 0; i < NCH; i++) { ch.push({ p: new V3(), v: new V3(), life: 0 }); chPos[i * 3 + 1] = -99; }
let chNext = 0;
const chGeo = new T.BufferGeometry(); chGeo.setAttribute('position', new T.BufferAttribute(chPos, 3));
const chMesh = new T.Points(chGeo, new T.PointsMaterial({ size: 0.013, color: 0xc99a3c }));
chMesh.frustumCulled = false; scene.add(chMesh);
function chips(p, n, dir, speed) {
  for (let i = 0; i < n; i++) {
    const c = ch[chNext]; chNext = (chNext + 1) % NCH;
    c.p.copy(p); c.life = rnd(2.2, 3.6);
    c.v.set(dir.x + rnd(-0.9, 0.9), dir.y + rnd(-0.3, 1.2), dir.z + rnd(-0.9, 0.9)).multiplyScalar(speed * rnd(0.4, 1.2));
  }
}
function updateChips(dt) {
  for (let i = 0; i < NCH; i++) {
    const c = ch[i], j = i * 3;
    if (c.life <= 0) continue;
    c.life -= dt;
    if (c.life <= 0) { chPos[j + 1] = -99; continue; }
    c.v.y -= 9.8 * dt; c.p.addScaledVector(c.v, dt);
    if (c.p.y < 0.02) { c.p.y = 0.02; c.v.y *= -0.35; c.v.x *= 0.6; c.v.z *= 0.6; }
    if (Math.abs(c.p.x) > HX - 0.02) { c.p.x = clamp(c.p.x, -HX + 0.02, HX - 0.02); c.v.x *= -0.4; }
    if (Math.abs(c.p.z) > HZ - 0.02) { c.p.z = clamp(c.p.z, -HZ + 0.02, HZ - 0.02); c.v.z *= -0.4; }
    chPos[j] = c.p.x; chPos[j + 1] = c.p.y; chPos[j + 2] = c.p.z;
  }
  chGeo.attributes.position.needsUpdate = true;
}

const decals = [], decalGeo = new T.CircleGeometry(0.035, 10);
const decalMat = new T.MeshBasicMaterial({ color: 0x08090a, transparent: true, opacity: 0.82, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
let decalNext = 0;
function decal(point, n) {
  let m = decals[decalNext];
  if (!m) { m = decals[decalNext] = new T.Mesh(decalGeo, decalMat); scene.add(m); }
  decalNext = (decalNext + 1) % 70;
  m.visible = true; m.position.copy(point).addScaledVector(n, 0.004); m.lookAt(_a.copy(point).add(n));
}

/* ---------- blood: mist, and droplets that fly, land and leave stains ---------- */
const BLOOD = col(0x8c0808);
const mistTex = tex(64, 64, g => {
  const r = g.createRadialGradient(32, 32, 2, 32, 32, 31); r.addColorStop(0, 'rgba(255,255,255,.9)'); r.addColorStop(0.5, 'rgba(255,255,255,.35)'); r.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
});
const mists = []; let mistNext = 0;
for (let i = 0; i < 60; i++) { const m = new T.Sprite(new T.SpriteMaterial({ map: mistTex, color: BLOOD, transparent: true, depthWrite: false })); m.visible = false; m.userData = { t: 0, s: 1, v: new V3() }; scene.add(m); mists.push(m); }
function mist(p, size, dir) {
  const m = mists[mistNext]; mistNext = (mistNext + 1) % mists.length;
  m.position.copy(p); m.visible = true; m.userData.t = 0.45; m.userData.s = size; m.material.rotation = Math.random() * 6.28;
  m.userData.v.set(rnd(-0.3, 0.3), rnd(0, 0.5), rnd(-0.3, 0.3)); if (dir) m.userData.v.addScaledVector(dir, 1.1);
}
// Blood carried by the bullet onto a wall or the floor close behind.
function backSplat(p, dir, n) {
  ray.set(p, dir); const h = ray.intersectObjects(statics, false)[0];
  if (!h || h.distance > 3.2 || !h.object.userData.wall) return;
  const v = h.face.normal.clone().transformDirection(h.object.matrixWorld), q = h.point;
  const face = v.y > 0.9 ? 'y' : v.x > 0.9 ? 'x+' : v.x < -0.9 ? 'x-' : v.z > 0.9 ? 'z+' : 'z-';
  for (let i = 0; i < n; i++) { const j = i ? 0.35 : 0; splat(q.x + (face[0] === 'x' ? 0 : rnd(-j, j)), face === 'y' ? q.y : Math.max(0.2, q.y + rnd(-j, j)), q.z + (face[0] === 'z' ? 0 : rnd(-j, j)), face, i ? rnd(0.15, 0.35) : rnd(0.4, 0.7)); }
}
const NDR = 1000, dr = [], drPos = new Float32Array(NDR * 3);
for (let i = 0; i < NDR; i++) { dr.push({ p: new V3(), v: new V3(), life: 0 }); drPos[i * 3 + 1] = -99; }
let drNext = 0;
const drGeo = new T.BufferGeometry(); drGeo.setAttribute('position', new T.BufferAttribute(drPos, 3));
const dotTex = tex(32, 32, g => { g.fillStyle = '#fff'; g.beginPath(); g.arc(16, 16, 14, 0, 7); g.fill(); });
const drMesh = new T.Points(drGeo, new T.PointsMaterial({ size: 0.05, color: BLOOD, map: dotTex, alphaTest: 0.4, transparent: true }));
drMesh.frustumCulled = false; scene.add(drMesh);
function spray(p, dir, n, speed, spread) {
  for (let i = 0; i < n; i++) {
    const d = dr[drNext]; drNext = (drNext + 1) % NDR;
    d.p.copy(p); d.life = 3;
    d.v.set(dir.x + rnd(-spread, spread), dir.y + rnd(-spread, spread) + 0.2, dir.z + rnd(-spread, spread)).multiplyScalar(speed * rnd(0.35, 1.15));
  }
}
const splatMats = [0, 1, 2].map(() => new T.MeshStandardMaterial({
  map: tex(128, 128, g => {
    g.fillStyle = '#fff';
    const pts = [], n = 12, r0 = rnd(24, 32);
    for (let i = 0; i < n; i++) { const a = i / n * 6.283, r = r0 * rnd(0.7, 1.15); pts.push([64 + Math.cos(a) * r, 64 + Math.sin(a) * r]); }
    const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    g.beginPath(); const m = mid(pts[0], pts[1]); g.moveTo(m[0], m[1]);
    for (let i = 1; i <= n; i++) { const c = pts[i % n], e = mid(c, pts[(i + 1) % n]); g.quadraticCurveTo(c[0], c[1], e[0], e[1]); }
    g.fill();
    for (let i = 0, k = 7 + Math.floor(Math.random() * 5); i < k; i++) {
      const a = Math.random() * 6.283, d = r0 * rnd(1.15, 1.9), r = rnd(2, 6.5);
      g.beginPath(); g.arc(64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0, 7); g.fill();
      if (i < 3) { g.save(); g.translate(64, 64); g.rotate(a + 0.5); g.beginPath(); g.ellipse(r0 * 1.05, 0, r0 * 0.5, 3.2, 0, 0, 7); g.fill(); g.restore(); }
    }
  }),
  color: BLOOD, transparent: true, depthWrite: false, roughness: 0.22, metalness: 0, polygonOffset: true, polygonOffsetFactor: -3,
}));
const NSPLAT = 420, splats = [], splatGeo = new T.PlaneGeometry(1, 1), puddles = [];
let splatNext = 0;
// Many copies of one mesh, drawn together. The copies are plain objects; sync() sends the changed ones to the graphics card.
const ZERO = new T.Matrix4().makeScale(0, 0, 0);
function copies(geo, m, n, shadow) {
  const im = new T.InstancedMesh(geo, m, n); im.frustumCulled = false; im.receiveShadow = true; im.castShadow = !!shadow;
  for (let i = 0; i < n; i++) im.setMatrixAt(i, ZERO);
  scene.add(im); return im;
}
function sync(im, i, o) { if (o.visible) { o.updateMatrix(); im.setMatrixAt(i, o.matrix); } else im.setMatrixAt(i, ZERO); im.instanceMatrix.needsUpdate = true; }
const splatSets = splatMats.map(m => copies(splatGeo, m, NSPLAT / 3)), splatDirty = new Set();
function drawSplats() { for (const m of splatDirty) sync(splatSets[m.userData.i % 3], Math.floor(m.userData.i / 3), m); splatDirty.clear(); }
// face is the surface normal: 'y' for floors and crate tops, 'x+', 'x-', 'z+', 'z-' for walls and crate sides.
function splat(x, y, z, face, size) {
  let m = splats[splatNext];
  if (!m) { m = splats[splatNext] = new T.Object3D(); m.userData.gen = 0; m.userData.i = splatNext; }
  splatDirty.add(m);
  const e = 0.004 + (splatNext % 12) * 0.0004;
  splatNext = (splatNext + 1) % NSPLAT;
  m.userData.gen++; m.visible = true; m.rotation.set(0, 0, 0);
  if (face === 'y') { m.position.set(x, y + e, z); m.rotation.set(-Math.PI / 2, 0, Math.random() * 6.283); m.scale.set(size, size, 1); return m; }
  if (face === 'x+') { m.position.set(x + e, y, z); m.rotation.y = Math.PI / 2; }
  else if (face === 'x-') { m.position.set(x - e, y, z); m.rotation.y = -Math.PI / 2; }
  else if (face === 'z+') m.position.set(x, y, z + e);
  else { m.position.set(x, y, z - e); m.rotation.y = Math.PI; }
  m.scale.set(size, size * 1.5, 1);
  return m;
}
function puddleAt(x, y, z, to) {
  const m = splat(x, y, z, 'y', 0.25);
  puddles.push({ m, gen: m.userData.gen, t: 0, dur: 5, from: 0.25, to });
}
function updateBlood(dt) {
  for (const m of mists) if (m.visible) {
    const u = m.userData; u.t -= dt; if (u.t <= 0) { m.visible = false; continue; }
    const k = 1 - u.t / 0.45; m.position.addScaledVector(u.v, dt); m.scale.setScalar(u.s * (0.35 + 0.75 * k)); m.material.opacity = 0.65 * (1 - k);
  }
  for (let i = 0; i < NDR; i++) {
    const d = dr[i], j = i * 3;
    if (d.life <= 0) continue;
    d.life -= dt; d.v.y -= 9.8 * dt;
    const p = d.p; p.addScaledVector(d.v, dt);
    let done = d.life <= 0;
    const s = Math.random() < 0.15 ? rnd(0.3, 0.5) : rnd(0.12, 0.26);
    if (p.y <= 0.012) { splat(p.x, 0, p.z, 'y', s); done = true; }
    else if (p.y > WALL_H) { if (Math.abs(p.x) > HX || Math.abs(p.z) > HZ) done = true; }
    else if (p.x <= -HX + 0.01) { splat(-HX, p.y, p.z, 'x+', s); done = true; }
    else if (p.x >= HX - 0.01) { splat(HX, p.y, p.z, 'x-', s); done = true; }
    else if (p.z <= -HZ + 0.01) { splat(p.x, p.y, -HZ, 'z+', s); done = true; }
    else if (p.z >= HZ - 0.01) { splat(p.x, p.y, HZ, 'z-', s); done = true; }
    else for (const c of boxesAt(p)) {
      const x1 = p.x - c.min.x, x2 = c.max.x - p.x, y2 = c.max.y - p.y, z1 = p.z - c.min.z, z2 = c.max.z - p.z;
      if (x1 <= 0 || x2 <= 0 || y2 <= 0 || z1 <= 0 || z2 <= 0) continue;
      if (p.y < c.min.y) continue;
      if (c.barrel) { done = true; break; }
      const m = Math.min(x1, x2, y2, z1, z2), h = s / 2;
      const cx = clamp(p.x, c.min.x + h, c.max.x - h), cz = clamp(p.z, c.min.z + h, c.max.z - h), cy = clamp(p.y, c.min.y + h * 1.5, c.max.y - h * 1.5);
      if (m === y2) splat(cx, c.max.y, cz, 'y', s);
      else if (m === x1) splat(c.min.x, cy, cz, 'x-', s); else if (m === x2) splat(c.max.x, cy, cz, 'x+', s);
      else if (m === z1) splat(cx, cy, c.min.z, 'z-', s); else splat(cx, cy, c.max.z, 'z+', s);
      done = true; break;
    }
    if (done) { d.life = 0; drPos[j + 1] = -99; }
    else { drPos[j] = p.x; drPos[j + 1] = p.y; drPos[j + 2] = p.z; }
  }
  drGeo.attributes.position.needsUpdate = true;
  for (let i = puddles.length - 1; i >= 0; i--) {
    const u = puddles[i];
    if (u.m.userData.gen !== u.gen) { puddles.splice(i, 1); continue; }
    u.t += dt;
    const k = clamp(u.t / u.dur, 0, 1), s = lerp(u.from, u.to, 1 - (1 - k) * (1 - k));
    u.m.scale.set(s, s, 1); splatDirty.add(u.m);
    if (k >= 1) puddles.splice(i, 1);
  }
}
function clearBlood() {
  for (const m of splats) if (m) { m.visible = false; splatDirty.add(m); }
  puddles.length = 0;
  for (let i = 0; i < NDR; i++) { dr[i].life = 0; drPos[i * 3 + 1] = -99; }
}

const tracers = [];
for (let i = 0; i < 44; i++) {
  const m = new T.Mesh(geoBox, new T.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, blending: T.AdditiveBlending, depthWrite: false }));
  m.visible = false; m.userData.t = 0; scene.add(m); tracers.push(m);
}
let tracerNext = 0;
function tracer(a, b, hex = 0xffd9a0, dur = 0.07, wide = 0.014) {
  const m = tracers[tracerNext]; tracerNext = (tracerNext + 1) % tracers.length;
  const len = a.distanceTo(b); if (len < 0.05) return;
  m.position.copy(a).add(b).multiplyScalar(0.5); m.lookAt(b); m.scale.set(wide, wide, len); m.material.color.setHex(hex).multiplyScalar(2);
  m.userData.t = m.userData.dur = dur; m.visible = true;
}
// A jagged flash of lightning between two points.
function zap(a, b, dur = 0.2) {
  const n = Math.max(3, Math.round(a.distanceTo(b) * 1.6)); let p = a.clone();
  for (let i = 1; i <= n; i++) { const q = a.clone().lerp(b, i / n); if (i < n) q.add(_a.set(rnd(-0.22, 0.22), rnd(-0.22, 0.22), rnd(-0.22, 0.22))); tracer(p, q, i % 2 ? 0xbfd8ff : 0x7aa8ff, dur, 0.022); p = q; }
}

const ring = new T.Mesh(new T.RingGeometry(0.86, 1, 48), new T.MeshBasicMaterial({ color: 0x7fe9ff, transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false, side: T.DoubleSide }));
ring.rotation.x = -Math.PI / 2; ring.visible = false; scene.add(ring);
let ringT = 0;

const flashLight = new T.PointLight(0xffc27a, 0, 14, 2); scene.add(flashLight);

/* ---------- cuts: how each weapon takes a limb off ---------- */
// J: share of the hit's push the limb keeps. r: random scatter. blood: stump spray. bleed: the stump keeps bleeding.
// split: breaks at the middle joint too. shatter: the part that was hit is destroyed. gibs: loose chunks. spin: tumble in m/s.
// hang: seconds it dangles from the stump. g: gravity. fade: seconds to burn away. trail: what it leaves in the air.
const CUTS = {
  drop: { text: 'Hanging off', J: 0.15, r: 0.2, blood: 0.7, bleed: true, hang: 0.9 },                                  // pistol
  shred: { text: 'Torn to pieces', J: 0.9, r: 1, blood: 1.1, bleed: true, split: true, gibs: 4, spin: 5 },             // rifle
  burst: { text: 'Blown to bits', J: 1.5, r: 1.3, blood: 1.7, bleed: true, shatter: true, gibs: 12, spin: 5 },         // shotgun
  launch: { text: 'Shot clean off', J: 2.2, r: 0.3, blood: 1.2, bleed: true, spin: 10, trail: 'blood', jet: true },    // sniper
  char: { text: 'Blasted off', J: 1.5, r: 1.5, blood: 0.7, bleed: true, spin: 8, trail: 'fire', black: true },         // rocket, barrels
  pin: { text: 'Carried off', J: 0.1, r: 0.1, blood: 0.5, bleed: true, steam: true },                                  // crossbow
  saw: { text: 'Chewed off', J: 0.5, r: 1.6, blood: 2, bleed: true, split: true, gibs: 9, spin: 13, trail: 'blood', jet: true },   // machine gun
  slice: { text: 'Sliced clean off', J: 0.7, r: 0.25, blood: 1.5, bleed: true, spin: 4, trail: 'blood' },              // saw launcher
  ash: { text: 'Burned to ash', J: 0.2, r: 0.3, blood: 0, bleed: false, ash: true, split: true },                      // flamethrower
  ice: { text: 'Snapped off frozen', J: 0.5, r: 0.7, blood: 0, bleed: false, ice: true, split: true, spin: 3 },             // pulse rifle and anything frozen
  smash: { text: 'Smashed to pulp', J: 1.6, r: 1.2, blood: 1.9, bleed: true, shatter: true, gibs: 14, spin: 7 },       // hammer
  volt: { text: 'Fried off', J: 0.7, r: 0.9, blood: 0, bleed: false, black: true, spin: 5, trail: 'volt' },            // lightning gun
  frag: { text: 'Shredded', J: 0.9, r: 2, blood: 1.5, bleed: true, gibs: 3, spin: 9, trail: 'blood' },                 // grenade
};
let lastTorn = null;   // newest loose limb or ragdoll, so a crossbow bolt can carry it off
const iceMat = new T.MeshStandardMaterial({ color: 0xa9dcf2, roughness: 0.12, metalness: 0.15, emissive: 0x1d6f9a, emissiveIntensity: 0.45 });
const frostMat = glow(new T.MeshBasicMaterial({ color: 0xa8ecff }), 1.8), shardMat = iceMat.clone(), shardGeo = new T.OctahedronGeometry(1, 0);
// Ice crystals that grow on a part when frost hits it.
function addShard(seg) {
  if (seg.shards.length > 5) return;
  const k = seg.name.slice(0, 2), wide = k === 'to' ? 0.16 : k === 'he' ? 0.08 : 0.05, y = k === 'to' ? rnd(0.1, 0.45) : k === 'he' ? rnd(0.08, 0.22) : rnd(-0.32, -0.02);
  for (let i = 0; i < 2; i++) {
    const m = new T.Mesh(shardGeo, shardMat), a = rnd(0, 6.283), l = rnd(0.05, 0.1);
    m.scale.set(0.022, l, 0.022); m.position.set(Math.cos(a) * wide, y + rnd(-0.05, 0.05), Math.sin(a) * wide * 0.8); m.quaternion.setFromUnitVectors(UP, _a.set(Math.cos(a), rnd(-0.4, 0.8), Math.sin(a)).normalize());
    seg.vis.add(m); seg.shards.push(m);
  }
}
function dropShards(seg) { for (const m of seg.shards) if (m.parent) m.parent.remove(m); seg.shards.length = 0; }

// Turn a limb (and what hangs from it) into loose bodies, in the style of the weapon.
function tear(chain, src, seg, name, dir, J, cut) {
  const C = CUTS[cut] || CUTS.shred, at = seg.vis.localToWorld(new V3(0, -0.14, 0));
  const groups = C.shatter ? chain.slice(1).map(c => [c]) : C.split ? chain.map(c => [c]) : [chain];
  const out = groups.map(g => createBody(g, src));
  if (C.shatter) {
    if (seg.hat) throwHat(seg, dir, J);
    seg.vis.traverse(o => { if (o.isMesh) parts.delete(o); });
    if (seg.vis.parent) seg.vis.parent.remove(seg.vis);
    seg.mat.dispose();
  }
  addStump(seg.host.vis, name, C); markCut(seg);
  if (C.gibs) throwGibs(at, dir, C.gibs, 2 + J * 0.6);
  if (C.ice) { throwIce(at, dir, 7, 3); burst(at, 12, dir, 2.5, 0.9, 0xd8f6ff); sfx.shatter(0.5); }
  if (C.jet) { spray(at, dir, 110, 11, 0.09); backSplat(at, dir, 8); }
  if (C.steam) for (let i = 0; i < 4; i++) smoke(at, 0.3, 0.7, 0xd8d8d8);
  for (const B of out) {
    kick(B, dir, J * C.J, C.r);
    if (C.spin) spinBody(B, C.spin);
    if (C.trail) B.fx = { kind: C.trail, t: C.trail === 'fire' ? 1.6 : C.trail === 'volt' ? 2.2 : 0.8 };
    if (C.black) blacken(B);
    if (C.g !== undefined) B.g = C.g;
    if (C.ice) iceBody(B);
    if (C.ash) ashBody(B);
    if (C.hang) { const s = STUMP[name.slice(0, 2)]; B.hang = { host: seg.host.vis, pos: new V3(s[0] * (name[2] === 'R' ? -1 : 1), s[1], s[2]), t: C.hang }; }
  }
  if (out.length) lastTorn = out[0];
  return out[0] || null;
}
function spinBody(B, s) {
  const a = B.pts[0], b = B.pts[B.pts.length - 1]; if (a === b) return;
  const ax = new V3().copy(b.p).sub(a.p).normalize(), t = new V3(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).cross(ax).normalize();
  a.p.addScaledVector(t, s * SUB); b.p.addScaledVector(t, -s * SUB); collidePt(a, false); collidePt(b, false);
}
function blacken(B) { for (const s of B.segs) { s.ref.base.multiplyScalar(0.18); s.ref.mat.color.multiplyScalar(0.18); } }
// A limb that burns away where it falls.
function ashBody(B) {
  if (B.fade) return; blacken(B); B.fade = { t: 0, dur: rnd(1.6, 2.4) }; B.pooled = true; B.hang = null; B.fx = { kind: 'fire', t: 2 };
  for (const s of B.segs) s.ref.vis.traverse(o => { if (o.isMesh) parts.delete(o); });
  wake(B);
}
// Turn a loose body to ice. It lies there a while and melts.
function iceBody(B) {
  if (B.fade) return;
  B.fade = { t: 0, dur: rnd(3, 5) }; B.pooled = true; B.hang = B.fx = null;
  for (const s of B.segs) {
    s.ref.vis.traverse(o => { if (o.isMesh) { parts.delete(o); o.material = iceMat; } });
    for (let i = emitters.length - 1; i >= 0; i--) if (emitters[i].host === s.ref.vis) emitters.splice(i, 1);
  }
  wake(B);
}
function updateBodyFx(dt) {
  for (const B of bodies.slice()) {
    if (B.hang) {
      B.hang.t -= dt; wake(B);
      if (B.hang.t <= 0 || !inScene(B.hang.host)) { B.pts[0].pin = null; B.hang = null; }
      else { B.hang.host.updateWorldMatrix(true, false); B.pts[0].pin = B.hang.host.localToWorld(B.hang.pos.clone()); }
    }
    if (B.fx && dt > 0) {
      const p = B.pts[0].p;
      if (B.fx.kind === 'fire') { if (Math.random() < 0.6) smoke(p, 0.32, 0.8, 0x3a3634); burst(p, 2, UP, 1, 0.8, 0xff8a30); }
      else if (B.fx.kind === 'volt') { if (Math.random() < 0.5) burst(p, 2, UP, 1.6, 1.2, 0xa8c8ff); if (Math.random() < dt * 9) spinBody(B, rnd(2, 4.5)); wake(B); }   // still twitching
      else spray(p, UP, 3, 0.9, 0.9);
      B.fx.t -= dt; if (B.fx.t <= 0) B.fx = null;
    }
    if (B.fade) {
      const f = B.fade; f.t += dt; const k = f.t / f.dur;
      if (k >= 1) { removeBody(B); continue; }
      const s = Math.max(0.02, 1 - Math.pow(k, 6));
      if (s < 0.995) for (const g of B.segs) if (g.kind !== 'rigid') g.ref.vis.scale.setScalar(s * B.k);
    }
  }
}

// Chunks: small solid pieces that bounce once or twice and leave a stain.
const NGIB = 80, NICE = 70, gibList = [], gibGeo = new T.IcosahedronGeometry(1, 0), boneMat = new T.MeshStandardMaterial({ color: col(0xd9c9a8), roughness: 0.6 });
let gibNext = 0;
for (let i = 0; i < NGIB + NICE; i++) { const m = new T.Object3D(); m.visible = false; m.userData = { v: new V3(), w: new V3(), t: 0, wet: false }; gibList.push(m); }
const gibSets = [copies(gibGeo, boneMat, NGIB, true), copies(gibGeo, stumpMat, NGIB, true), copies(gibGeo, iceMat.clone(), NGIB + NICE, true)];
let iceNext = 0;
function throwIce(p, dir, n, speed) {
  for (let i = 0; i < n; i++) {
    const m = gibList[NGIB + iceNext], u = m.userData; iceNext = (iceNext + 1) % NICE;
    m.position.copy(p).add(_a.set(rnd(-0.18, 0.18), rnd(-0.35, 0.35), rnd(-0.18, 0.18))); m.visible = true; u.t = rnd(3, 6); u.wet = false;
    m.scale.set(rnd(0.015, 0.05), rnd(0.02, 0.06), rnd(0.015, 0.045));
    u.v.set(dir.x * 0.6 + rnd(-0.8, 0.8), dir.y * 0.5 + rnd(0, 1.1), dir.z * 0.6 + rnd(-0.8, 0.8)).multiplyScalar(speed * rnd(0.4, 1.2)); u.w.set(rnd(-14, 14), rnd(-14, 14), rnd(-14, 14));
  }
}
function drawGibs() { gibList.forEach((m, i) => { if (m.visible || m.userData.shown) sync(gibSets[i >= NGIB ? 2 : i % 5 ? 1 : 0], i, m); m.userData.shown = m.visible; }); }
function throwGibs(p, dir, n, speed) {
  for (let i = 0; i < n; i++) {
    const m = gibList[gibNext], u = m.userData, bone = gibNext % 5 === 0; gibNext = (gibNext + 1) % NGIB;
    m.position.copy(p).add(_a.set(rnd(-0.07, 0.07), rnd(-0.12, 0.12), rnd(-0.07, 0.07))); m.visible = true; u.t = rnd(7, 11); u.wet = true;
    if (bone) m.scale.set(0.012, rnd(0.04, 0.075), 0.012); else m.scale.set(rnd(0.02, 0.045), rnd(0.018, 0.035), rnd(0.02, 0.045));
    u.v.set(dir.x + rnd(-0.7, 0.7), dir.y + rnd(-0.1, 1), dir.z + rnd(-0.7, 0.7)).multiplyScalar(speed * rnd(0.5, 1.2)); u.w.set(rnd(-14, 14), rnd(-14, 14), rnd(-14, 14));
  }
}
function updateGibs(dt) {
  for (const m of gibList) if (m.visible) {
    const u = m.userData, p = m.position; u.t -= dt; if (u.t <= 0) { m.visible = false; continue; }
    if (u.v.lengthSq() < 1e-4) continue;
    const g0 = groundAt(p, 0.02, p.y);
    u.v.y -= 9.8 * dt; p.addScaledVector(u.v, dt); m.rotation.x += u.w.x * dt; m.rotation.y += u.w.y * dt; m.rotation.z += u.w.z * dt;
    if (Math.abs(p.x) > HX - 0.03) { p.x = clamp(p.x, -HX + 0.03, HX - 0.03); u.v.x *= -0.3; }
    if (Math.abs(p.z) > HZ - 0.03) { p.z = clamp(p.z, -HZ + 0.03, HZ - 0.03); u.v.z *= -0.3; }
    if (p.y < g0 + 0.02) {
      p.y = g0 + 0.02; if (u.wet) { u.wet = false; splat(p.x, g0, p.z, 'y', rnd(0.2, 0.45)); }
      if (u.v.y > -0.8) { u.v.set(0, 0, 0); continue; }
      u.v.y *= -0.28; u.v.x *= 0.55; u.v.z *= 0.55; u.w.multiplyScalar(0.5);
    }
  }
}

// Hats that were shot off: they tumble through the air, land on their brim, roll in a curve and fall over.
const hats = [];
function throwHat(seg, dir, J) {
  const { hook: g, hold, r, iron } = seg.hat; seg.hat = null; for (const m of hold.children.slice()) if (m.userData.ref) { parts.delete(m); hold.remove(m); }
  g.updateWorldMatrix(true, false); scene.attach(g); const f = Math.min(5, 2.2 + J * 0.25), pt = { p: g.position, q: g.position.clone(), r: 0.06, c: false };
  hats.push({ g, pt, r: r * g.scale.x, iron, v: new V3(dir.x * f + rnd(-0.8, 0.8), rnd(2.6, 3.8), dir.z * f + rnd(-0.8, 0.8)), axis: new V3(rnd(-1, 1), rnd(-0.4, 0.4), rnd(-1, 1)).normalize(), spin: rnd(6, 12), roll: 0, dur: 0, n: 0, head: 0, ang: 0, t: 0, s: g.scale.x });
  if (iron) sfx.ping(); if (hats.length > 14) scene.remove(hats.shift().g);
}
function updateHats(dt) {
  if (dt <= 0) return;
  for (const h of hats.slice()) {
    const p = h.pt.p, x = p.x, z = p.z; h.t += dt; if (h.t > 25) { const k = 1 - (h.t - 25) * 2; if (k <= 0) { scene.remove(h.g); hats.splice(hats.indexOf(h), 1); continue; } h.g.scale.setScalar(h.s * k); }
    if (h.done) continue;
    if (!h.dur) {
      h.v.y -= 9.8 * dt; p.addScaledVector(h.v, dt); h.g.quaternion.premultiply(_q.setFromAxisAngle(h.axis, h.spin * dt)); const nx = p.x, nz = p.z; h.pt.c = false; collidePt(h.pt, false);
      if (Math.abs(p.x - nx) > 1e-5) h.v.x *= -0.4; if (Math.abs(p.z - nz) > 1e-5) h.v.z *= -0.4;
      if (h.pt.c && h.v.y < 0) {
        if (h.n++ < 1 && h.v.y < -2) { h.v.y *= -0.35; h.v.x *= 0.8; h.v.z *= 0.8; if (h.iron) sfx.ping(); }
        else { h.dur = rnd(2, 3.4); h.speed = clamp(Math.hypot(h.v.x, h.v.z), 1.7, 3.6); h.head = Math.atan2(h.v.x, h.v.z); h.curl = pick([-1, 1]) * rnd(0.5, 1.3); }
      }
    } else {
      h.roll += dt; const u = Math.min(1, h.roll / h.dur), v = h.speed * (1 - u), e = sstep(0.55, 1, u), lean = Math.min(1.5708, 0.12 + 1.4508 * e + 0.16 * Math.sin(h.roll * 17) * e * (1 - u) * 3);
      h.head += h.curl * (1 + 4 * u) * dt; h.ang += v / h.r * dt; p.x += Math.sin(h.head) * v * dt; p.z += Math.cos(h.head) * v * dt;
      const nx = p.x, nz = p.z; collidePt(h.pt, false); if (Math.hypot(p.x - nx, p.z - nz) > 1e-5 && v > 0.2) { h.head += Math.PI + h.curl * 0.4; p.x = x; p.z = z; }
      const g = groundAt(p, 0.02, p.y); if (p.y - g > h.r + 0.25) { h.dur = 0; h.roll = 0; h.v.set(Math.sin(h.head) * v, 0, Math.cos(h.head) * v); continue; }   // over an edge
      p.y += (g + 0.015 + h.r * Math.cos(lean) - p.y) * damp(18, dt);
      _a.set(Math.cos(h.head) * Math.cos(lean), Math.sin(lean), -Math.sin(h.head) * Math.cos(lean)); h.g.quaternion.slerp(_q.setFromUnitVectors(UP, _a).multiply(_hq.setFromAxisAngle(UP, h.ang)), damp(16, dt));
      if (u >= 1 && h.roll > h.dur + 0.4) h.done = true;
    }
  }
}
const _hq = new T.Quaternion();

const smokes = []; let smokeNext = 0;
for (let i = 0; i < 90; i++) { const m = new T.Sprite(new T.SpriteMaterial({ map: mistTex, transparent: true, depthWrite: false })); m.visible = false; m.userData = { t: 0, dur: 1, s: 1, v: new V3() }; scene.add(m); smokes.push(m); }
function smoke(p, size, dur, hex) {
  const m = smokes[smokeNext], u = m.userData; smokeNext = (smokeNext + 1) % smokes.length;
  m.position.copy(p); m.visible = true; m.material.color.setHex(hex); m.material.rotation = Math.random() * 6.28; u.t = 0; u.dur = dur * rnd(0.8, 1.2); u.s = size; u.v.set(rnd(-0.2, 0.2), rnd(0.2, 0.6), rnd(-0.2, 0.2));
}
function updateSmoke(dt) {
  for (const m of smokes) if (m.visible) {
    const u = m.userData; u.t += dt; const k = u.t / u.dur; if (k >= 1) { m.visible = false; continue; }
    m.position.addScaledVector(u.v, dt); m.scale.setScalar(u.s * (0.5 + 1.3 * k)); m.material.opacity = 0.5 * (1 - k);
  }
}

/* ---------- skeleton view (B): the physics points and the posed joints ---------- */
const DBG_MAX = 1500, dbgPos = new Float32Array(DBG_MAX * 6), dbgCol = new Float32Array(DBG_MAX * 6);
const dbgGeo = new T.BufferGeometry();
dbgGeo.setAttribute('position', new T.BufferAttribute(dbgPos, 3)); dbgGeo.setAttribute('color', new T.BufferAttribute(dbgCol, 3));
const dbg = new T.LineSegments(dbgGeo, new T.LineBasicMaterial({ vertexColors: true, depthTest: false, transparent: true }));
dbg.frustumCulled = false; dbg.renderOrder = 999; dbg.visible = false; scene.add(dbg);
let dbgN = 0;
function dbgLine(a, b, r, g, bl) {
  if (dbgN >= DBG_MAX) return;
  const i = dbgN * 6;
  dbgPos[i] = a.x; dbgPos[i + 1] = a.y; dbgPos[i + 2] = a.z; dbgPos[i + 3] = b.x; dbgPos[i + 4] = b.y; dbgPos[i + 5] = b.z;
  dbgCol[i] = dbgCol[i + 3] = r; dbgCol[i + 1] = dbgCol[i + 4] = g; dbgCol[i + 2] = dbgCol[i + 5] = bl;
  dbgN++;
}
const BONES = [['torso', 'shL', 'shR'], ['torso', 'hipL', 'hipR'], ['torso', 'shL', 'hipL'], ['torso', 'shR', 'hipR'], ['head', 'h0', 'h1'],
  ['uaL', 'shL', 'elL'], ['faL', 'elL', 'haL'], ['uaR', 'shR', 'elR'], ['faR', 'elR', 'haR'], ['thL', 'hipL', 'knL'], ['snL', 'knL', 'ftL'], ['thR', 'hipR', 'knR'], ['snR', 'knR', 'ftR']];
function updateDebug() {
  dbg.visible = S.debug; if (!S.debug) return;
  dbgN = 0;
  for (const B of bodies) for (const s of B.sticks) { if (s.mode === 1) dbgLine(s.a.p, s.b.p, 0.2, 0.55, 0.62); else if (B.asleep) dbgLine(s.a.p, s.b.p, 0.6, 0.6, 0.6); else dbgLine(s.a.p, s.b.p, 1, 0.5, 0.1); }
  for (const b of bots) for (const [seg, j0, j1] of BONES) if (b.segs[seg].on) dbgLine(b.jp(j0), b.jp(j1), 0.5, 1, 0.55);
  dbgGeo.setDrawRange(0, dbgN * 2);
  dbgGeo.attributes.position.needsUpdate = true; dbgGeo.attributes.color.needsUpdate = true;
}

/* ---------- sound: short synthesized effects, no files ---------- */
let thud = 0, hitMute = 0;
const sfx = (() => {
  let ac = null, out = null, noise = null;
  const ok = () => ac && !S.mute && ac.state === 'running';
  function init() {
    if (ac) { if (ac.state === 'suspended') ac.resume().catch(() => {}); return; }
    try {
      const AC = window.AudioContext || window.webkitAudioContext; if (!AC) return;
      ac = new AC(); out = ac.createGain(); out.gain.value = 0.28; out.connect(ac.destination);
      const n = ac.sampleRate; noise = ac.createBuffer(1, n, n);
      const d = noise.getChannelData(0); for (let i = 0; i < n; i++) d[i] = Math.random() * 2 - 1;
      if (ac.state === 'suspended') ac.resume().catch(() => {});
    } catch (e) { ac = null; }
  }
  function nz(dur, freq, q, gain, type) {
    const s = ac.createBufferSource(); s.buffer = noise;
    const f = ac.createBiquadFilter(); f.type = type || 'lowpass'; f.frequency.value = freq; f.Q.value = q;
    const g = ac.createGain(), t = ac.currentTime;
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    s.connect(f); f.connect(g); g.connect(out); s.start(t, Math.random() * 0.5, dur + 0.05);
  }
  function tone(type, f0, f1, dur, gain) {
    const o = ac.createOscillator(); o.type = type;
    const g = ac.createGain(), t = ac.currentTime;
    o.frequency.setValueAtTime(f0, t); o.frequency.exponentialRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(gain, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(out); o.start(t); o.stop(t + dur + 0.02);
  }
  // A rough human voice: a buzzing source through two vowel formants.
  function voice(f0, f1, dur, gain) {
    const t = ac.currentTime, o = ac.createOscillator(), g = ac.createGain(); o.type = 'sawtooth';
    o.frequency.setValueAtTime(f0, t); o.frequency.linearRampToValueAtTime(f0 * 1.12, t + dur * 0.2); o.frequency.linearRampToValueAtTime(f1, t + dur);
    g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(gain, t + 0.03); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    for (const [f, q] of [[rnd(620, 780), 5], [rnd(1050, 1250), 7]]) { const b = ac.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; o.connect(b); b.connect(g); }
    g.connect(out); o.start(t); o.stop(t + dur + 0.02); nz(dur * 0.7, 1300, 2, gain * 0.12, 'bandpass');
  }
  // The flamethrower is one steady roar that swells, flutters and dies away: hold() keeps it burning for a moment longer.
  let roar = null, roarEnd = 0;
  function flameOn(k) {
    const t = ac.currentTime;
    if (!roar) {
      roar = ac.createGain(); roar.gain.value = 0.0001; roar.connect(out);
      const loop = (rate, type, freq, q, gain, wob, hz) => {
        const n = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); n.buffer = noise; n.loop = true; n.playbackRate.value = rate; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.value = gain; n.connect(f); f.connect(g); g.connect(roar); n.start(t, Math.random() * 0.9);
        const o = ac.createOscillator(), d = ac.createGain(); o.frequency.value = hz; d.gain.value = gain * wob; o.connect(d); d.connect(g.gain); o.start(t);
      };
      loop(0.35, 'lowpass', 210, 0.8, 2.6, 0.3, 7.3);      // the deep rumble
      loop(0.7, 'bandpass', 520, 0.5, 1.1, 0.35, 11);      // the body of the fire, fluttering
      loop(1, 'bandpass', 2600, 0.4, 0.05, 0.2, 3.1);      // gas hissing out of the nozzle
    }
    if (t > roarEnd + 0.12) {   // lighting it: a soft whoomp, no crack
      const n = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain(); n.buffer = noise; f.type = 'lowpass'; f.frequency.setValueAtTime(160, t); f.frequency.exponentialRampToValueAtTime(1100, t + 0.16); f.frequency.exponentialRampToValueAtTime(260, t + 0.5);
      g.gain.setValueAtTime(0.001, t); g.gain.linearRampToValueAtTime(1.3 * k, t + 0.1); g.gain.exponentialRampToValueAtTime(0.001, t + 0.5); n.connect(f); f.connect(g); g.connect(out); n.start(t, Math.random() * 0.4, 0.55);
    }
    roarEnd = t + 0.16; const v = roar.gain; v.cancelScheduledValues(t); v.setTargetAtTime(k, t, 0.05); v.setTargetAtTime(0.0001, roarEnd, 0.11);
    if (Math.random() < 0.22) nz(0.03, rnd(900, 2200), 3, 0.35 * k, 'bandpass');   // crackle
  }
  const safe = fn => (...a) => { if (!ok()) return; try { fn(...a); } catch (e) { /* sound is optional */ } };
  return {
    init,
    flames: safe(d => { if (d < 34) flameOn(clamp(0.55 - d / 60, 0.04, 0.45)); }),
    whir: safe(u => { tone('sawtooth', 60 + 150 * u, 62 + 150 * u, 0.11, 0.07 * u + 0.02); nz(0.1, 900 + 1500 * u, 2, 0.08 * u, 'bandpass'); }),
    shot: safe(i => {
      if (i === 8) { tone('sawtooth', 1500, 420, 0.3, 0.2); nz(0.1, 3000, 1.5, 0.7, 'bandpass'); tone('sine', 160, 60, 0.14, 0.7); return; }
      if (i === 9) { flameOn(0.55); return; }
      if (i === 11) { nz(0.12, 1400, 0.8, 0.8, 'bandpass'); tone('triangle', 420, 90, 0.16, 0.7); nz(0.35, 3200, 4, 0.25, 'bandpass'); return; }
      if (i === 12) { tone('sine', rnd(1500, 1650), 520, 0.1, 0.22); tone('triangle', 330, 240, 0.1, 0.16); return; }
      if (i === 13) { nz(0.09, rnd(3000, 5200), 1.2, 0.5, 'bandpass'); tone('sawtooth', rnd(85, 125), 70, 0.09, 0.3); return; }
      if (i === 7) { nz(0.09, 2300, 0.7, 0.75); tone('square', 115, 48, 0.07, 0.3); return; }
      if (i === 0) { nz(0.14, 2600, 0.6, 0.7); tone('triangle', 220, 60, 0.1, 0.5); }
      else if (i === 1) { nz(0.1, 3400, 0.6, 0.5); tone('square', 170, 70, 0.07, 0.22); }
      else if (i === 2) { nz(0.32, 1500, 0.5, 1); tone('sine', 120, 38, 0.22, 0.9); }
      else if (i === 3) { nz(0.7, 1900, 0.4, 1.2); nz(0.08, 5200, 0.6, 0.6); tone('sine', 150, 30, 0.35, 1); }
      else if (i === 4) { nz(0.7, 900, 0.5, 1); nz(0.35, 2600, 0.8, 0.5, 'bandpass'); tone('sine', 90, 45, 0.3, 0.8); }
      else if (i === 5) { tone('triangle', 260, 70, 0.16, 0.7); nz(0.07, 2200, 1.5, 0.7, 'bandpass'); }
      else { tone('sine', rnd(1150, 1350), 420, 0.1, 0.28); nz(0.07, 5200, 1.2, 0.35, 'bandpass'); tone('sine', 190, 60, 0.09, 0.5); }
    }),
    smash: safe(() => { tone('sine', 150, 34, 0.3, 1.1); nz(0.16, 520, 0.8, 1); nz(0.06, 2600, 1.2, 0.5, 'bandpass'); tone('square', 310, 190, 0.07, 0.14); }),
    squish: safe(() => { nz(0.2, 480, 2.4, 1, 'bandpass'); nz(0.12, 1500, 2, 0.5, 'bandpass'); tone('sine', 420, 70, 0.16, 0.5); }),
    squeak: safe(() => { tone('sine', 900, 2100, 0.14, 0.3); tone('sine', 1900, 1500, 0.2, 0.12); }),
    hit: safe(() => { if (real < hitMute) return; hitMute = real + 0.04; nz(0.09, rnd(500, 800), 1.4, 0.75, 'bandpass'); tone('sine', rnd(150, 190), 60, 0.08, 0.4); }),
    head: safe(() => { tone('triangle', 1500, 900, 0.09, 0.3); nz(0.12, 700, 1, 0.8, 'bandpass'); }),
    sever: safe(() => { nz(0.26, 620, 1.6, 0.9, 'bandpass'); nz(0.1, 2400, 1, 0.25, 'bandpass'); tone('sine', 140, 45, 0.2, 0.4); }),
    grunt: safe(p => voice(p * 135, p * 95, 0.2, 0.7)),
    scream: safe(p => voice(p * 230, p * 120, 0.55, 0.9)),
    yell: safe(p => voice(p * 150, p * 260, 0.5, 0.9)),
    swing: safe(() => nz(0.16, 900, 0.8, 0.25, 'bandpass')),
    enemyShot: safe(d => { const g = clamp(1.1 - d * 0.05, 0.35, 1); nz(0.16, 1900, 0.6, 0.55 * g); tone('triangle', 180, 55, 0.1, 0.4 * g); }),
    hurt: safe(() => { nz(0.14, 420, 1, 0.9); tone('sine', 110, 50, 0.16, 0.7); }),
    jam: safe(() => { tone('square', 140, 90, 0.12, 0.3); nz(0.08, 1800, 2, 0.4, 'bandpass'); }),
    boom: safe(() => { nz(0.9, 700, 0.4, 1.6); nz(0.12, 3500, 0.5, 0.8); tone('sine', 110, 24, 0.7, 1.4); }),
    ball: safe(() => { tone('sine', 90, 420, 0.4, 0.8); tone('sawtooth', 700, 120, 0.3, 0.25); nz(0.3, 1600, 1, 0.5, 'bandpass'); }),
    freeze: safe(() => { nz(0.35, 6000, 2, 0.4, 'bandpass'); tone('sine', 700, 2100, 0.25, 0.16); tone('triangle', 1900, 1500, 0.4, 0.1); }),
    shatter: safe((g = 1) => { nz(0.3, 5200, 0.8, 0.8 * g, 'highpass'); for (let i = 0; i < 4; i++) tone('triangle', rnd(1800, 4200), rnd(1200, 2400), rnd(0.08, 0.3), 0.12 * g); }),
    blink: safe(g => { nz(0.3, 2400, 0.7, 0.55 * g, 'bandpass'); tone('sine', 900, 140, 0.22, 0.5 * g); setTimeout(() => tone('sine', 160, 980, 0.2, 0.4 * g), 520); }),
    zap: safe(() => { nz(0.22, 3800, 1.5, 0.7, 'bandpass'); tone('sawtooth', 90, 60, 0.2, 0.35); tone('square', 1400, 300, 0.08, 0.15); }),
    ignite: safe(() => { nz(0.5, 900, 0.7, 0.6, 'bandpass'); nz(0.3, 300, 0.5, 0.5); }),
    thunk: safe(() => { nz(0.09, 900, 1.2, 0.9, 'bandpass'); tone('triangle', 210, 70, 0.12, 0.6); }),
    ping: safe(() => { tone('triangle', rnd(1500, 2100), 800, 0.12, 0.16); nz(0.04, 3800, 2, 0.25, 'bandpass'); }),
    pad: safe(g => { tone('sine', 160, 620, 0.28, 0.7 * g); nz(0.25, 1400, 0.8, 0.5 * g, 'bandpass'); }),
    leap: safe(() => { nz(0.28, 1100, 0.7, 0.6, 'bandpass'); tone('sine', 220, 90, 0.2, 0.4); }),
    beep: safe(() => tone('square', 1250, 1240, 0.05, 0.08)),
    click: safe(() => nz(0.03, 3200, 2, 0.4, 'bandpass')),
    call: safe(n => { tone('sine', 95, 32, 0.7, 1.3); nz(0.5, 260, 0.8, 0.9); tone('sawtooth', 82 + n * 9, 78 + n * 9, 0.55, 0.16); tone('sawtooth', 123 + n * 13, 117 + n * 13, 0.55, 0.12); }),
    good: safe(() => { tone('sine', 520, 540, 0.14, 0.25); setTimeout(() => tone('sine', 780, 790, 0.22, 0.25), 110); }),
    shock: safe(() => { tone('sine', 90, 28, 0.5, 1); nz(0.4, 500, 0.6, 0.5); }),
    thud: safe(v => { tone('sine', 85, 40, 0.12, clamp(v * 9, 0.1, 0.6)); }),
  };
})();

/* ---------- weapons ---------- */
// tip: shown under the weapon's name. chill: how much of a freeze one hit is worth.
// spread: from the hip, ads: zoomed in. fov: zoomed field of view. gib: strong enough to take a limb off.
// cut: how it takes limbs off (see CUTS). shot: fires something that flies (see SHOT). stock: scarce ammo it loads from. alt: right click fires instead of zooming. spray: a cone of fire. melee: swung. arc: lightning. shrink: how much smaller one hit makes them.
// pierce: how many people one bullet can pass through. sight: height of the sights above the gun's origin.
const BASE_FOV = 82, HAMMER = 10;
const WEAPONS = [
  { name: 'Pistol', tip: 'Headshots ricochet to the next raider', dmg: 34, J: 4.2, fl: 3, pellets: 1, spread: 0.008, ads: 0.001, fov: 54, delay: 0.16, auto: false, kick: 0.03, back: 0.05, mag: 15, reload: 0.9, shake: 0.18, pierce: 1, blood: 9, sight: 0.056, cut: 'drop' },
  { name: 'Rifle', tip: 'Hold fire: a hot barrel sets raiders alight', dmg: 20, J: 3, fl: 1.8, pellets: 1, spread: 0.018, ads: 0.004, fov: 42, delay: 0.095, auto: true, kick: 0.014, back: 0.03, mag: 36, reload: 1.4, shake: 0.12, pierce: 1, blood: 7, sight: 0.072, cut: 'shred' },
  { name: 'Shotgun', tip: 'Blast them into walls. In the air it pushes you back', dmg: 21, J: 3.4, fl: 1.3, pellets: 9, spread: 0.048, ads: 0.03, fov: 58, delay: 0.7, auto: false, kick: 0.085, back: 0.11, mag: 8, reload: 1.7, shake: 0.6, pierce: 1, blood: 5, gib: true, sight: 0.056, cut: 'burst' },
  { name: 'Sniper', tip: 'Goes through a crowd and staggers near misses', dmg: 150, J: 9, fl: 4.5, pellets: 1, spread: 0.05, ads: 0, fov: 15, delay: 1.25, auto: false, kick: 0.07, back: 0.13, mag: 6, reload: 2, shake: 0.65, pierce: 4, blood: 26, gib: true, scope: true, sight: 0.075, cut: 'launch' },
  { name: 'Rocket launcher', tip: 'Rockets follow the red dot and leave fire behind', dmg: 240, J: 8, fl: 4, pellets: 1, spread: 0.004, ads: 0, fov: 64, delay: 0.9, auto: false, kick: 0.09, back: 0.14, mag: 2, reload: 1.9, shake: 0.7, pierce: 1, blood: 0, gib: true, sight: 0.1, cut: 'char', shot: 'rocket', stock: 'rocket' },
  { name: 'Crossbow', tip: 'Lightning jumps from the bolt to raiders nearby', dmg: 130, J: 4, fl: 4, pellets: 1, spread: 0.006, ads: 0, fov: 24, delay: 0.8, auto: false, kick: 0.035, back: 0.07, mag: 4, reload: 1.8, shake: 0.25, pierce: 1, blood: 14, gib: true, scope: true, sight: 0.09, cut: 'pin', shot: 'bolt', stock: 'bolt' },
  { name: 'Pulse rifle', tip: 'Frost slows, then freezes. Shatter them', dmg: 14, chill: 0.23, J: 1.6, fl: 0.8, pellets: 1, spread: 0.016, ads: 0.016, fov: 82, delay: 0.1, auto: true, kick: 0.021, back: 0.045, mag: 30, reload: 1.5, shake: 0.2, pierce: 1, blood: 3, gib: true, sight: 0.07, cut: 'ice', shot: 'pulse', alt: 'ball', tint: 0xbdeeff },
  { name: 'Machine gun', tip: 'Barrels spin up, then nothing gets near you. Heavy to carry', dmg: 21, J: 3.4, fl: 2.2, pellets: 1, spread: 0.03, ads: 0.016, fov: 62, delay: 0.05, auto: true, kick: 0.008, back: 0.035, mag: 150, reload: 4.2, shake: 0.16, pierce: 2, blood: 8, gib: true, sight: 0.1, cut: 'saw' },
  { name: 'Saw launcher', tip: 'Takes off arms and legs. Aim high or low. Collect the blades again', dmg: 115, J: 5, fl: 3, pellets: 1, spread: 0.004, ads: 0, fov: 56, delay: 0.95, auto: false, kick: 0.05, back: 0.1, mag: 3, reload: 2, shake: 0.35, pierce: 1, blood: 16, gib: true, sight: 0.1, cut: 'slice', shot: 'blade', stock: 'blade' },
  { name: 'Flamethrower', tip: 'Short reach. Everyone in the flames burns, and fire spreads', dmg: 11, J: 0.5, fl: 0.3, pellets: 1, spread: 0, ads: 0, fov: 70, delay: 0.08, auto: true, kick: 0.002, back: 0.012, mag: 120, reload: 2.2, shake: 0.06, pierce: 1, blood: 0, gib: true, sight: 0.1, cut: 'ash', spray: true },
  { name: 'Hammer', tip: 'Never runs out. Jump and swing to slam the ground', dmg: 120, J: 13, fl: 5, pellets: 1, spread: 0, ads: 0, fov: BASE_FOV, delay: 0.7, auto: true, kick: 0, back: 0, mag: 1, reload: 0.1, shake: 0, pierce: 1, blood: 22, gib: true, sight: 0.14, cut: 'smash', melee: true },
  { name: 'Harpoon gun', tip: 'Reels people in. Stuck in a wall, it pulls you there', dmg: 45, J: 2, fl: 3, pellets: 1, spread: 0.002, ads: 0, fov: 50, delay: 0.5, auto: false, kick: 0.04, back: 0.09, mag: 1, reload: 0.9, shake: 0.25, pierce: 1, blood: 14, sight: 0.09, cut: 'drop', shot: 'spear' },
  { name: 'Shrink ray', tip: 'Shrink them, then run over them', dmg: 3, J: 0.2, fl: 0.2, pellets: 1, spread: 0, ads: 0, fov: 60, delay: 0.09, auto: true, kick: 0.002, back: 0.012, mag: 45, reload: 1.8, shake: 0.05, pierce: 1, blood: 0, sight: 0.1, cut: 'drop', shrink: 0.1, tint: 0x9dff5a },
  { name: 'Lightning gun', tip: 'Hold it on someone and it jumps to everyone near', dmg: 11, J: 0.4, fl: 1, pellets: 1, spread: 0, ads: 0, fov: 64, delay: 0.07, auto: true, kick: 0.003, back: 0.015, mag: 70, reload: 2.1, shake: 0.08, pierce: 1, blood: 0, gib: true, sight: 0.1, cut: 'volt', arc: true, tint: 0x9fc4ff },
];
const ammo = WEAPONS.map(w => w.mag), hotMag = WEAPONS.map(() => false);   // hotMag: magazine loaded with a perfect reload
const lvl = k => G.perks[k] || 0;
// Waves start with the pistol, the rifle and the hammer. The waves after that bring the rest, which have to be picked up. ARRIVES: the wave each gun comes with.
const ARRIVES = [1, 1, 2, 3, 4, 5, 6, 3, 4, 5, 1, 2, 5, 6], LAST_GUN = Math.max(...ARRIVES);
const owned = WEAPONS.map((_, i) => ARRIVES[i] === 1), wavesFor = i => ARRIVES[i], has = i => owned[i] || S.mode === 'practice';
const usable = k => k === 'nade' || WEAPONS.some((w, i) => has(i) && (w.stock === k || w.alt === k));
const magOf = i => Math.round(WEAPONS[i].mag * (1 + 0.4 * lvl('mag')));
// Timed reload: press R again inside this part of the bar. A miss jams the gun for a moment.
const SWEET = [0.42, 0.62], HOT_DMG = 1.4;
let reloadDur = 1, reloadTry = '';
const gunRoot = new T.Group(); gunScene.add(gunRoot);
gunScene.add(new T.HemisphereLight(0xffffff, 0x30343a, 0.78));
{ const l = new T.DirectionalLight(0xffffff, 0.42); l.position.set(-1, 2, 1); gunScene.add(l); }
const gMetal = new T.MeshStandardMaterial({ color: 0x2b2f35, roughness: 0.45, metalness: 0.6 });
const gSteel = new T.MeshStandardMaterial({ color: 0x4b5058, roughness: 0.5, metalness: 0.5 });
const hotSteel = gSteel.clone(); hotSteel.emissive.setHex(0xff4a10); hotSteel.emissiveIntensity = 0;   // the rifle's barrel
const gGrip = new T.MeshStandardMaterial({ color: 0x1a1c20, roughness: 0.9 });
const gHi = new T.MeshStandardMaterial({ color: 0xff6a13, roughness: 0.6 });
const gSand = new T.MeshStandardMaterial({ color: 0x8f8572, roughness: 0.8 });
function gp(g, w, h, d, mat, x, y, z, rx) { const m = new T.Mesh(geoBox, mat); m.scale.set(w, h, d); m.position.set(x, y, z); if (rx) m.rotation.x = rx; g.add(m); return m; }
function mkGun(build, mz) {
  const g = new T.Group(); build(g);
  const m = new T.Object3D(); m.position.set(0, 0.01, mz); g.add(m); g.userData.muzzle = m; g.visible = false; gunRoot.add(g); return g;
}
// Frost that grows on the gun while your hands are frozen.
const handIce = new T.Group(); handIce.visible = false; gunRoot.add(handIce);
for (let i = 0; i < 16; i++) { const m = new T.Mesh(shardGeo, shardMat), a = i * 2.4, l = 0.018 + (i % 4) * 0.007; m.scale.set(0.008, l, 0.008); m.position.set(Math.cos(a) * 0.036, Math.sin(a) * 0.034 - 0.01, 0.1 - i * 0.022); m.quaternion.setFromUnitVectors(UP, _a.set(Math.cos(a), Math.sin(a), 0.3).normalize()); handIce.add(m); }
// A circular saw blade lying flat: a steel plate with slots and a hole, and a ring of slanted teeth.
const TEETH = 14, gBlade = new T.MeshStandardMaterial({ color: 0xb9c2ca, roughness: 0.35, metalness: 0.25 });
const flatGeo = (shape, h) => { const g = new T.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments: 20 }); g.translate(0, 0, -h / 2); g.rotateX(Math.PI / 2); return g; };
const holeAt = (x, y, r) => { const p = new T.Path(); p.absarc(x, y, r, 0, 6.2832, true); return p; };
const plateGeo = (() => { const p = new T.Shape(); p.absarc(0, 0, 0.8, 0, 6.2832, false); p.holes.push(holeAt(0, 0, 0.11)); for (let i = 0; i < 5; i++) { const a = i / 5 * 6.2832; p.holes.push(holeAt(Math.cos(a) * 0.5, Math.sin(a) * 0.5, 0.11)); } return flatGeo(p, 0.05); })();
const teethGeo = (() => { const p = new T.Shape(), st = 6.2832 / TEETH, at = (r, a, f) => p[f](Math.cos(a) * r, Math.sin(a) * r); at(0.78, 0, 'moveTo'); for (let i = 0; i < TEETH; i++) { const a = i * st; at(0.84, a + st * 0.35, 'lineTo'); at(1.04, a + st * 0.92, 'lineTo'); at(0.78, a + st, 'lineTo'); } p.holes.push(holeAt(0, 0, 0.7)); return flatGeo(p, 0.08); })();
function bladeMesh(r, rim) {
  const g = new T.Group(), hub = new T.Mesh(geoCyl, gMetal); hub.scale.set(0.24, 0.12, 0.24); g.add(new T.Mesh(plateGeo, gBlade), new T.Mesh(teethGeo, rim), hub); g.scale.setScalar(r); return g;
}
// The harpoon, pointing along +Z.
const spearMesh = l => { const g = new T.Group(), bar = new T.Mesh(geoCyl, gSteel), tip = new T.Mesh(geoCone, gHi); bar.scale.set(0.011, l, 0.011); bar.rotation.x = tip.rotation.x = Math.PI / 2; tip.scale.set(0.032, 0.12, 0.032); tip.position.z = l / 2 + 0.05; g.add(bar, tip); for (const x of [-1, 1]) { const b = gp(g, 0.01, 0.01, 0.09, gHi, x * 0.03, 0, l / 2 - 0.01); b.rotation.y = -x * 0.6; } return g; };
const guns = [
  mkGun(g => { gp(g, 0.042, 0.052, 0.22, gMetal, 0, 0.012, -0.1); gp(g, 0.036, 0.03, 0.15, gSteel, 0, -0.028, -0.08); gp(g, 0.04, 0.12, 0.055, gGrip, 0, -0.085, 0, -0.22); gp(g, 0.012, 0.012, 0.012, gHi, 0, 0.044, -0.2); gp(g, 0.02, 0.012, 0.012, gSteel, 0, 0.044, -0.005); }, -0.22),
  mkGun(g => {
    gp(g, 0.052, 0.075, 0.34, gMetal, 0, 0, -0.1); gp(g, 0.046, 0.05, 0.22, gSand, 0, -0.004, -0.36);
    const b = new T.Mesh(geoCyl, hotSteel); b.scale.set(0.013, 0.2, 0.013); b.rotation.x = Math.PI / 2; b.position.set(0, 0.005, -0.55); g.add(b);
    gp(g, 0.044, 0.065, 0.1, gGrip, 0, -0.01, 0.11); gp(g, 0.034, 0.14, 0.06, gSteel, 0, -0.1, -0.12, 0.18); gp(g, 0.036, 0.1, 0.045, gGrip, 0, -0.08, 0.03, -0.3);
    gp(g, 0.014, 0.03, 0.05, gSteel, 0, 0.052, -0.02); gp(g, 0.012, 0.03, 0.012, gHi, 0, 0.045, -0.44);
  }, -0.65),
  mkGun(g => {
    gp(g, 0.05, 0.045, 0.62, gMetal, 0, 0.012, -0.26); gp(g, 0.04, 0.036, 0.5, gSteel, 0, -0.03, -0.24);
    g.userData.pump = gp(g, 0.06, 0.052, 0.16, gSand, 0, -0.034, -0.32);
    gp(g, 0.05, 0.075, 0.12, gSand, 0, -0.016, 0.1); gp(g, 0.04, 0.1, 0.05, gGrip, 0, -0.08, 0.02, -0.35); gp(g, 0.012, 0.014, 0.012, gHi, 0, 0.042, -0.55);
  }, -0.58),
  mkGun(g => {
    const tube = (r, l, m, y, z) => { const b = new T.Mesh(geoCyl, m); b.scale.set(r, l, r); b.rotation.x = Math.PI / 2; b.position.set(0, y, z); g.add(b); return b; };
    gp(g, 0.05, 0.06, 0.46, gSand, 0, -0.012, -0.16); gp(g, 0.036, 0.034, 0.26, gMetal, 0, 0.022, -0.06); gp(g, 0.046, 0.085, 0.14, gSand, 0, -0.022, 0.12);
    gp(g, 0.038, 0.1, 0.05, gGrip, 0, -0.085, 0.03, -0.3); gp(g, 0.034, 0.07, 0.08, gSteel, 0, -0.07, -0.1);
    tube(0.012, 0.52, gSteel, 0.02, -0.58); tube(0.019, 0.07, gMetal, 0.02, -0.83);
    tube(0.019, 0.22, gMetal, 0.075, -0.07); tube(0.027, 0.07, gMetal, 0.075, -0.2); tube(0.024, 0.05, gMetal, 0.075, 0.05);
    gp(g, 0.018, 0.03, 0.02, gSteel, 0, 0.05, -0.14); gp(g, 0.018, 0.03, 0.02, gSteel, 0, 0.05, 0); gp(g, 0.022, 0.018, 0.03, gHi, 0, 0.1, -0.07);
    g.userData.bolt = gp(g, 0.05, 0.014, 0.016, gSteel, 0.04, 0.025, 0.02);
  }, -0.87),
  mkGun(g => {   // rocket launcher
    const tube = (r, l, m, y, z) => { const b = new T.Mesh(geoCyl, m); b.scale.set(r, l, r); b.rotation.x = Math.PI / 2; b.position.set(0, y, z); g.add(b); return b; };
    tube(0.058, 0.74, gSand, 0.01, -0.16); tube(0.07, 0.1, gMetal, 0.01, -0.5); tube(0.066, 0.08, gMetal, 0.01, 0.12); tube(0.061, 0.04, gHi, 0.01, -0.36);
    gp(g, 0.036, 0.11, 0.05, gGrip, 0, -0.09, -0.08, -0.25); gp(g, 0.034, 0.1, 0.045, gGrip, 0, -0.085, -0.28);
    gp(g, 0.03, 0.05, 0.09, gMetal, -0.07, 0.05, -0.2); gp(g, 0.012, 0.035, 0.012, gHi, 0, 0.083, -0.46);
    const n = tube(0.036, 0.08, gHi, 0.01, -0.56); n.scale.set(0.036, 0.08, 0.036); g.userData.load = n;
  }, -0.58),
  mkGun(g => {   // crossbow
    gp(g, 0.036, 0.045, 0.62, gSand, 0, -0.012, -0.18); gp(g, 0.04, 0.08, 0.14, gGrip, 0, -0.026, 0.13); gp(g, 0.034, 0.1, 0.045, gGrip, 0, -0.08, 0.03, -0.3);
    for (const x of [-1, 1]) {
      const a = gp(g, 0.24, 0.02, 0.028, gSteel, x * 0.11, 0.012, -0.44); a.rotation.y = x * -0.34;
      const c = gp(g, 0.235, 0.004, 0.004, gHi, x * 0.108, 0.02, -0.32); c.rotation.y = x * 0.32; gp(g, 0.024, 0.04, 0.024, gMetal, x * 0.22, 0.012, -0.4);
    }
    const scope = (r, l, z) => { const b = new T.Mesh(geoCyl, gMetal); b.scale.set(r, l, r); b.rotation.x = Math.PI / 2; b.position.set(0, 0.09, z); g.add(b); };
    scope(0.018, 0.2, -0.06); scope(0.026, 0.06, -0.17); gp(g, 0.016, 0.05, 0.02, gSteel, 0, 0.05, -0.06);
    g.userData.load = gp(g, 0.011, 0.011, 0.5, new T.MeshBasicMaterial({ color: 0xff7a2a }), 0, 0.022, -0.32);
  }, -0.6),
  mkGun(g => {   // pulse rifle
    gp(g, 0.07, 0.09, 0.34, gMetal, 0, 0, -0.1); gp(g, 0.058, 0.05, 0.2, gSteel, 0, 0.02, -0.36); gp(g, 0.05, 0.03, 0.24, gGrip, 0, -0.035, -0.36);
    gp(g, 0.05, 0.075, 0.12, gGrip, 0, -0.01, 0.12); gp(g, 0.036, 0.1, 0.045, gGrip, 0, -0.085, 0.03, -0.3); gp(g, 0.04, 0.09, 0.07, gSteel, 0, -0.08, -0.17);
    const glow = new T.MeshBasicMaterial({ color: 0x7fe9ff }); gp(g, 0.074, 0.018, 0.16, glow, 0, 0.012, -0.09); gp(g, 0.014, 0.014, 0.1, glow, 0, 0.05, -0.4);
    const c = new T.Mesh(geoCyl, glow); c.scale.set(0.026, 0.05, 0.026); c.rotation.z = Math.PI / 2; c.position.set(0, -0.012, -0.2); g.add(c);
    for (const x of [-1, 1]) gp(g, 0.012, 0.05, 0.12, gSteel, x * 0.032, 0.02, -0.5);
  }, -0.58),
  mkGun(g => {   // machine gun: six barrels that spin
    gp(g, 0.1, 0.11, 0.26, gMetal, 0, -0.01, -0.04); gp(g, 0.104, 0.02, 0.2, gHi, 0, 0.012, -0.04); gp(g, 0.06, 0.05, 0.1, gSteel, 0, -0.01, 0.13);
    gp(g, 0.036, 0.1, 0.045, gGrip, 0, -0.1, 0.05, -0.3); gp(g, 0.03, 0.03, 0.16, gGrip, 0, 0.085, -0.06); for (const z of [-0.13, 0.01]) gp(g, 0.024, 0.05, 0.024, gGrip, 0, 0.06, z);
    const drum = new T.Mesh(geoCyl, gSand); drum.scale.set(0.075, 0.1, 0.075); drum.rotation.z = Math.PI / 2; drum.position.set(0, -0.125, -0.09); g.add(drum);
    const spin = new T.Group(); spin.position.set(0, 0.005, -0.4); g.add(spin); g.userData.spin = spin;
    const tube = (r, l, m, x, y, z) => { const b = new T.Mesh(geoCyl, m); b.scale.set(r, l, r); b.rotation.x = Math.PI / 2; b.position.set(x, y, z); spin.add(b); };
    for (let i = 0; i < 6; i++) tube(0.0115, 0.5, gSteel, Math.cos(i * Math.PI / 3) * 0.033, Math.sin(i * Math.PI / 3) * 0.033, 0);
    tube(0.05, 0.03, gMetal, 0, 0, -0.18); tube(0.05, 0.03, gMetal, 0, 0, 0.06); tube(0.055, 0.05, gMetal, 0, 0, 0.21);
  }, -0.67),
  mkGun(g => {   // saw launcher: the next blade sits in the open jaw
    gp(g, 0.09, 0.07, 0.34, gMetal, 0, -0.015, -0.06); gp(g, 0.094, 0.018, 0.26, gHi, 0, -0.015, -0.06); gp(g, 0.05, 0.08, 0.14, gGrip, 0, -0.025, 0.15); gp(g, 0.036, 0.1, 0.045, gGrip, 0, -0.095, 0.05, -0.3); gp(g, 0.036, 0.08, 0.045, gGrip, 0, -0.085, -0.17);
    for (const y of [-0.035, 0.05]) gp(g, 0.07, 0.014, 0.34, gSteel, 0, y, -0.36);
    for (let i = 0; i < 4; i++) { const b = bladeMesh(0.068, gBlade); b.position.set(0.075, -0.045 + i * 0.02, -0.02); g.add(b); }
    const b = bladeMesh(0.17, gBlade); b.position.set(0, 0.008, -0.43); g.add(b); g.userData.load = b;
  }, -0.55),
  mkGun(g => {   // flamethrower
    const tube = (r, l, m, x, y, z) => { const b = new T.Mesh(geoCyl, m); b.scale.set(r, l, r); b.rotation.x = Math.PI / 2; b.position.set(x, y, z); g.add(b); return b; };
    gp(g, 0.06, 0.075, 0.26, gMetal, 0, -0.005, 0); gp(g, 0.036, 0.1, 0.045, gGrip, 0, -0.09, 0.05, -0.3); gp(g, 0.04, 0.06, 0.05, gGrip, 0, -0.06, -0.24);
    tube(0.045, 0.26, gHi, -0.075, -0.03, 0); tube(0.045, 0.26, gHi, 0.075, -0.03, 0); for (const x of [-0.075, 0.075]) tube(0.047, 0.02, gSteel, x, -0.03, -0.08);
    tube(0.02, 0.4, gSteel, 0, 0.005, -0.3); tube(0.034, 0.1, gMetal, 0, 0.005, -0.5); tube(0.009, 0.36, gSteel, 0, -0.04, -0.34); tube(0.012, 0.03, new T.MeshBasicMaterial({ color: 0xff9a3c }), 0, -0.034, -0.53);
  }, -0.58),
  mkGun(g => {   // hammer: 'arm' turns around the hands
    const arm = new T.Group(); arm.position.set(0, -0.14, 0.04); arm.rotation.x = -0.25; g.add(arm); g.userData.arm = arm;
    const h = new T.Mesh(geoCyl, gSand); h.scale.set(0.017, 0.62, 0.017); h.position.y = 0.2; arm.add(h); for (const y of [-0.06, 0.06]) { const w = new T.Mesh(geoCyl, gGrip); w.scale.set(0.022, 0.09, 0.022); w.position.y = y; arm.add(w); }
    gp(arm, 0.11, 0.12, 0.2, gMetal, 0, 0.5, 0); for (const z of [-0.125, 0.125]) gp(arm, 0.135, 0.145, 0.06, gSteel, 0, 0.5, z); for (const z of [-0.07, 0.07]) gp(arm, 0.116, 0.126, 0.022, gHi, 0, 0.5, z); gp(arm, 0.05, 0.03, 0.05, gHi, 0, 0.575, 0);
  }, -0.6),
  mkGun(g => {   // harpoon gun: a rope drum and the spear in front
    const tube = (r, l, m, y, z) => { const b = new T.Mesh(geoCyl, m); b.scale.set(r, l, r); b.rotation.x = Math.PI / 2; b.position.set(0, y, z); g.add(b); return b; };
    gp(g, 0.06, 0.07, 0.3, gMetal, 0, 0, -0.02); gp(g, 0.05, 0.08, 0.14, gSand, 0, -0.02, 0.17); gp(g, 0.036, 0.1, 0.045, gGrip, 0, -0.085, 0.06, -0.3); gp(g, 0.036, 0.07, 0.05, gGrip, 0, -0.06, -0.22);
    tube(0.03, 0.34, gSteel, 0.01, -0.3); tube(0.038, 0.04, gHi, 0.01, -0.45);
    const d = new T.Mesh(geoCyl, gSand); d.scale.set(0.06, 0.07, 0.06); d.rotation.z = Math.PI / 2; d.position.set(0, -0.075, -0.09); g.add(d); for (const x of [-0.04, 0.04]) { const c = new T.Mesh(geoCyl, gHi); c.scale.set(0.07, 0.01, 0.07); c.rotation.z = Math.PI / 2; c.position.set(x, -0.075, -0.09); g.add(c); }
    const load = new T.Group(); load.position.set(0, 0.01, -0.56); load.add(spearMesh(0.6)); load.children[0].rotation.y = Math.PI; g.add(load); g.userData.load = load;
  }, -0.62),
  mkGun(g => {   // shrink ray: three rings around a green tube, each smaller than the last
    const tube = (r, l, m, x, y, z) => { const b = new T.Mesh(geoCyl, m); b.scale.set(r, l, r); b.rotation.x = Math.PI / 2; b.position.set(x, y, z); g.add(b); return b; }, glow = new T.MeshBasicMaterial({ color: 0x9dff5a });
    gp(g, 0.07, 0.085, 0.24, gSand, 0, 0, 0.02); gp(g, 0.05, 0.02, 0.18, gHi, 0, 0.05, 0.02); gp(g, 0.036, 0.1, 0.045, gGrip, 0, -0.085, 0.07, -0.3); gp(g, 0.034, 0.06, 0.05, gGrip, 0, -0.06, -0.14);
    tube(0.016, 0.42, glow, 0, 0.005, -0.3); for (let i = 0; i < 3; i++) tube(0.07 - i * 0.017, 0.028, gMetal, 0, 0.005, -0.18 - i * 0.12); tube(0.026, 0.05, gHi, 0, 0.005, -0.52);
    const c = new T.Mesh(geoSph, glow); c.scale.setScalar(0.045); c.position.set(0, 0.075, 0.08); g.add(c);
  }, -0.56),
  mkGun(g => {   // lightning gun: coils, and two prongs the spark jumps from
    const tube = (r, l, m, y, z) => { const b = new T.Mesh(geoCyl, m); b.scale.set(r, l, r); b.rotation.x = Math.PI / 2; b.position.set(0, y, z); g.add(b); return b; }, glow = new T.MeshBasicMaterial({ color: 0x9fc4ff });
    gp(g, 0.08, 0.09, 0.26, gMetal, 0, 0, 0); gp(g, 0.084, 0.02, 0.2, glow, 0, 0.018, 0); gp(g, 0.036, 0.1, 0.045, gGrip, 0, -0.09, 0.06, -0.3); gp(g, 0.05, 0.05, 0.12, gGrip, 0, -0.055, -0.2);
    tube(0.022, 0.32, gSteel, 0.005, -0.28); for (let i = 0; i < 5; i++) tube(0.043, 0.02, gHi, 0.005, -0.17 - i * 0.05);
    for (const x of [-1, 1]) { const p = gp(g, 0.014, 0.022, 0.16, gSteel, x * 0.036, 0.005, -0.5); p.rotation.y = x * 0.16; } const c = new T.Mesh(geoSph, glow); c.scale.setScalar(0.03); c.position.set(0, 0.005, -0.47); g.add(c);
  }, -0.58),
];
const flashTex = tex(64, 64, (g) => {
  const r = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  r.addColorStop(0, 'rgba(255,246,220,1)'); r.addColorStop(0.35, 'rgba(255,170,70,.75)'); r.addColorStop(1, 'rgba(255,120,20,0)');
  g.fillStyle = r; g.fillRect(0, 0, 64, 64);
});
const flash = new T.Mesh(new T.PlaneGeometry(1, 1), new T.MeshBasicMaterial({ map: flashTex, transparent: true, blending: T.AdditiveBlending, depthTest: false, depthWrite: false }));
flash.visible = false; gunRoot.add(flash);

let airShot = false, heat = 0;   // rifle barrel, 0 to 1; above HOT its bullets set people on fire
const HOT = 0.55;
// The machine gun's barrels: 0 stands still, 1 is full speed. It fires from SPUN on, slowly at first. Aiming keeps them turning.
const SPUN = 0.4; let spool = 0, whirT = 0;
let nextShot = 0, nextShock = 0, recoil = 0, viewKick = 0, swapT = 0, pumpT = 0, flashT = 0;
let locked = false, freeAim = false, hadLock = false, mouseDown = false, rDown = false;
let freeY = null, edgeX = 0, lockAt = 0;   // mouse not captured: the pitch the cursor asks for, and the push from the window's side edges
const ray = new T.Raycaster(); ray.far = 120; ray.layers.enable(LAY_HIT);
let hitInfo = null, hitFlash = 0, killFlash = 0, ads = 0, reloadT = 0;
const scoped = () => !!WEAPONS[S.weapon].scope && ads > 0.85;

function setWeapon(i) {
  if (i === S.weapon) return;
  if (!has(i)) { pop(kits.some(k => k.gun === i) ? 'PICK UP THE ' + WEAPONS[i].name.toUpperCase() + ' FIRST' : WEAPONS[i].name.toUpperCase() + ' COMES WITH WAVE ' + wavesFor(i), 1.2); sfx.click(); return; }
  S.weapon = i; swapT = 0.22; reloadT = 0; ads = 0; syncUi();
}
// 6, 7 and 8 hold two weapons: press again for the second one. F takes the hammer, and gives you back what you had.
const SECOND = { 5: 11, 6: 12, 7: 13 }, KEYNAME = WEAPONS.map((_, i) => i < 10 ? (i + 1) % 10 : i === HAMMER ? 'F' : '');
for (const k in SECOND) KEYNAME[SECOND[k]] = (+k + 1) + '+' + (+k + 1);
function pressSlot(i) { const j = SECOND[i]; setWeapon(j && has(j) && (S.weapon === i || !has(i)) ? j : i); }
let lastGun = 0;
function pressHammer() { if (S.weapon === HAMMER) setWeapon(has(lastGun) ? lastGun : 0); else { lastGun = S.weapon; setWeapon(HAMMER); } }
function nextWeapon(d) { let i = S.weapon; do i = (i + d + WEAPONS.length) % WEAPONS.length; while (!has(i)); setWeapon(i); }
const SPARE = { rocket: 'ROCKETS', bolt: 'BOLTS', blade: 'BLADES' };
const dry = () => { const k = WEAPONS[S.weapon].stock; return !!k && !freeAmmo() && stock[k] <= 0; };   // nothing left to load
let reloads = 0;
// The line under the crosshair that says what to do when the magazine runs low.
function ammoNote() {
  const n = ammo[S.weapon]; if (!started || paused || player.dead || G.choice) return '';
  if (reloadT > 0) return reloadTry ? 'JAMMED' : reloads < 5 ? 'Press R in the orange zone to load at once' : '';
  if (dry()) return n ? '' : 'OUT OF ' + SPARE[WEAPONS[S.weapon].stock] + '. Find an ammo box or switch weapon';
  return n <= magOf(S.weapon) * 0.25 ? 'Press R to reload' : '';
}
function reload() { const w = WEAPONS[S.weapon]; if (w.melee || reloadT > 0 || ammo[S.weapon] >= magOf(S.weapon) || player.dead) return;
  if (dry()) { if (!ammo[S.weapon]) { pop('NO ' + SPARE[w.stock] + ' LEFT', 0.9); sfx.click(); } return; }
  reloadT = reloadDur = w.reload * Math.pow(0.8, lvl('hands')); reloadTry = ''; reloads++; sfx.click(); }
function finishReload(perfect) {
  reloadT = 0; const k = WEAPONS[S.weapon].stock; let n = magOf(S.weapon) - ammo[S.weapon];
  if (k && !freeAmmo()) { n = Math.min(n, stock[k]); stock[k] -= n; }
  ammo[S.weapon] += Math.max(0, n); hotMag[S.weapon] = perfect; sfx.click(); hudDirty = true;
}
function timeReload() {
  if (reloadTry || reloadT <= 0) return;
  const u = 1 - reloadT / reloadDur;
  if (u < 0.12) return;   // ignore an accidental double tap
  if (u >= SWEET[0] && u <= SWEET[1]) { finishReload(true); pop('PERFECT RELOAD', 0.9); sfx.good(); }
  else { reloadTry = 'jam'; reloadT += 0.6; reloadDur += 0.6; sfx.jam(); }
}

function muzzleWorld() {
  gunScene.updateMatrixWorld(true);
  const m = guns[S.weapon].userData.muzzle.getWorldPosition(new V3()), dist = m.length();
  const ndc = m.project(gunCam), eye = camera.getWorldPosition(new V3());
  const dir = new V3(ndc.x, ndc.y, 0.5).unproject(camera).sub(eye).normalize();
  return eye.addScaledVector(dir, dist);
}

// Where the player is aiming: the screen centre, or the cursor when the mouse is not captured.
function aimRay(o, d) {
  camera.updateMatrixWorld(true); camera.getWorldPosition(o);
  camera.getWorldDirection(d);
}
// A weapon's numbers with upgrades and a hot magazine applied.
function modded(i) {
  const base0 = WEAPONS[i];
  return Object.assign({}, base0, { dmg: base0.dmg * (1 + 0.2 * lvl('dmg')) * (hotMag[i] ? HOT_DMG : 1), delay: base0.delay * Math.pow(0.87, lvl('rate')), pierce: base0.pierce + lvl('pierce') });
}
function bloodHit(ref, p, n, dir, w, back) {
  if (ref.owner.frozen > 0) { throwIce(p, n, 5, 3); burst(p, 14, n, 2.6, 0.9, 0xd8f6ff); return; }
  const big = ref.name === 'head' ? 1.7 : 1;
  wound(ref, p, n);
  spray(p, dir, Math.round(w.blood * 2 * big), 5, 0.34); spray(p, n, Math.ceil(w.blood * big), 2.6, 0.6);
  mist(p, (w.scope ? 1 : 0.55) * big, dir);
  if (back) backSplat(p, dir, w.scope ? 9 : big > 1 ? 6 : 3);
}

// A brute's core takes three times the damage.
function soft(w, o) { return o.userData.core ? Object.assign({}, w, { dmg: w.dmg * 3, core: true }) : w; }
function fire() {
  const w = modded(S.weapon);
  if (real < nextShot || swapT > 0 || reloadT > 0 || player.dead) return;
  if (w.melee) { swing(w); return; }
  if (ammo[S.weapon] <= 0) { reload(); return; }
  if (S.weapon === 7) { if (spool < SPUN) return; w.delay *= lerp(2.6, 1, (spool - SPUN) / (1 - SPUN)); }
  ammo[S.weapon]--; stats.shots++; nextShot = (w.auto && real - nextShot < 0.05 ? nextShot : real) + w.delay * (1 + 0.8 * player.iceHand) * (rushing() ? 0.6 : 1); hudDirty = true;
  if (S.weapon === 1) heat = Math.min(1, heat + 0.045); const fiery = S.weapon === 1 && heat > HOT;
  const booms = new Set(); let landed = false; const spread = lerp(w.spread, w.ads, ads);
  const origin = new V3(), base = new V3(); aimRay(origin, base);
  const right = new V3().setFromMatrixColumn(camera.matrixWorld, 0), up = new V3().setFromMatrixColumn(camera.matrixWorld, 1);
  const list = statics.concat(Array.from(parts)), muzzle = muzzleWorld();
  const ends = [];
  for (let i = 0; i < w.pellets; i++) {
    const a = Math.random() * 6.283, r = Math.sqrt(Math.random()) * spread;
    const dir = base.clone().addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();
    if (w.shot) { launchShot(w.shot, dir, w); continue; }
    if (w.arc) { const f = arc(origin, dir, w, booms, muzzle); landed = f.hit; ends.push(pack(f.end)); continue; }
    if (w.spray) { const f = spew(origin, dir, w, booms); landed = f.hit; ends.push(pack(f.end)); continue; }
    ray.set(origin, dir);
    const hits = ray.intersectObjects(list, false);
    // Collect first: a hit can turn a person into a ragdoll and change who owns the part.
    const flesh = [], seen = new Set(); let end = null;
    for (const h of hits) {
      const ref = h.object.userData.ref, n = h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : dir.clone().negate();
      if (!ref) { end = h.point; if (h.object.userData.barrel) { booms.add(h.object.userData.barrel); landed = true; } if (w.shrink) burst(h.point, 4, n, 1.6, 0.9, 0x9dff5a); else { burst(h.point, w.scope ? 14 : 5, n, 1.8, 0.8, 0xffe2b0); decal(h.point, n); } break; }
      if (seen.has(ref.owner)) continue;
      seen.add(ref.owner); flesh.push({ ref, n, p: h.point, w: soft(w, h.object) });
      if (flesh.length >= w.pierce) { end = h.point; break; }
    }
    if (!end) end = origin.clone().addScaledVector(dir, 60);
    for (const f of flesh) {
      landed = true; if (w.shrink) burst(f.p, 5, f.n, 1.8, 1, 0x9dff5a); else bloodHit(f.ref, f.p, f.n, dir, w, w.pellets === 1 || i % 3 === 0);
      const o = f.ref.owner, live = o instanceof Bot, d = f.p.distanceTo(origin);
      partHit(f.ref, f.p, dir, f.w); if (w.shrink && live && o.alive) o.shrink(w.shrink);
      if (S.weapon === 0 && live && f.ref.name === 'head') ricochet(f.p, o, w);
      if (fiery && live) o.ignite(2.6);
      if (S.weapon === 7 && live && o.alive) o.jolt({ k: [dir.x * 0.75, dir.z * 0.75] });   // a stream of bullets holds people back
      if (S.weapon === 2 && live && o.alive && d < 7) { const k = 1.3 * (1 - d / 9); o.jolt({ k: [dir.x * k, dir.z * k] }); }
    }
    if (i < 3) ends.push(pack(end));
    if (S.weapon === 3) sonic(muzzle, end, dir, seen); else if (w.shrink) beam(muzzle, end); else tracer(muzzle, end, fiery ? 0xff7a20 : undefined, fiery ? 0.1 : undefined, fiery ? 0.024 : undefined);
    if (fiery) burst(end, 4, UP, 2, 0.9, 0xff8a30);
  }
  if (S.weapon === 2 && !airShot && (!player.ground || base.y < -0.75)) {   // shotgun jump, once until you land
    airShot = true;
    player.vel.x -= base.x * 5.5; player.vel.z -= base.z * 5.5; player.vy = Math.max(player.vy, -2) - base.y * 7; player.ground = false;
  }
  shareShot(S.weapon, ends);
  for (const b of booms) blowBarrel(b);
  if (landed) stats.hits++;
  if (!w.shot && !w.spray && !w.arc && !w.shrink) chips(muzzle.clone().addScaledVector(base, -0.3), 1, right.clone().multiplyScalar(0.8).setY(0.6), 2);
  shake = Math.min(1, shake + w.shake); recoil = 1; viewKick += w.kick * lerp(1, 0.6, ads); flashT = 0.05; flashLight.color.setHex(w.tint || 0xffc27a); flashLight.intensity = 2.4;
  if (S.weapon === 2) pumpT = 0.6; else if (S.weapon === 3) pumpT = 1.05; else if (S.weapon === 5) pumpT = w.delay;
  sfx.shot(S.weapon);
}

// Shrink ray: a green beam with rings that run along it.
function beam(a, b) {
  tracer(a, b, 0x9dff5a, 0.1, 0.03); tracer(a, b, 0xf0ffe0, 0.08, 0.01); const l = a.distanceTo(b), n = Math.min(9, Math.ceil(l / 1.5)), d = b.clone().sub(a).normalize(), x = new V3(-d.z, 0, d.x).normalize(), y = d.clone().cross(x);
  for (let i = 0; i < n; i++) { const c = a.clone().addScaledVector(d, l * ((i + real * 3 % 1) / n)), q = 0.12 * (1 - i / n) + 0.04; for (let j = 0; j < 5; j++) { const t = j * 1.2566 + real * 9; spark(_b.copy(c).addScaledVector(x, Math.cos(t) * q).addScaledVector(y, Math.sin(t) * q), d, 0.6, 0.1, 0x9dff5a); } }
}
// The part of someone closest to where you aim. o, d: eye and direction. Returns { k, q, e, a }: name, place, metres off the line, metres along it.
function aimedPart(b, o, d) {
  let best = null; for (const k in BURNS) { if (!b.segs[k].on) continue; const q = b.jp(BURNS[k]); if (k === 'torso') q.y -= 0.2 * b.k; const c = q.clone().sub(o), a = c.dot(d), e = c.addScaledVector(d, -a).length(); if (a > 0 && (!best || e < best.e)) best = { k, q, e, a }; }
  return best;
}
// Lightning gun: finds someone near the crosshair, and jumps on from there up to four times.
function arc(o, d, w, booms, muzzle) {
  const h = sweep(o, d, 24, false, null); let end = h ? h.p.clone() : o.clone().addScaledVector(d, 24), top = null, bs = 1e9;
  for (const b of bots) { if (b.enter || !b.alive) continue; const c = aimedPart(b, o, d); if (!c || c.a > 24 || c.e > 0.3 + c.a * 0.07 || c.e + c.a * 0.03 > bs || !clearLine(o.x, o.y, o.z, c.q.x, c.q.y, c.q.z)) continue; bs = c.e + c.a * 0.03; top = { b, c }; }
  if (!top) { if (h && h.o.userData.barrel) booms.add(h.o.userData.barrel); zap(muzzle, end, 0.08); if (h) burst(end, 4, h.n, 2, 1, 0xa8c8ff); return { hit: false, end }; }
  const done = new Set([top.b]), shot = (b, k, q, from, m) => { const g = q.clone().sub(from).normalize(); zap(from, q, 0.08); burst(q, 3, UP, 2, 1.2, 0xa8c8ff); partHit(b.segs[k], q, g, m); if (b.alive) b.jolt({ stagger: 0.16, vp: rnd(-2.5, 2.5), vr: rnd(-2.5, 2.5) }); };
  end = top.c.q.clone(); shot(top.b, top.c.k, end, muzzle, w); let p = end; const weak = Object.assign({}, w, { dmg: w.dmg * 0.6 });
  for (let i = 0; i < 4; i++) {
    let to = null, bd = 5.5, at = null; for (const b of bots) { if (done.has(b) || b.enter || !b.alive) continue; const q = b.jp('shL'), l = q.distanceTo(p); if (l < bd && clearLine(p.x, p.y, p.z, q.x, q.y, q.z)) { bd = l; to = b; at = q; } }
    if (!to) break; done.add(to); const k = pick(Object.keys(BURNS).filter(k => to.segs[k].on && k !== 'head')); at = to.jp(BURNS[k]); shot(to, k, at, p, weak); p = at;
  }
  return { hit: true, end };
}
// Hammer. A swing lands after 0.2 s and hits everyone in front of you; started in the air, it comes down with you and shakes the ground.
let blow = null, arm = -0.25;
function swing(w) { if (blow) return; blow = { t: 0, w, hit: false, air: false }; stats.shots++; nextShot = real + w.delay * (1 + 0.8 * player.iceHand) * (rushing() ? 0.6 : 1); sfx.swing(); shareShot(HAMMER, []); }
function updateHammer(dt) {
  if (blow && (S.weapon !== HAMMER || player.dead)) blow = null;
  if (blow) {
    blow.t += dt;
    if (!blow.hit && blow.t > 0.2) {
      if (!blow.air && !player.ground && player.pos.y - groundAt(player.pos, 0.36, player.pos.y) > 0.5) { blow.air = true; player.vy = Math.min(player.vy, 3) - 9; }
      if (!blow.air) { blow.hit = true; smite(blow.w); } else if (player.ground || blow.t > 3) { blow.hit = true; blow.t = 0.25; nextShot = real + 0.55; if (player.ground) pound(blow.w); }
    }
    if (blow.hit && blow.t > 0.62) blow = null;
  }
  const to = !blow ? -0.25 : !blow.hit ? 0.8 : blow.t < 0.42 ? -1.75 : -0.25; arm += (to - arm) * damp(blow && blow.hit && to < -1 ? 34 : 15, dt);
  const a = guns[HAMMER].userData.arm; a.rotation.set(arm, 0, 0.12 + clamp(-arm - 0.25, 0, 1.5) * 0.28);
}
function smite(w) {
  const o = new V3(), d = new V3(); aimRay(o, d); const f = new V3(d.x, 0, d.z).normalize(), out = f.clone().setY(clamp(d.y + 0.35, -0.2, 0.9)).normalize(); let n = 0;
  for (const b of bots.slice()) {
    if (b.enter || !b.alive) continue; const dx = b.pos.x - player.pos.x, dz = b.pos.z - player.pos.z, l = Math.hypot(dx, dz) || 1; if (l > 2.7 + (b.k - 1) * 0.8 || (dx * f.x + dz * f.z) / l < (l < 1 ? 0 : 0.55) || Math.abs(b.pos.y - player.pos.y) > 1.9) continue;
    const c = aimedPart(b, o, d) || { k: 'torso', q: b.jp('shL') }; if (!clearLine(o.x, o.y, o.z, c.q.x, c.q.y, c.q.z)) continue;
    n++; const ref = b.segs[c.k]; bloodHit(ref, c.q, out.clone().negate(), out, w, true); partHit(ref, c.q, out, w); if (b.alive) b.jolt({ k: [f.x * 11, f.z * 11], stagger: 0.9, vp: 4 });
  }
  const near = (p, r) => { const x = p.x - o.x, z = p.z - o.z, l = Math.hypot(x, z) || 1; return l < r && (x * f.x + z * f.z) / l > 0.4 && Math.abs(p.y - o.y) < 2; };
  let soft = n; for (const B of bodies) if (B.pts.some(q => near(q.p, 2.4))) { kick(B, out, 9, 1.4); soft++; }
  for (const q of foes.slice()) if (near(q.p, 3.2)) { burst(q.p, 18, f, 4, 0.8, 0xffe2b0); scene.remove(q.m); foes.splice(foes.indexOf(q), 1); soft++; pop('SWATTED', 0.7); }
  for (const g of nades) if (near(g.p, 2.8)) { g.v.copy(d).multiplyScalar(22); g.v.y += 3; soft++; }
  for (const b of barrels.slice()) if (near(new V3(b.x, o.y, b.z), 2.3)) { blowBarrel(b); soft++; break; }
  const h = sweep(o, d, 2.5, false, null); if (h && !n) { burst(h.p, 16, h.n, 3, 0.9, 0xffe2b0); smoke(h.p, 0.5, 0.7, 0xb8a888); if (!h.o.userData.barrel) decal(h.p, h.n); soft++; }
  if (n) { stats.hits++; freeze = Math.max(freeze, 0.05); } if (soft) { sfx.smash(); shake = Math.min(1, shake + (n ? 0.5 : 0.3)); viewKick -= 0.03; }
}
function pound(w) {
  const c = new V3(player.pos.x - Math.sin(player.yaw) * 1.2, player.pos.y, player.pos.z - Math.cos(player.yaw) * 1.2), R = 4.8; let n = 0;
  for (const b of bots.slice()) {
    if (b.enter || !b.alive || Math.abs(b.pos.y - c.y) > 1.5) continue; const dx = b.pos.x - c.x, dz = b.pos.z - c.z, l = Math.hypot(dx, dz) || 1; if (l > R + b.k * 0.3) continue;
    const k = 1 - 0.6 * Math.min(1, l / R); n++; spray(b.jp('knL'), UP, 14, 3, 0.7); b.jolt({ hp: w.dmg * 0.8 * k * (b.frozen > 0 ? 2 : 1), k: [dx / l * 9 * k, dz / l * 9 * k], up: 8 * k, stagger: 1.4, vp: -4, d: [dx / l * 0.7, 0.8, dz / l * 0.7], J: 9 });
  }
  for (const B of bodies) if (B.pts[0].p.distanceTo(c) < R) kick(B, UP, 5, 1.6);
  for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283; smoke(_a.set(c.x + Math.cos(a) * R * 0.5, c.y + 0.2, c.z + Math.sin(a) * R * 0.5), 1, 0.9, 0xb8a084); }
  burst(c, 40, UP, 4, 1.4, 0xd8c09a); ring.position.set(c.x, c.y + 0.04, c.z); ring.visible = true; ringT = 0.45; sfx.smash(); sfx.shock(); shake = 1; viewKick -= 0.05; if (n) { stats.hits++; pop('GROUND SLAM' + (n > 1 ? ' \u00d7' + n : ''), 0.9); }
}

// Flamethrower: a cone of fire in front of you. Each puff burns one part of everyone in it.
const REACH = 9, BURNS = { head: 'hd', torso: 'shL', uaL: 'shL', uaR: 'shR', faL: 'elL', faR: 'elR', thL: 'hipL', thR: 'hipR', snL: 'knL', snR: 'knR' };
function jet(a, b, n) {
  const d = b.clone().sub(a), l = d.length(); d.normalize();
  for (let i = 0; i < n; i++) {   // spread out along the way they fly until the next puff, so it looks like one stream
    const v = l * 3.8 * rnd(0.8, 1), k = Math.random() * 0.08, u = flame(_a.copy(a).addScaledVector(d, v * k), 0.5 + l * 0.13, 0.5).userData;
    u.grow = true; u.t = k; u.v.set(rnd(-1, 1), rnd(-0.5, 1), rnd(-1, 1)).multiplyScalar(l * 0.15).addScaledVector(d, v);
  }
  if (Math.random() < 0.3) smoke(_a.copy(b).setY(b.y + 0.4), 0.8, 1, 0x3a3634);
}
function spew(o, d, w, booms) {
  const h = sweep(o, d, REACH, false, null), end = h ? h.p.clone() : o.clone().addScaledVector(d, REACH); let hit = false;
  if (h && h.o.userData.barrel) booms.add(h.o.userData.barrel);
  jet(muzzleWorld(), end, 7);
  const off = q => { const x = q.x - o.x, y = q.y - o.y, z = q.z - o.z, a = x * d.x + y * d.y + z * d.z, e = Math.hypot(x - d.x * a, y - d.y * a, z - d.z * a); return a > 0 && a < REACH && e < 0.4 + a * 0.13 ? e : -1; };
  for (const b of bots.slice()) {
    if (b.enter || !b.alive) continue;
    const c = Object.keys(BURNS).filter(k => b.segs[k].on).map(k => { const q = b.jp(BURNS[k]); if (k === 'torso') q.y -= 0.2; return { k, q, e: off(q) }; }).filter(c => c.e >= 0).sort((a, b) => a.e - b.e);
    if (!c.length || !clearLine(o.x, o.y, o.z, c[0].q.x, c[0].q.y, c[0].q.z)) continue;
    const t = Math.random() < 0.6 ? c[0] : pick(c); hit = true; if (b.burn < 1.5) b.ignite(3); partHit(b.segs[t.k], t.q, d, w);
  }
  for (const B of bodies) if (!B.fade && !B.scorched && off(B.pts[0].p) >= 0) { B.scorched = true; blacken(B); B.fx = { kind: 'fire', t: 1.6 }; }
  return { hit, end };
}

// Pistol: a headshot carries on to the nearest head in sight, up to three times.
function ricochet(from, hit, w) {
  const done = new Set([hit]); let p = from.clone(), n = 0;
  while (n < 3) {
    let to = null, bd = 13, at = null;
    for (const b of bots) { if (done.has(b) || b.enter || !b.segs.head.on) continue; const h = b.jp('h1'), d = h.distanceTo(p); if (d < bd && clearLine(p.x, p.y, p.z, h.x, h.y, h.z)) { bd = d; to = b; at = h; } }
    if (!to) break;
    n++; done.add(to); const d = at.clone().sub(p).normalize(); tracer(p, at, 0xffe9a0, 0.22, 0.02); burst(p, 8, d, 3, 0.5, 0xffe2b0);
    bloodHit(to.segs.head, at, d.clone().negate(), d, w, true); partHit(to.segs.head, at, d, w); p = at;
  }
  if (n) { sfx.ping(); pop('RICOCHET' + (n > 1 ? ' \u00d7' + n : ''), 0.9); }
}
// Sniper: a vapour trail, and a shock along the line that knocks people off balance.
function sonic(a, b, dir, hit) {
  tracer(a, b, 0xdfe9f0, 0.75, 0.012); tracer(a, b, 0xffffff, 0.12, 0.035);
  const len = a.distanceTo(b); for (let i = 1; i < 12; i++) smoke(_b.copy(a).addScaledVector(dir, Math.min(len, 40) * i / 12), 0.22, 0.9, 0xdfe6ea);
  for (const o of bots) {
    if (hit.has(o) || o.enter || o.frozen > 0) continue;
    const c = o.jp('shL').sub(a), t = clamp(c.dot(dir), 0, len); c.addScaledVector(dir, -t); if (c.length() > 1.4) continue;
    const q = c.setY(0).normalize(); o.jolt({ stagger: 0.8, k: [q.x * 3, q.z * 3], vr: rnd(-3, 3), vp: -2 });
  }
}

function partHit(ref, point, dir, w) {
  const o = ref.owner, name = ref.name;
  let sev = false, kill = false, gait = '';
  const dmg = Math.round(w.dmg * (name === 'head' && o instanceof Bot ? HEAD_MULT : 1));
  if (o instanceof Bot) { const r = o.onHit(ref, point, dir, w); sev = r[0]; kill = r[1]; gait = kill ? 'down' : o.react.t > 0 ? 'react' : (o.rage && o.gait() === 'walk') ? 'run' : o.gait(); }
  else { sev = bodyHit(o, ref, point, dir, w); gait = 'on the floor'; }
  if (o instanceof Bot && w.chill && !kill) o.chill(w.chill, ref);
  if (w.core && o instanceof Bot && !kill) { burst(point, 16, UP, 3, 0.8, 0xff7a30); if (popT < 0.5) pop('CORE HIT \u00d73', 0.7); }
  if (name === 'head') sfx.head(); else sfx.hit();
  hitFlash = 0.14; if (kill) killFlash = 0.28;
  if (hitInfo && hitInfo.frame === frameNo && hitInfo.name === name) { hitInfo.dmg += dmg; if (sev) hitInfo.cut = w.cut; hitInfo.sev = hitInfo.sev || sev; hitInfo.kill = hitInfo.kill || kill; hitInfo.gait = gait; }
  else if (!(hitInfo && hitInfo.frame === frameNo && (hitInfo.sev || hitInfo.kill) && !sev && !kill)) hitInfo = { frame: frameNo, name, dmg, sev, kill, gait, cut: w.cut };
  hudDirty = true;
}

function shock() {
  if (real < nextShock || player.dead) return;
  nextShock = real + (S.mode === 'waves' ? 6 : 0.9);
  const sy = Math.sin(player.yaw), cy = Math.cos(player.yaw);
  const c = new V3(player.pos.x - sy * 2.2, player.pos.y + 0.1, player.pos.z - cy * 2.2), R = 6.5;
  for (const B of bodies) {
    let any = false;
    for (const pt of B.pts) {
      const d = pt.p.distanceTo(c); if (d >= R) continue;
      _a.copy(pt.p).sub(c); _a.y += 1.2; _a.normalize();
      pt.p.addScaledVector(_a, 8.5 * (1 - d / R) * SUB * Math.min(1, pt.w + 0.35)); collidePt(pt, false); any = true;
    }
    if (any) wake(B);
  }
  for (const b of bots) {
    const dx = b.pos.x - c.x, dz = b.pos.z - c.z, d = Math.hypot(dx, dz, b.pos.y - player.pos.y); if (d >= R) continue;
    const k = 1 - d / R; if (b.enter) continue;
    b.jolt({ stagger: 0.3 + 0.6 * k, k: [dx / (d || 1) * 7 * k, dz / (d || 1) * 7 * k], vp: -3 * k });
  }
  ring.position.set(c.x, player.pos.y + 0.03, c.z); ring.visible = true; ringT = 0.45;
  viewKick += 0.02; sfx.shock();
}

/* ---------- spawning and resetting ---------- */
let respawnT = 0, target = 5;
let botId = 0;
// The same seed gives the same clothes and face on every screen.
function seeded(seed, fn) { const was = Math.random; seedNow = seed >>> 0; Math.random = dice(seed); try { return fn(); } finally { Math.random = was; } }
// Deals out the styles like cards, so a group is never dressed alike. The last three digits of a seed say who someone is (see LOOKS).
const deck = [], shapes = [];
function nextSeed() {
  if (!shapes.length) { const d = SHAPES.map((_, i) => i); while (d.length) shapes.push(d.splice(Math.floor(Math.random() * d.length), 1)[0]); }
  if (!deck.length) { const d = STYLES.map((_, i) => i).concat([0, 1, 2]); while (d.length) deck.push(d.splice(Math.floor(Math.random() * d.length), 1)[0]); }
  const st = deck.pop(), sh = shapes.pop();
  return st + STYLES.length * ((sh - st * 3 % FACES + FACES) % FACES) + 1000 * Math.floor(Math.random() * 1e6);
}
const card = b => ['sp', b.id, b.seed, b.look, b.tough, b.spd, +b.pos.x.toFixed(2), +b.pos.z.toFixed(2), +b.yaw.toFixed(2)];
function spawnAt(x, z, kind, tough = 1, spd = 1) {
  const seed = nextSeed(), b = seeded(seed, () => new Bot(x, z, Math.atan2(player.pos.x - x, player.pos.z - z), kind, tough, spd));
  b.id = ++botId; b.seed = seed; b.look = kind || 'melee'; b.tough = tough; tellAll(card(b));
  bots.push(b); return b;
}
// Send someone in through a doorway that is not right next to the player.
function spawnBot(kind, tough, spd) {
  const who = marks(), gap = d => Math.min(...who.map(m => Math.hypot(d.x - m.pos.x, d.z - m.pos.z)));
  const free = DOORS.filter(d => gap(d) > 9 && !bots.some(b => Math.hypot(b.pos.x - d.x, b.pos.z - d.z) < 1.5));
  if (!free.length) return null;
  free.sort((a, b) => gap(a) - gap(b));
  const d = pick(free.slice(0, 4)), ox = d.x - d.nx * 0.7, oz = d.z - d.nz * 0.7, b = spawnAt(ox, oz, kind || (Math.random() < 0.25 ? (Math.random() < 0.4 ? 'frost' : 'gunner') : 'melee'), tough, spd);
  b.yaw = Math.atan2(d.nx, d.nz); b.enter = { x: d.nx, z: d.nz, ox, oz, d: S.chase ? 1.3 : rnd(1.4, 3.2) };
  b.apply(0, false, 0, true);
  return b;
}
function removeBot(b) {
  b.root.traverse(o => { if (o.isMesh) parts.delete(o); });
  scene.remove(b.root);
  for (const k in b.segs) if (b.segs[k].on) { b.segs[k].mat.dispose(); }
}
function clearRoom() {   // everyone and everything that isn't part of the map
  while (bots.length) removeBot(bots.pop());
  while (bodies.length) removeBody(bodies[0]);
  emitters.length = 0; pending.length = 0; while (hats.length) scene.remove(hats.pop().g);
  for (const d of decals) if (d) d.visible = false;
  const had = Object.assign({}, stock); clearBlood(); clearShots(); Object.assign(stock, had);
  for (let i = 0; i < NCH; i++) { ch[i].life = 0; chPos[i * 3 + 1] = -99; }
  for (const m of mists) m.visible = false; for (const m of fires) m.visible = false;
  while (kits.length) scene.remove(kits.pop().g); while (barrels.length) takeBarrel(barrels[0]);
}
function toStart() { player.pos.set(START[0] + net.id * 1.5, 0, START[1]); player.vel.set(0, 0, 0); player.vy = player.yaw = 0; player.pitch = -0.03; stepY = landed = nextLeap = 0; }
// The waves after the last weapon are fought on the second map. Everyone keeps weapons, upgrades and score; guns left behind come along.
const mapFor = wave => wave > LAST_GUN ? 1 : 0;
let fade = 0;   // above 0: the screen is dark, over 1 it stays so for a moment
function travel(i) {
  clearRoom(); useMap(i); fillBarrels(); fillSupplies(); toStart(); fade = 1.5;
  if (S.mode === 'waves') WEAPONS.forEach((w, j) => { if (!owned[j] && wavesFor(j) <= G.wave) { owned[j] = true; ammo[j] = magOf(j); } });
  syncUi();
}
// C, in practice and in the games with every weapon: have a look at the other map. A wave starts again there with whoever was left.
function otherMap() {
  if (net.role || !(S.mode === 'practice' || S.all)) return;
  if (S.mode === 'practice') { S.map = 1 - MAP; resetRoom(); fade = 1.5; } else { G.left += bots.length; travel(1 - MAP); }
  pop(MAPS[MAP].d.name.toUpperCase(), 1.6);
}
function resetRoom() {
  clearRoom(); fillStock('start'); fade = 0; useMap(S.mode === 'practice' ? S.map : 0);
  for (const k in stats) stats[k] = 0;
  G.over = false; hintT = 0; ui.hint.textContent = ''; reviveT = 0; tellAll(['reset']); for (const p of net.peers.values()) { p.dead = false; p.picking = false; }
  target = 5; respawnT = 0; hitInfo = null; reloadT = 0; ads = 0; nextShock = 0; freeze = lastKill = shake = 0; ui.lens.textContent = ''; mouseDown = false; freeY = null; edgeX = 0;
  owned.forEach((_, i) => { owned[i] = ARRIVES[i] === 1 || S.all; }); if (!has(S.weapon)) S.weapon = 0; chain = 0; sayT = 0;
  G.perks = {}; G.choice = null; hotMag.fill(false); ammo.forEach((_, i) => { ammo[i] = WEAPONS[i].mag; });
  fillBarrels();
  Object.assign(player, { hp: 100, focus: 100, dead: false, hurt: 0, roll: 0, iceHand: 0, iceLeg: 0 }); toStart(); fillSupplies();
  Object.assign(G, { wave: 0, left: 0, gap: 0, rest: 2.5, score: 0, combo: 0, comboT: 0 });
  if (started && S.mode === 'practice') FIRST.forEach(([x, z], i) => spawnAt(x, z, i === 3 ? 'gunner' : i === 4 ? 'heavy' : i === 2 ? 'frost' : 'melee'));
  syncUi();
}

/* ---------- explosions and barrels ---------- */
const barrels = [], pending = [];   // pending: explosions waiting to go off, so chains ripple
const barrelMat = new T.MeshStandardMaterial({ roughness: 0.45, metalness: 0.3, map: tex(256, 128, (g, W, H) => {
  g.fillStyle = '#b3211a'; g.fillRect(0, 0, W, H); g.fillStyle = '#e8b21c'; g.fillRect(0, H * 0.4, W, H * 0.24);
  g.fillStyle = '#17120c'; for (let x = 0; x < W; x += 32) { g.beginPath(); g.moveTo(x, H * 0.64); g.lineTo(x + 16, H * 0.4); g.lineTo(x + 32, H * 0.4); g.lineTo(x + 16, H * 0.64); g.fill(); }
  g.fillStyle = 'rgba(0,0,0,.35)'; for (const y of [0.02, 0.3, 0.7, 0.95]) g.fillRect(0, H * y, W, 4);
}) });
function fillBarrels() {
  for (const [x, z] of BARRELS) {
    if (barrels.some(b => b.x === x && b.z === z)) continue;
    const m = cyl(0.29, 0.92, barrelMat, x, 0.46, z), c = { min: new V3(x - 0.27, 0, z - 0.27), max: new V3(x + 0.27, 0.92, z + 0.27), barrel: true };
    const b = { x, z, m, c, live: true }; m.userData.barrel = b;
    m.updateMatrixWorld(true); scene.add(m); statics.push(m); colliders.push(c); barrels.push(b);
  }
  buildGrid();
}
function takeBarrel(b) {
  b.live = false; scene.remove(b.m);
  for (const [list, o] of [[statics, b.m], [colliders, b.c], [barrels, b]]) { const i = list.indexOf(o); if (i >= 0) list.splice(i, 1); }
  buildGrid();
}
function blowBarrel(b) { if (b.nade) { blowNade(b); return; } if (!b.live) return;
  if (guest()) { if (!b.asked) { b.asked = true; tellHost(['bar', b.x, b.z]); } return; }
  takeBarrel(b); tellAll(['bar', b.x, b.z]); explode(new V3(b.x, 0.6, b.z), 4.6, 230, 45, 'char', true); }

const fires = []; let fireNext = 0;
for (let i = 0; i < 90; i++) { const m = new T.Sprite(new T.SpriteMaterial({ map: flashTex, transparent: true, blending: T.AdditiveBlending, depthWrite: false })); m.visible = false; m.userData = { t: 0, dur: 1, s: 1, v: new V3() }; scene.add(m); fires.push(m); }
const boomLight = new T.PointLight(0xff9a3c, 0, 18, 2); scene.add(boomLight);
function flame(p, size, dur) {
  const m = fires[fireNext], u = m.userData; fireNext = (fireNext + 1) % fires.length;
  m.position.copy(p); m.visible = true; u.t = 0; u.grow = false; u.dur = dur * rnd(0.7, 1.3); u.s = size * rnd(0.7, 1.2); u.v.set(rnd(-0.2, 0.2), rnd(1.2, 2.4), rnd(-0.2, 0.2)); return m;
}
const burning = [];   // patches of ground on fire
// mine: whether it can burn the player here. Friends' fire doesn't.
function burnGround(p, r, t, mine = true) { if (mine) { tellHost(['burn', pack(p)]); tellAll(['burn', pack(p)]); } const y = groundAt(p, 0.1, p.y); if (p.y - y > 1.6) return; if (burning.length > 5) burning.shift(); burning.push({ x: p.x, y, z: p.z, r, t, acc: 0, bite: 0.5, mine, by: credit }); }
function updateFires(dt) {
  boomLight.intensity = Math.max(0, boomLight.intensity - dt * 16);
  for (const f of burning.slice()) {
    f.t -= dt; if (f.t <= 0) { burning.splice(burning.indexOf(f), 1); continue; }
    const k = Math.min(1, f.t), inside = (q, more) => Math.abs(q.y - f.y) < 1 && Math.hypot(q.x - f.x, q.z - f.z) < f.r + more;
    for (f.acc += dt * 30 * k; f.acc >= 1; f.acc--) { const a = rnd(0, 6.283), q = f.r * Math.sqrt(Math.random()); flame(_a.set(f.x + Math.cos(a) * q, f.y + 0.12, f.z + Math.sin(a) * q), 0.75, 0.55); if (Math.random() < 0.12) smoke(_a.setY(f.y + 0.9), 0.7, 1.3, 0x3a3634); }
    if (boomLight.intensity < 1.6) { boomLight.position.set(f.x, f.y + 0.8, f.z); boomLight.intensity = rnd(1.2, 1.6) * k; }
    if (!guest()) for (const b of bots) if (b.burn < 1 && inside(b.pos, 0.2)) as(f.by, () => b.ignite(2.4));
    f.bite -= dt; if (f.bite <= 0 && f.mine && inside(player.pos, 0) && !player.dead) { f.bite = 0.5; hurt(4, _a.set(f.x, f.y, f.z)); player.iceHand = player.iceLeg = 0; }
  }
  for (const m of fires) if (m.visible) {
    const u = m.userData; u.t += dt; const k = u.t / u.dur; if (k >= 1) { m.visible = false; continue; }
    m.position.addScaledVector(u.v, dt); u.v.multiplyScalar(Math.exp(-3 * dt)); m.scale.setScalar(u.s * (u.grow ? 0.08 + 1.2 * k : 0.4 + 0.9 * Math.sqrt(k))); m.material.opacity = 1 - k * k; m.material.color.setRGB(1, 1 - 0.55 * k, 1 - 0.85 * k).multiplyScalar(1.7);
  }
}
// R: reach in metres. dmg falls off to a third at the edge. self: damage to the player at the centre.
// cut 'char' rips whole limbs off and burns them; 'frag' is shrapnel that takes forearms and shins. Returns how many people it reached.
// all: it hurts every player near it, not only whoever set it off.
function explode(p, R, dmg, self, cut = 'char', all = false) {
  tellHost(['boom', pack(p), R, Math.round(dmg), cut]); tellAll(['boom', pack(p), R, all ? self : 0, cut], all ? 0 : credit); const who = credit;
  const frag = cut === 'frag', joints = frag ? ['snL', 'snR', 'faL', 'faR'] : ['uaL', 'uaR', 'thL', 'thR', 'snL', 'snR']; let reached = 0;
  for (let i = 0; i < 7; i++) smoke(_a.set(p.x + rnd(-0.5, 0.5), p.y + rnd(0, 0.6), p.z + rnd(-0.5, 0.5)), R * 0.35, 1.7, 0x4a4643);
  for (let i = 0; i < 12; i++) {
    const m = fires[fireNext]; fireNext = (fireNext + 1) % fires.length; const u = m.userData;
    m.position.set(p.x + rnd(-0.3, 0.3), p.y + rnd(-0.2, 0.4), p.z + rnd(-0.3, 0.3)); m.visible = true; u.t = 0; u.grow = false; u.dur = rnd(0.3, 0.75); u.s = R * rnd(0.35, 0.65);
    u.v.set(rnd(-1, 1), rnd(0.1, 1.2), rnd(-1, 1)).multiplyScalar(R * 0.9);
  }
  boomLight.position.set(p.x, p.y + 0.8, p.z); boomLight.intensity = 5;
  burst(p, 70, UP, 5, 1.6, 0xffb14a); sfx.boom();
  ring.position.set(p.x, groundAt(p, 0.1, p.y) + 0.03, p.z); ring.visible = true; ringT = 0.45;
  const pd = Math.hypot(player.pos.x - p.x, player.pos.z - p.z, player.pos.y + 0.9 - p.y); shake = Math.min(1, shake + clamp(1.3 - pd / 14, 0.3, 1));
  if (!guest()) for (const b of bots.slice()) {
    const dx = b.pos.x - p.x, dz = b.pos.z - p.z, d = Math.hypot(dx, dz, Math.max(0, p.y - b.pos.y - 1.8, b.pos.y - p.y));
    if (d >= R || b.enter || !b.alive) continue;
    reached++; b.by = credit;
    const k = 1 - 0.67 * d / R, dir = new V3(dx / (d || 1), 0.75, dz / (d || 1)).normalize(), T0 = b.segs.torso;
    T0.hp -= dmg * k; for (const n in b.segs) stain(b.segs[n]);
    if (frag) for (let i = 0; i < 5; i++) { const q = b.jp(pick(['shL', 'shR', 'hipL', 'hipR', 'hd'])); spray(q, dir, 16, 4, 0.6); mist(q, 0.5, dir); }
    if (k > (frag ? 0.42 : 0.5)) for (const n of joints) if (Math.random() < (frag ? k * 0.85 : (k - 0.35) * 1.1)) b.sever(n, dir, 7 * k, cut);
    if (T0.hp <= 0) b.die(b.jp('hipL'), dir, (frag ? 9 : 13) * k, false, cut);
    else { b.kb.x += dir.x * 9 * k; b.kb.z += dir.z * 9 * k; b.stagger = Math.max(b.stagger, 0.5); b.fl.vp -= 3 * k; b.atk = 0; }
  }
  for (const B of bodies.slice()) if (B.torso && !B.fade && !B.fx && B.pts[0].p.distanceTo(p) < R * 0.4) for (const n of joints) if (Math.random() < 0.35) detach(B, n, UP, 6, cut);
  for (const B of bodies) {
    let any = false;
    for (const pt of B.pts) {
      const d = pt.p.distanceTo(p); if (d >= R || pt.pin) continue;
      _a.copy(pt.p).sub(p); _a.y += 0.9; _a.normalize(); pt.p.addScaledVector(_a, 7 * (1 - d / R) * SUB * Math.min(1, pt.w + 0.3)); collidePt(pt, false); any = true;
    }
    if (any) wake(B);
  }
  if (!guest()) for (const b of barrels) if (Math.hypot(b.x - p.x, b.z - p.z) < R) pending.push({ t: rnd(0.12, 0.28), fn: () => as(who, () => blowBarrel(b)) });
  for (const g of nades) if (g.p.distanceTo(p) < R * 0.8) pending.push({ t: rnd(0.08, 0.2), fn: () => blowNade(g) });
  if (self && pd < R && !player.dead) {   // thrown by the blast, which also makes rocket jumps work
    const k = 1 - pd / R, dx = player.pos.x - p.x, dz = player.pos.z - p.z, d = Math.hypot(dx, dz) || 1;
    player.vel.x += dx / d * 7 * k; player.vel.z += dz / d * 7 * k; player.vy = Math.max(player.vy, 0) + 13 * k; player.ground = false;
    if (pd < R * 0.8) hurt(self * k, p);
  }
  return reached;
}

/* ---------- things that fly: rockets, crossbow bolts, frost balls, grenades ---------- */
// Scarce ammo. start, max, and how much a new wave or an ammo box gives back. Practice never runs out.
const STOCK = { rocket: { start: 4, max: 8, wave: 2, box: 2 }, bolt: { start: 12, max: 20, wave: 5, box: 4 }, ball: { start: 2, max: 3, wave: 1, box: 1 }, nade: { start: 3, max: 5, wave: 1, box: 1 }, blade: { start: 8, max: 12, wave: 3, box: 3 } };
const stock = {};
function fillStock(how) { for (const k in STOCK) stock[k] = how === 'start' ? STOCK[k].start : Math.min(STOCK[k].max, stock[k] + STOCK[k][how]); hudDirty = true; }
const freeAmmo = () => S.mode === 'practice';

const shots = [], stuck = [], nades = [], pray = new T.Raycaster(); pray.layers.enable(LAY_HIT);
const boltMat = new T.MeshBasicMaterial({ color: 0xff7a2a }), frostGlow = new T.SpriteMaterial({ map: mistTex, color: 0x6fd4ff, transparent: true, blending: T.AdditiveBlending, depthWrite: false });
const frostBall = (r, glow) => { const g = new T.Group(), c = new T.Mesh(shardGeo, frostMat), h = new T.Sprite(frostGlow); c.scale.setScalar(r); h.scale.setScalar(glow); g.add(c, h); return g; };
const shotLight = new T.PointLight(0xffffff, 0, 9, 2); scene.add(shotLight);
const glowSprite = (hex, s) => { const m = new T.Sprite(new T.SpriteMaterial({ map: mistTex, color: hex, transparent: true, blending: T.AdditiveBlending, depthWrite: false })); m.scale.setScalar(s); return m; };
const hotRim = new T.MeshBasicMaterial({ color: 0xffa24a });
const SHOT = {   // how each one looks and moves; +Z is forward
  rocket: { speed: 20, life: 6, make() { const g = new T.Group(), b = cyl(0.045, 0.42, gSand, 0, 0, 0), n = cyl(0.03, 0.1, gHi, 0, 0, 0.25); b.rotation.x = n.rotation.x = Math.PI / 2; g.add(b, n, box(0.2, 0.01, 0.1, gMetal, 0, 0, -0.18), box(0.01, 0.2, 0.1, gMetal, 0, 0, -0.18)); const f = glowSprite(0xffa040, 0.7); f.position.z = -0.28; g.add(f); return g; } },
  bolt: { speed: 46, life: 4, make() { const g = new T.Group(); g.add(box(0.016, 0.016, 0.62, boltMat, 0, 0, 0), box(0.05, 0.004, 0.09, gMetal, 0, 0, -0.27), box(0.004, 0.05, 0.09, gMetal, 0, 0, -0.27)); return g; } },
  pulse: { speed: 46, life: 1.6, make: () => frostBall(0.06, 0.5) },
  ball: { speed: 19, life: 6, make: () => frostBall(0.17, 1.3) },
  spear: { speed: 46, life: 0.8, make: () => spearMesh(0.7) },
  blade: { speed: 27, life: 3, make() { const g = new T.Group(), b = bladeMesh(0.4, hotRim); g.add(b); g.userData.spin = b; return g; } },
};
function launchShot(kind, dir, w) {
  const d = SHOT[kind], m = d.make(), eye = camera.getWorldPosition(new V3()), p = eye.clone().addScaledVector(dir, 0.2);
  // The shot flies from the eye so it lands on the crosshair; the model starts at the muzzle and slides onto that path.
  const s = { kind, w, m, p, v: dir.clone().multiplyScalar(d.speed), off: muzzleWorld().sub(p), life: d.life, age: 0, bounces: 0, seen: new Set(), carry: null, scored: false };
  scene.add(m); shots.push(s); poseShot(s); return s;
}
function poseShot(s) { s.m.position.copy(s.p).addScaledVector(s.off, Math.exp(-s.age * 9)); _c.copy(s.m.position).add(s.v); if (s.kind === 'blade') _c.y = s.m.position.y; s.m.lookAt(_c); }   // a blade always lies flat, however you aim
function endShot(s, keep) { const i = shots.indexOf(s); if (i >= 0) shots.splice(i, 1); if (!keep) scene.remove(s.m); }
function dropCarry(s) { if (s.carry) { s.carry.pt.pin = null; wake(s.carry.B); s.carry = null; } }
function scoreHit(s) { if (!s.scored) { s.scored = true; stats.hits++; } }
function keepBolt(m) { stuck.push(m); if (stuck.length > 24) { const o = stuck.shift(); if (o.parent) o.parent.remove(o); } }

// First thing between two points. flesh: false ignores people.
function sweep(from, dir, len, flesh, seen, not) {
  pray.set(from, dir); pray.far = len;
  for (const h of pray.intersectObjects(flesh ? statics.concat(Array.from(parts)) : statics, false)) {
    const ref = h.object.userData.ref; if (h.object === not || (ref && seen && seen.has(ref.owner))) continue;
    return { ref, p: h.point, d: h.distance, o: h.object, n: h.face ? h.face.normal.clone().transformDirection(h.object.matrixWorld) : dir.clone().negate() };
  }
  return null;
}
// A blade is wide: it also hits what is a little to the left or right of its path.
function sweepBlade(s, dir, len) {
  let h = sweep(s.p, dir, len, true, s.seen); const l = Math.hypot(dir.x, dir.z) || 1;
  for (const k of [-0.26, 0.26]) { const q = sweep(_d.set(s.p.x - dir.z / l * k, s.p.y, s.p.z + dir.x / l * k), dir, h ? h.d : len, true, s.seen); if (q && q.ref && (!h || q.d < h.d)) h = q; }
  return h;
}
// The launcher paints a red dot where you aim, and rockets in the air fly to it until you put the launcher away.
const dot = new T.Sprite(new T.SpriteMaterial({ transparent: true, depthTest: false, depthWrite: false, fog: false, map: tex(64, 64, g => {
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 31); r.addColorStop(0, '#fff0ea'); r.addColorStop(0.16, '#ff5a48'); r.addColorStop(0.3, '#ff1408'); r.addColorStop(0.42, 'rgba(255,20,8,.4)'); r.addColorStop(1, 'rgba(255,20,8,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64);
}) })), dotAt = new V3(); dot.visible = false; dot.renderOrder = 5; scene.add(dot);
function updateDot() {
  dot.visible = started && !player.dead && S.weapon === 4; if (!dot.visible) return;
  const o = new V3(), d = new V3(); aimRay(o, d);
  const h = sweep(o, d, 90, true, null); dotAt.copy(h ? h.p : o.clone().addScaledVector(d, 90));
  dot.position.copy(dotAt).addScaledVector(d, -0.05); dot.scale.setScalar((0.05 + 0.034 * o.distanceTo(dotAt)) * camera.fov / BASE_FOV * rnd(0.92, 1.08));
}
function steer(s, dt) {
  if (!dot.visible) return;
  const want = dotAt.clone().sub(s.p);
  if (want.length() < 0.6) return; want.normalize();
  const cur = s.v.clone().normalize(), sp = s.v.length(), a = cur.angleTo(want); if (a < 1e-3) return;
  s.v.copy(cur.lerp(want, Math.min(1, 8 * dt / a)).normalize().multiplyScalar(sp));
}
// A blade that would hit the body takes a limb instead: an arm when it comes in high, a leg when low, whatever is left after that.
function bladeLimb(o, ref, p) {
  if (!(o instanceof Bot) || !o.alive || o.tank || ref.name !== 'torso') return ref;
  const near = (o.jp('shL').distanceTo(p) < o.jp('shR').distanceTo(p)) ? ['L', 'R'] : ['R', 'L'], high = p.y > o.jp('hipL').y + 0.2 * o.k;
  for (const k of high ? ['ua', 'th'] : ['th', 'ua']) for (const q of near) if (o.segs[k + q].on) return o.segs[k + q];
  return ref;
}
function hitFlesh(s, h, dir) {
  const { p, n } = h, ref = s.kind === 'blade' ? bladeLimb(h.ref.owner, h.ref, p) : h.ref, o = ref.owner, w = soft(s.w, h.o); scoreHit(s); s.seen.add(o); lastTorn = null;
  if (s.kind === 'pulse') { burst(p, 12, n, 2.4, 0.8, 0xc8f3ff); smoke(p, 0.4, 0.6, 0xcfefff); throwIce(p, n, 2, 2); }
  else bloodHit(ref, p, n, dir, w, true);
  partHit(ref, p, dir, w);
  if (s.kind === 'bolt') lightning(p, o);
  if (lastTorn) s.seen.add(lastTorn);
  if (s.kind === 'blade') {   // cuts straight through, the first two times both arms or both legs at once, and flies on
    const k = ref.name.slice(0, 2) + (ref.name[2] === 'L' ? 'R' : 'L'), other = o instanceof Bot && o.alive && ref.name.length === 3 && o.segs[k];
    if (other && other.on && (s.dull || 0) < 2) { lastTorn = null; partHit(other, o.jp(BURNS[k]), dir, w); if (lastTorn) s.seen.add(lastTorn); }
    s.dull = (s.dull || 0) + 1; s.w = Object.assign({}, s.w, { dmg: s.w.dmg * 0.85 });   // every cut takes force out of the blade
    spray(p, dir, 40, 7, 0.2); return;
  }
  if (s.kind === 'pulse') { if (++s.bounces >= w.pierce) endShot(s); return; }
  if (s.kind === 'spear') { reelIn(s, ref, o, p, dir); return; }
  // A bolt drags off whatever it broke loose; otherwise it stays in the wound.
  const B = lastTorn || (o instanceof Bot || o.fade ? null : o);
  if (B) {
    const from = B.torso ? B.pts.filter(t => t === B.P.shL || t === B.P.shR || t === B.P.hd) : B.pts;
    let pt = null, best = 1e9; for (const t of from) { const q = t.p.distanceToSquared(p); if (q < best) { best = q; pt = t; } }
    s.carry = { B, pt }; s.v.setLength(B.torso ? 19 : 30); s.life = 1.6; pt.pin = s.p.clone(); wake(B); sfx.thunk();
  } else { ref.vis.updateWorldMatrix(true, false); s.m.position.copy(p).addScaledVector(dir, -0.12); ref.vis.attach(s.m); keepBolt(s.m); endShot(s, true); sfx.thunk(); }
}
// Crossbow: the bolt is charged and jumps to people close by.
function lightning(p, from) {
  const near = bots.filter(b => b !== from && !b.enter && b.alive).map(b => ({ b, q: b.jp('hd') })).filter(o => o.q.distanceTo(p) < 6 && clearLine(p.x, p.y, p.z, o.q.x, o.q.y, o.q.z)).sort((a, b) => a.q.distanceTo(p) - b.q.distanceTo(p)).slice(0, 3);
  let a = p.clone(); for (const { b, q } of near) {
    zap(a, q); burst(q, 14, UP, 2.4, 1.2, 0xa8c8ff); const d = q.clone().sub(a).normalize(); b.jolt({ stagger: 1.3, vp: -2.5, vr: rnd(-3, 3), hp: b.frozen > 0 ? 120 : 45, d: [d.x, d.y, d.z], J: 2 }); a = q;
  }
  if (near.length) { sfx.zap(); shake = Math.min(1, shake + 0.2); }
}
function hitWall(s, h, dir) {
  if (h.o.userData.barrel) { scoreHit(s); dropCarry(s); if (s.kind !== 'ball') endShot(s); blowBarrel(h.o.userData.barrel); if (s.kind !== 'ball') return; }
  if (s.kind === 'pulse') { burst(h.p, 9, h.n, 2.2, 0.8, 0xc8f3ff); smoke(h.p, 0.4, 0.7, 0xcfefff); throwIce(h.p, h.n, 2, 2); endShot(s); return; }
  if (s.kind === 'bolt') {
    if (!s.carry && s.bounces < 3 && -dir.dot(h.n) < 0.5) { s.bounces++; s.v.reflect(h.n).multiplyScalar(0.85); s.seen.clear(); burst(h.p, 14, h.n, 2.6, 0.7, 0xffa24a); sfx.ping(); return; }
    burst(h.p, 12, h.n, 2, 0.8, 0xffa24a); s.age = 9; s.p.copy(h.p).addScaledVector(dir, -0.2); poseShot(s); keepBolt(s.m); endShot(s, true); sfx.thunk();
    if (s.carry) { const { B, pt } = s.carry; pt.pin = h.p.clone().addScaledVector(h.n, pt.r + 0.02); B.pinned = true; wake(B); backSplat(h.p.clone().addScaledVector(h.n, 0.1), dir, 5); pop(B.torso ? 'PINNED' : 'LIMB PINNED', 0.9); }
    return;
  }
  if (s.kind === 'blade') {
    burst(h.p, 18, h.n, 3, 0.7, 0xffc46b); sfx.ping();
    if (s.bounces++ < 3) {   // off the wall and towards whoever is nearest on that side
      s.v.reflect(h.n); s.seen.clear(); const sp = s.v.length(); let near = null, bd = 20;
      for (const b of bots) if (!b.enter && b.alive) { const q = b.jp('hipL'); q.y += 0.1; const d = q.distanceTo(s.p); if (d < bd && q.clone().sub(s.p).dot(h.n) > 0.2) { bd = d; near = q; } }
      if (near) s.v.normalize().lerp(near.sub(s.p).normalize(), 0.45); s.v.setLength(sp * 0.93); return;
    }
    restBlade(s, h.p); return;
  }
  if (s.kind === 'spear') {   // holds in the wall and pulls you over
    burst(h.p, 14, h.n, 2.4, 0.8, 0xffe2b0); s.age = 9; s.p.copy(h.p).addScaledVector(dir, -0.25); poseShot(s); keepBolt(s.m); endShot(s, true); sfx.thunk();
    if (h.p.distanceTo(player.pos) > 2.5) { player.hook = { p: h.p.clone(), t: 1.6 }; reel = { m: s.m, t: 1.6 }; sfx.leap(); } return;
  }
  // Energy ball: bounce, leaning towards the nearest person.
  s.v.reflect(h.n); burst(h.p, 16, h.n, 2.6, 0.8, 0xc8f3ff); throwIce(h.p, h.n, 4, 2.5); sfx.ping(); const sp = SHOT.ball.speed;
  let near = null, bd = 26; for (const b of bots) if (!b.enter) { const d = b.pos.distanceTo(s.p); if (d < bd) { bd = d; near = b; } }
  if (near) { _a.set(near.pos.x, near.pos.y + near.torsoY + 0.2, near.pos.z).sub(s.p).normalize(); if (_a.dot(h.n) > 0.1) s.v.normalize().lerp(_a, 0.55); }
  s.v.setLength(sp);
  if (++s.bounces > 9) popBall(s);
}
// Harpoon: people come to you, dead or alive. You go to whoever is too heavy.
let reel = null; const rope = new T.Mesh(geoBox, new T.MeshBasicMaterial({ color: 0x2a2018 })); rope.visible = false; rope.frustumCulled = false; scene.add(rope);
function reelIn(s, ref, o, p, dir) {
  const B = o instanceof Bot && o.alive ? null : lastTorn || (o instanceof Bot || o.fade ? null : o);
  if (ref.vis.parent) { ref.vis.updateWorldMatrix(true, false); s.m.position.copy(p).addScaledVector(dir, -0.2); ref.vis.attach(s.m); keepBolt(s.m); endShot(s, true); reel = { m: s.m, t: 0.8 }; } else endShot(s);
  sfx.thunk(); if (B) { const c = player.pos.clone().sub(B.pts[0].p), l = c.length(); c.y += 1 + l * 0.35; kick(B, c.normalize(), Math.min(17, 3 + l * 1.3), 0.3); return; }
  if (!o.alive) return; if (o.tank) { player.hook = { bot: o, p: p.clone(), t: 1.4 }; reel.t = 1.4; sfx.leap(); } else { o.yank(player.pos); if (o.pos.distanceTo(player.pos) > 3) pop('REELED IN', 0.8); }
}
// The rope pulls until you are there, or until you jump off. At the end you hop up, which gets you over a ledge.
function pulled(dt) {
  const h = player.hook; if (!h) return; h.t -= dt; h.on = (h.on || 0) + dt; if (h.bot) { if (!h.bot.alive) { player.hook = null; return; } h.p.copy(h.bot.jp('shL')); }
  const x = h.p.x - player.pos.x, y = h.p.y - player.pos.y - 1.1, z = h.p.z - player.pos.z, l = Math.hypot(x, y, z), end = h.bot ? 2.6 : 1.3;
  if (l < end || h.t <= 0 || (keys.Space && h.on > 0.15)) { player.hook = null; if (reel) reel.t = 0; player.vy = h.bot ? 3 : Math.max(player.vy, 7.5); if (l < end) { const k = h.bot ? 0.1 : 0.3; player.vel.x *= k; player.vel.z *= k; } player.ground = false; return; }
  const v = Math.min(24, 10 + h.on * 40); player.vel.x = x / l * v; player.vel.z = z / l * v; player.vy = y / l * v + JUMP_G * dt; player.ground = false;
}
function updateRope(dt) {
  const s = shots.find(s => s.kind === 'spear'); if (reel && (reel.t -= dt) <= 0) reel = null; const m = s ? s.m : reel && inScene(reel.m) ? reel.m : null;
  rope.visible = !!m && started && !player.dead; if (!rope.visible) return;
  const a = S.weapon === 11 ? muzzleWorld() : new V3(player.pos.x, player.pos.y + 1, player.pos.z), b = m.getWorldPosition(new V3()); rope.position.copy(a).add(b).multiplyScalar(0.5); rope.lookAt(b); rope.scale.set(0.018, 0.018, a.distanceTo(b));
}
function restBlade(s, at) { s.age = 9; s.p.copy(at); poseShot(s); s.m.userData.blade = true; keepBolt(s.m); endShot(s, true); sfx.thunk(); }   // stays there to be picked up
function popBall(s) {   // ends in a cold blast that freezes everyone near it, and your hands too
  for (const b of bots) if (!b.enter && b.pos.distanceTo(_a.set(s.p.x, s.p.y - 0.9, s.p.z)) < 4) b.freeze(4);
  if (player.pos.distanceTo(_a.set(s.p.x, s.p.y - 0.9, s.p.z)) < 3.5) chillPlayer(0.7, 0.7);
  throwIce(s.p, UP, 24, 5); for (let i = 0; i < 8; i++) smoke(_a.set(s.p.x + rnd(-1.5, 1.5), s.p.y + rnd(-0.4, 0.6), s.p.z + rnd(-1.5, 1.5)), 1.5, 1.3, 0xd8f2ff);
  burst(s.p, 50, UP, 3.5, 1.6, 0xc8f3ff); ring.position.set(s.p.x, groundAt(s.p, 0.1, s.p.y) + 0.03, s.p.z); ring.visible = true; ringT = 0.45; sfx.shock(); sfx.freeze(); endShot(s); }
function blowRocket(s, at) { endShot(s); burnGround(at, 2.3, 4.5); if (explode(at, 4.2, s.w.dmg, 26, 'char')) scoreHit(s); }
function ballTouch(s) {
  for (const b of bots.slice()) {
    if (b.enter || s.seen.has(b) || Math.hypot(b.pos.x - s.p.x, b.pos.z - s.p.z) > 0.75 || s.p.y > b.pos.y + b.torsoY + 1.05 || s.p.y < b.pos.y - 0.2) continue;
    scoreHit(s); s.seen.add(b); b.freeze(5);
  }
  for (const B of bodies.slice()) if (!B.fade && B.pts.some(t => t.p.distanceToSquared(s.p) < 0.2)) iceBody(B);
}
function updateShots(dt) {
  let lit = null; updateDot();
  for (const s of shots.slice()) {
    if (dt <= 0) break;
    s.life -= dt; s.age += dt;
    if (s.life <= 0) { dropCarry(s); if (s.kind === 'rocket') blowRocket(s, s.p.clone()); else if (s.kind === 'ball') popBall(s); else if (s.kind === 'blade') { s.v.y = 0; restBlade(s, s.p.setY(groundAt(s.p, 0.1, s.p.y) + 0.03)); } else endShot(s); continue; }
    if (s.kind === 'rocket') { steer(s, dt); s.v.setLength(Math.min(27, s.v.length() + 10 * dt)); smoke(s.m.position, 0.34, 0.9, 0xb8b4ae); burst(s.m.position, 2, s.v.clone().normalize().negate(), 2, 0.4, 0xffa040); }
    if (s.kind === 'bolt') { s.v.y -= 6 * dt; if (Math.random() < 0.5) spark(s.p, UP, 0.4, 0.6, 0xff8a30); }
    let left = dt;
    for (let i = 0; i < 4 && left > 1e-5 && shots.includes(s); i++) {
      const sp = s.v.length(), dir = s.v.clone().divideScalar(sp), len = sp * left;
      const h = s.kind === 'blade' ? sweepBlade(s, dir, len) : sweep(s.p, dir, len, s.kind !== 'ball' && !s.carry, s.seen);
      if (!h) { s.p.addScaledVector(dir, len); break; }
      left -= h.d / sp;
      if (s.kind === 'rocket') { blowRocket(s, h.p.clone().addScaledVector(h.n, 0.15)); break; }
      if (s.kind === 'blade' && h.ref) s.p.addScaledVector(dir, h.d); else s.p.copy(h.p);
      if (h.ref) hitFlesh(s, h, dir); else { s.p.addScaledVector(h.n, s.kind === 'ball' ? 0.05 : 0.01); hitWall(s, h, dir); }
    }
    if (!shots.includes(s)) continue;
    if (s.kind === 'ball') {   // keep it inside when it flies over the walls
      if (Math.abs(s.p.x) > HX - 0.1) s.v.x = -Math.sign(s.p.x) * Math.abs(s.v.x); if (Math.abs(s.p.z) > HZ - 0.1) s.v.z = -Math.sign(s.p.z) * Math.abs(s.v.z); if (s.p.y > WALL_H + 2) s.v.y = -Math.abs(s.v.y);
      ballTouch(s);
    }
    if (s.carry) s.carry.pt.pin.copy(s.p);
    poseShot(s); if (s.kind === 'blade') { s.m.userData.spin.rotation.y += dt * 10; for (const [k, h] of [['x', HX - 0.3], ['z', HZ - 0.3]]) if (Math.abs(s.p[k]) > h) { s.p[k] = clamp(s.p[k], -h, h); s.v[k] = -Math.sign(s.p[k]) * Math.abs(s.v[k]); }   // never over the wall
      if (s.age > 0.15 && Math.random() < 0.5) spark(s.p, UP, 0.4, 0.6, 0xffa24a); } else if (s.kind !== 'pulse' && s.kind !== 'spear') lit = s; else if (Math.random() < 0.5) spark(s.m.position, UP, 0.3, 1, 0xc8f3ff);
    if (s.kind === 'pulse' || s.kind === 'ball') s.m.children[0].rotation.z += dt * 14;
    if (s.kind === 'ball') { s.m.children[1].scale.setScalar(rnd(1.1, 1.5)); smoke(s.p, 0.5, 0.6, 0xcfefff); }
  }
  if (lit) { shotLight.position.copy(lit.m.position); shotLight.color.setHex(lit.kind === 'ball' ? 0x46d8ff : 0xff9a40); }
  shotLight.intensity = lit ? (lit.kind === 'bolt' ? 0.8 : 2.2) : 0;
}
// Frost gunners throw slow, visible balls at your hands or your legs. Get out of the way.
const foes = [];
const rockMat = new T.MeshStandardMaterial({ color: col(0x8d8578), roughness: 0.95, flatShading: true });
const rockMesh = r => { const m = new T.Group(), a = new T.Mesh(gibGeo, rockMat); a.scale.set(r, r * 0.8, r * 0.9); a.castShadow = true; m.add(a); return m; };
// kind 'frost' flies straight and freezes; 'rock' falls in an arc and knocks you over.
const cardMats = [new T.MeshStandardMaterial({ color: col(0xf2eee2), emissive: col(0x6a5a80), roughness: 0.6 }), new T.MeshStandardMaterial({ color: col(0xd01c30), emissive: col(0x701020), roughness: 0.6 })];
const cardMesh = () => { const m = new T.Group(), g = new T.Group(); for (const [i, w, h, d] of [[0, 0.2, 0.012, 0.28], [1, 0.07, 0.016, 0.07]]) { const c = new T.Mesh(geoBox, cardMats[i]); c.scale.set(w, h, d); if (i) c.rotation.y = 0.785; g.add(c); } m.add(g); return m; };
function addFoe(kind, p, v, from) { const m = kind === 'rock' ? rockMesh(0.34) : kind === 'card' ? cardMesh() : frostBall(0.1, 0.9); m.position.copy(p); scene.add(m); foes.push({ kind, p, m, v, life: 3.5, from }); tellAll(['foe', kind, pack(p), pack(v), pack(from)]); if (kind === 'frost') { burst(p, 10, UP, 1.6, 1, 0xc8f3ff); sfx.shot(6); } else sfx.swing(); }
function throwRock(b, foe, hand, dist) {
  const p = b.jp('ha' + hand); p.y += 0.35; const t = clamp(dist / 17, 0.45, 2), g = 11, to = new V3(foe.pos.x + foe.vel.x * t * 0.55, foe.pos.y + 0.9, foe.pos.z + foe.vel.z * t * 0.55).sub(p);
  addFoe('rock', p, new V3(to.x / t, to.y / t + g * t / 2, to.z / t), b.pos.clone());
}
// The shock from a brute's fists runs along the ground: anyone in the air is safe.
function quake(p, R, dmg) {
  tellAll(['qk', pack(p), R, dmg]);
  for (let i = 0; i < 14; i++) { const a = i / 14 * 6.283; smoke(_a.set(p.x + Math.cos(a) * R * 0.55, p.y + 0.2, p.z + Math.sin(a) * R * 0.55), 1.2, 1, 0xb8a084); }
  burst(p, 40, UP, 4, 1.4, 0xd8c09a); ring.position.set(p.x, p.y + 0.04, p.z); ring.visible = true; ringT = 0.45; sfx.thud(0.3); sfx.shock();
  const d = Math.hypot(player.pos.x - p.x, player.pos.z - p.z); shake = Math.min(1, shake + clamp(1.1 - d / 16, 0, 0.9));
  if (d < R && Math.abs(player.pos.y - p.y) < 0.5 && player.ground && !player.dead) { hurt(dmg, p); player.vy = 6; player.ground = false; player.vel.x += (player.pos.x - p.x) / (d || 1) * 7; player.vel.z += (player.pos.z - p.z) / (d || 1) * 7; }
}
function throwFrost(b, dist, player) {
  const p = b.N.elR.localToWorld(new V3(0, -0.5, 0.045)), sp = 15, t = dist / sp;
  const to = new V3(player.pos.x + player.vel.x * t * 0.6, player.pos.y + (Math.random() < 0.5 ? 1.25 : 0.5), player.pos.z + player.vel.z * t * 0.6);
  addFoe('frost', p, to.sub(p).normalize().multiplyScalar(sp), b.pos.clone());
}
function updateFoes(dt) {
  if (dt > 0) for (const f of foes.slice()) {
    f.life -= dt; const rock = f.kind === 'rock'; if (rock) f.v.y -= 11 * dt; const len = f.v.length() * dt, d = f.v.clone().normalize(), h = sweep(f.p, d, len, false, null); let end = f.life <= 0 || !!h;
    f.p.addScaledVector(d, h ? h.d : len); f.m.position.copy(f.p); if (f.kind === 'card') f.m.children[0].rotation.y += dt * 22; else f.m.children[0].rotation.z += dt * 12; if (rock) f.m.children[0].rotation.x += dt * 7; else if (Math.random() < 0.6) spark(f.p, UP, 0.4, 1, f.kind === 'card' ? 0xc878ff : 0xc8f3ff);
    const y = f.p.y - player.pos.y;
    if (!player.dead && y > -0.1 && y < 1.9 && Math.hypot(f.p.x - player.pos.x, f.p.z - player.pos.z) < (rock ? 0.75 : 0.5)) { end = true; if (rock) { hurt(20, f.from); player.vel.addScaledVector(_a.set(f.v.x, 0, f.v.z).normalize(), 6); shake = 1; } else if (f.kind === 'card') hurt(9, f.from); else { const hand = y > 0.85; hurt(6, f.from); chillPlayer(hand ? 1 : 0.15, hand ? 0.15 : 1); pop(hand ? 'HANDS FROZEN' : 'LEGS FROZEN', 1.1); } }
    if (end && rock) { for (let i = 0; i < 5; i++) smoke(_a.set(f.p.x + rnd(-0.4, 0.4), f.p.y + rnd(0, 0.5), f.p.z + rnd(-0.4, 0.4)), 0.8, 1, 0xb8a084); burst(f.p, 24, UP, 4, 1.4, 0xd8c09a); sfx.thud(0.15); scene.remove(f.m); foes.splice(foes.indexOf(f), 1); }
    else if (end && f.kind === 'card') { burst(f.p, 10, UP, 2, 0.8, 0xc878ff); scene.remove(f.m); foes.splice(foes.indexOf(f), 1); }
    else if (end) { burst(f.p, 14, UP, 2, 1, 0xc8f3ff); smoke(f.p, 0.6, 0.7, 0xcfefff); if (h) throwIce(f.p, h.n, 4, 2); scene.remove(f.m); foes.splice(foes.indexOf(f), 1); }
  }
}
// Frozen hands fire and reload slower; frozen legs run slower. Both thaw in about four seconds.
function chillPlayer(hand, leg) { if (player.dead) return; player.iceHand = Math.max(player.iceHand, hand); player.iceLeg = Math.max(player.iceLeg, leg); sfx.freeze(); }
// Pulse rifle, right click: a big frost ball that bounces around and freezes whoever it touches.
function altFire() {
  if (WEAPONS[S.weapon].alt !== 'ball' || real < nextShot || swapT > 0 || reloadT > 0 || player.dead) return;
  if (!freeAmmo() && stock.ball <= 0) { pop('NO FROST BALLS', 0.9); sfx.click(); return; }
  if (!freeAmmo()) stock.ball--;
  const o = new V3(), d = new V3(); aimRay(o, d);
  stats.shots++; nextShot = real + 0.7; launchShot('ball', d, modded(S.weapon)); shareShot(6, []);
  recoil = 1; viewKick += 0.06; shake = Math.min(1, shake + 0.45); flashT = 0.07; flashLight.intensity = 2.4; sfx.ball(); hudDirty = true;
}

// Grenades (Q). They bounce, roll and go off after the fuse, or at once when shot.
let nextNade = 0;
const nadeMat = new T.MeshStandardMaterial({ color: 0x3f4a34, roughness: 0.6 }), nadeLamp = new T.MeshBasicMaterial({ color: 0xff2a1a }), NR = 0.06;
function throwNade() {
  if (real < nextNade || player.dead) return;
  if (!freeAmmo() && stock.nade <= 0) { pop('NO GRENADES', 0.9); sfx.click(); return; }
  if (!freeAmmo()) stock.nade--;
  nextNade = real + 0.55; const o = new V3(), d = new V3(); aimRay(o, d);
  const m = new T.Group(), hit = new T.Mesh(geoSph, nadeMat); m.add(sph(NR, nadeMat, 0, 0, 0), cyl(0.022, 0.05, gSteel, 0, 0.07, 0), sph(0.018, nadeLamp, 0.05, 0.03, 0));
  hit.scale.setScalar(0.17); hit.visible = false; m.add(hit);   // larger than it looks, so it can be shot in the air
  const g = { nade: true, live: true, m, hit, p: o.addScaledVector(d, 0.35), v: d.multiplyScalar(16).add(new V3(player.vel.x * 0.7, 3, player.vel.z * 0.7)), t: 2.1, beep: 0, armed: false };
  hit.userData.barrel = g; m.position.copy(g.p); scene.add(m); nades.push(g); recoil = Math.max(recoil, 0.6); sfx.swing(); hudDirty = true;
}
function takeNade(g) { g.live = false; scene.remove(g.m); let i = nades.indexOf(g); if (i >= 0) nades.splice(i, 1); i = statics.indexOf(g.hit); if (i >= 0) statics.splice(i, 1); }
function blowNade(g) { if (!g.live) return; takeNade(g); explode(g.p.clone().setY(Math.max(0.25, g.p.y)), 4, 170 * (1 + 0.2 * lvl('dmg')), 36, 'frag'); }
function updateNades(dt) {
  if (dt <= 0) return;
  for (const g of nades.slice()) {
    if (!g.live) continue;
    g.t -= dt; g.beep -= dt; if (g.beep <= 0) { g.beep = clamp(g.t * 0.22, 0.07, 0.4); sfx.beep(); }
    g.m.children[2].visible = g.beep < 0.06 || g.t < 0.4;
    if (g.t <= 0) { blowNade(g); continue; }
    if (!g.armed && g.t < 1.85) { g.armed = true; statics.push(g.hit); }
    g.v.y -= 9.8 * dt;
    const len = g.v.length() * dt;
    if (len > 1e-6) {
      const dir = g.v.clone().normalize(), h = sweep(g.p, dir, len + NR, false, null, g.hit);
      if (h) { g.p.copy(h.p).addScaledVector(h.n, NR); if (g.v.length() > 1.5) sfx.ping(); const vn = g.v.dot(h.n); g.v.addScaledVector(h.n, -vn * 1.42).multiplyScalar(h.n.y > 0.7 ? 0.8 : 0.9); }
      else g.p.addScaledVector(dir, len);
    }
    if (g.p.y < NR) { g.p.y = NR; g.v.y = Math.abs(g.v.y) * 0.3; g.v.x *= Math.exp(-3 * dt); g.v.z *= Math.exp(-3 * dt); }
    g.p.x = clamp(g.p.x, -HX + NR, HX - NR); g.p.z = clamp(g.p.z, -HZ + NR, HZ - NR);
    for (const b of bots) if (!b.enter && g.p.y < b.pos.y + b.torsoY + 0.8 && g.p.y > b.pos.y) { const dx = g.p.x - b.pos.x, dz = g.p.z - b.pos.z, d = Math.hypot(dx, dz) || 1, vn = (g.v.x * dx + g.v.z * dz) / d; if (d < 0.32 && vn < 0) { g.v.x -= dx / d * vn * 1.3; g.v.z -= dz / d * vn * 1.3; } }
    g.m.position.copy(g.p); g.m.rotation.x += g.v.length() * dt * 5; g.m.updateMatrixWorld(true);
  }
}
function clearShots() {
  while (shots.length) endShot(shots[0]); reel = player.hook = blow = null; rope.visible = false;
  while (nades.length) takeNade(nades[0]);
  while (foes.length) scene.remove(foes.pop().m); burning.length = 0; heat = 0;
  for (const m of stuck) if (m.parent) m.parent.remove(m); stuck.length = 0;
  for (const m of gibList) m.visible = false; for (const m of smokes) m.visible = false;
  shotLight.intensity = 0; nextNade = 0; fillStock('start');
}

/* ---------- upgrades: pick one of three after each wave ---------- */
const PERKS = {
  dmg: ['Hollow points', '+20% damage with every gun', 5], rate: ['Light trigger', 'Every gun fires 15% faster', 3], mag: ['Big magazines', '+40% bullets per magazine', 3],
  hands: ['Fast hands', 'Reload 20% faster', 3], pierce: ['Steel core', 'Bullets go through one more raider', 3], vamp: ['Bloodthirst', 'Each kill heals 4 health', 3],
  tough: ['Thick skin', '+25 maximum health, and a full heal', 4], boots: ['Light boots', 'Move 12% faster', 3], blast: ['Unstable', '+20% chance that a killed raider explodes', 3], focus: ['Cold blood', 'Slow motion lasts 50% longer', 3],
};
const maxHp = () => 100 + 25 * lvl('tough');
function offer() {
  const open = Object.keys(PERKS).filter(k => lvl(k) < PERKS[k][2]), c = [];
  while (c.length < 3 && open.length) c.push(open.splice(Math.floor(Math.random() * open.length), 1)[0]);
  G.choice = c.length ? c : null; G.pickT = 20; syncUi();
}
function choose(i) {
  const k = G.choice && G.choice[i]; if (!k) return;
  G.perks[k] = lvl(k) + 1; G.choice = null; if (!guest()) G.rest = 3;
  if (k === 'tough') player.hp = maxHp();
  if (k === 'mag') ammo.forEach((_, j) => { ammo[j] = magOf(j); });
  pop(PERKS[k][0].toUpperCase(), 1.4); sfx.good(); syncUi();
}

/* ---------- the game: waves, score, health, medkits ---------- */
const G = { wave: 0, left: 0, gap: 0, rest: 2.5, score: 0, combo: 0, comboT: 0, best: 0, perks: {}, choice: null, over: false, plan: [], pickT: 0 };
try { G.best = +localStorage.getItem('limblab.best') || 0; } catch (e) { /* storage can be blocked */ }
const kits = [];
// Impact feel. freeze: near-stop on a kill. lastKill: slow motion on a wave's final kill. shake: 0 to 1. All in real seconds.
let freeze = 0, lastKill = 0, shake = 0;
function splashLens(n) {   // blood drops on the screen from a close kill
  for (let i = 0; i < n; i++) {
    const d = document.createElement('i'), r = rnd(14, 70), a = rnd(0, 6.283), q = rnd(26, 52);
    d.style.cssText = 'left:' + (50 + Math.cos(a) * q) + '%;top:' + (50 + Math.sin(a) * q) + '%;width:' + r + 'px;height:' + r * rnd(0.9, 1.5) + 'px';
    ui.lens.appendChild(d); setTimeout(() => d.remove(), 2600);
  }
  while (ui.lens.childElementCount > 30) ui.lens.firstChild.remove();
}
// Supplies that lie at fixed spots and come back a while after you take them.
function fillSupplies() { for (const [x, z, y, k] of SUPPLY) { dropKit(x, z, k === 'ammo', y); const o = kits[kits.length - 1]; o.home = true; o.off = 0; if (k === 'mega') { o.mega = true; o.g.scale.setScalar(1.7); } } }
const loose = () => kits.filter(k => !k.home && !k.gun).length;
// A new gun: it turns in a beam of light near the player and waits until it's picked up. In co-op everyone gets their own.
const beamMat = new T.MeshBasicMaterial({ color: 0xff9a30, vertexColors: true, transparent: true, opacity: 0.26, blending: T.AdditiveBlending, depthTest: false, depthWrite: false, side: T.DoubleSide, fog: false });
const beamGeo = new T.CylinderGeometry(0.03, 0.09, 22, 10, 1, true); beamGeo.translate(0, 11, 0);
{ const a = beamGeo.attributes.position, c = new Float32Array(a.count * 3); for (let i = 0; i < a.count; i++) if (a.getY(i) < 1) c.fill(1, i * 3, i * 3 + 3); beamGeo.setAttribute('color', new T.BufferAttribute(c, 3)); }   // fades out towards the sky
const showMats = new Map(), showMat = m => showMats.get(m) || showMats.set(m, m.clone()).get(m);
function gunModel(i) {
  const g = new T.Group(), m = new T.Group(); for (const c of guns[i].children) m.add(c.clone());
  m.traverse(o => { if (o.isMesh) { o.material = showMat(o.material); o.castShadow = true; } });
  const b = new T.Box3().setFromObject(m), c = b.getCenter(new V3()), k = 1.15 / Math.max(b.max.z - b.min.z, b.max.y - b.min.y, 0.5); m.scale.setScalar(k); m.position.copy(c).multiplyScalar(-k); m.position.y += 0.85;
  g.add(m, new T.Mesh(beamGeo, beamMat)); return g;
}
function placeGun(i) {
  const F = flows[0], known = F.next.some(q => q >= 0), fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw); let best = -1, top = -1e9;
  for (let k = 0; k < NAV.x.length; k++) {
    if (NAV.y[k] > 0.1 || (known && F.next[k] < 0)) continue;
    const dx = NAV.x[k] - player.pos.x, dz = NAV.z[k] - player.pos.z, d = Math.hypot(dx, dz); if (d < 5 || d > 18 || kits.some(q => Math.hypot(q.g.position.x - NAV.x[k], q.g.position.z - NAV.z[k]) < 2.5) || PADS.some(q => Math.hypot(q.x - NAV.x[k], q.z - NAV.z[k]) < 3)) continue;
    const v = 3 * (dx * fx + dz * fz) / d - Math.abs(d - 8) + Math.random(); if (v > top) { top = v; best = k; }
  }
  const x = best < 0 ? START[0] : NAV.x[best], z = best < 0 ? START[1] : NAV.z[best], g = gunModel(i);
  g.position.set(x, 0, z); scene.add(g); kits.push({ g, y: 0, t: 1e6, gun: i }); return true;
}
// Everything up to this wave that isn't owned yet; a friend who joins late gets the earlier guns too.
function bringGuns(n) {
  const fresh = WEAPONS.map((_, i) => i).filter(i => !has(i) && wavesFor(i) <= n && !kits.some(k => k.gun === i)); if (!fresh.length) return;
  fresh.forEach(placeGun); ui.hint.textContent = 'New weapon: ' + fresh.map(i => WEAPONS[i].name).join(', ') + '. Look for the beam of light'; hintT = 8; sfx.good();
}
function takeGun(i) {
  owned[i] = true; ammo[i] = magOf(i); const k = WEAPONS[i].stock || (WEAPONS[i].alt === 'ball' ? 'ball' : ''); if (k) stock[k] = Math.max(stock[k], STOCK[k].start);
  setWeapon(i); pop(WEAPONS[i].name.toUpperCase(), 1.6); ui.hint.textContent = WEAPONS[i].tip; hintT = 5; sfx.leap(); sfx.good(); syncUi();
}
function dropKit(x, z, ammoBox, y = 0) {
  if (ammoBox) {
    const g = new T.Group(), a = mat(0x4b5638, 0.7), y = mat(0xffa21f, 0.6);
    g.add(box(0.36, 0.2, 0.2, a, 0, 0.1, 0), box(0.37, 0.04, 0.21, y, 0, 0.12, 0), box(0.14, 0.03, 0.03, a, 0, 0.215, 0));
    g.position.set(x, y, z); scene.add(g); kits.push({ g, y, t: 25, ammo: true }); return;
  }
  const g = new T.Group(), white = mat(0xe9ebe8, 0.6), green = mat(0x1f8f4d, 0.6);
  g.add(box(0.34, 0.2, 0.24, white, 0, 0.1, 0), box(0.14, 0.012, 0.045, green, 0, 0.203, 0), box(0.045, 0.013, 0.14, green, 0, 0.203, 0), box(0.12, 0.03, 0.03, green, 0, 0.225, -0.09));
  g.position.set(x, y, z); scene.add(g); kits.push({ g, y, t: 25 });
}
function onKill(b, head) {
  const at = b.jp(head ? 'h1' : 'shL'), near = at.distanceTo(camera.position);
  if (b.frozen <= 0) { spray(at, UP, head ? 70 : 35, 3.6, 0.7); mist(at, head ? 1.1 : 0.8); }
  if (b.by === net.id) reward(b, head, near);
  if (guest()) return;
  if (S.mode === 'waves' && started && !G.left && bots.length === 0 && G.rest <= 0) lastKill = 0.9;
  const drop = (x, z, a, y) => { dropKit(x, z, a, y); tellAll(['drop', +x.toFixed(2), +z.toFixed(2), a ? 1 : 0, +y.toFixed(2)]); };
  if (S.mode !== 'waves' || b.enter) return;
  if (b.tank) { drop(b.pos.x - 0.5, b.pos.z, false, b.pos.y); drop(b.pos.x + 0.5, b.pos.z, true, b.pos.y); }
  else if (loose() < 5 && Math.random() < (player.hp < 45 ? 0.4 : 0.18)) drop(b.pos.x, b.pos.z, false, b.pos.y);
  else if (loose() < 7 && Math.random() < 0.2) drop(b.pos.x, b.pos.z, true, b.pos.y);
}
// Kills in quick succession get called out loud. The browser's own voice speaks, over a deep hit.
const CALLS = { 2: 'DOUBLE KILL', 3: 'TRIPLE KILL', 4: 'QUADRUPLE KILL', 5: 'MONSTER KILL', 8: 'UNSTOPPABLE', 12: 'GODLIKE' };
let chain = 0, sayT = 0, called = '', callT = 0, voice = null;
function findVoice() {
  if (!window.speechSynthesis) return; const all = speechSynthesis.getVoices().filter(v => /^en/i.test(v.lang));
  for (const re of [/\bDavid\b/, /\bMark\b/, /\bGuy\b/, /\bDaniel\b/, /UK English Male/, /\bmale\b/i, /./]) { voice = all.find(v => re.test(v.name) && v.localService) || all.find(v => re.test(v.name)); if (voice) return; }
}
if (window.speechSynthesis) { findVoice(); speechSynthesis.addEventListener('voiceschanged', findVoice); }
function speak(text) {
  if (S.mute || !window.speechSynthesis) return;
  try { const u = new SpeechSynthesisUtterance(text.toLowerCase() + '!'); u.lang = 'en-US'; if (voice) u.voice = voice; u.pitch = 0.35; u.rate = 0.95; u.volume = 1; speechSynthesis.cancel(); speechSynthesis.speak(u); } catch (e) { /* sound is optional */ }
}
function callOut(dt) {
  if (callT > 0) { callT -= dt; if (callT <= 0) ui.call.className = ''; }
  if (sayT <= 0) return; sayT -= dt; if (sayT > 0) return;   // wait a moment, so one rocket that kills three says only "triple kill"
  ui.call.textContent = called; ui.call.className = ''; void ui.call.offsetWidth; ui.call.className = 'on' + (chain >= 5 ? ' big' : ''); callT = 1.7;
  sfx.call(Math.min(chain, 8)); speak(called);
}
// What a kill gives the player who made it.
function reward(b, head, near) {
  if (head && S.weapon === 3 && scoped() && near > 12) lastKill = Math.max(lastKill, 0.3);   // savour a long shot
  if (lvl('vamp') && !player.dead) player.hp = Math.max(player.hp, Math.min(maxHp(), player.hp + 4 * lvl('vamp')));
  if (Math.random() < 0.2 * lvl('blast')) { const p = new V3(b.pos.x, 0.8, b.pos.z); pending.push({ t: 0.15, fn: () => explode(p, 3, 170, 0) }); }
  freeze = head ? 0.075 : 0.045; shake = Math.min(1, shake + (head ? 0.5 : 0.3));
  if (near < 3.2 && b.frozen <= 0) splashLens(near < 1.8 ? 9 : 5);
  chain = G.comboT > 0 ? chain + 1 : 1; if (CALLS[chain]) { called = CALLS[chain]; sayT = 0.12; }
  G.combo = G.comboT > 0 ? Math.min(G.combo + 1, 5) : 1; G.comboT = 3.5;
  const pts = ((b.boss || b.mage ? 2500 : b.big ? 500 : b.kind === 'heavy' ? 250 : b.kind === 'gunner' ? 150 : 100) + (head ? 100 : 0)) * G.combo;
  if (guest()) tellHost(['pts', pts]); else G.score += pts; if (head) stats.heads++; stats.kills++;
  player.focus = Math.min(100, player.focus + (head ? 20 : 12)); killFlash = 0.28;
  pop((b.squashed ? 'SQUASHED ' : b.frozen > 0 ? 'SHATTERED ' : b.burn > 0 ? 'BURNED ' : head ? 'HEADSHOT ' : '') + '+' + pts + (G.combo > 1 ? '  \u00d7' + G.combo : ''), 1.1);
}
function hurt(d, from) {
  if (player.dead) return;
  player.hurt = Math.min(1, player.hurt + 0.35 + d * 0.02); sfx.hurt();
  const a = angDiff(player.yaw, Math.atan2(-(from.x - player.pos.x), -(from.z - player.pos.z)));
  player.roll = clamp(Math.sin(a), -1, 1) * 0.06; viewKick -= 0.015;
  if (S.mode !== 'waves') return;   // practice: feel it, but no damage
  player.hp -= d; hudDirty = true;
  if (player.hp <= 0) { if (net.role) goDown(); else gameOver(); }
}
function gameOver() {
  player.hp = 0; player.dead = G.over = true; G.choice = null; mouseDown = rDown = false; S.slow = 0; reloadT = 0;
  const best = !net.role && !S.all && G.score > G.best; if (best) { G.best = G.score; try { localStorage.setItem('limblab.best', G.best); } catch (e) { /* optional */ } }
  $('overScore').textContent = G.score.toLocaleString('en');
  $('overText').textContent = (net.role ? 'Your team got this far. ' : best ? 'New best. ' : 'Best ' + G.best.toLocaleString('en') + '. ') + 'Reached wave ' + G.wave + '. ' + stats.down + ' down, ' + (net.role ? stats.kills + ' by you, ' : '') + stats.heads + ' by headshot, ' + (stats.shots ? Math.round(stats.hits / stats.shots * 100) : 0) + '% accuracy.';
  if (document.pointerLockElement) document.exitPointerLock();
  syncUi();
}
function updateGame(dt) {
  for (const e of pending.slice()) { e.t -= dt; if (e.t <= 0) { pending.splice(pending.indexOf(e), 1); e.fn(); } }
  G.comboT = Math.max(0, G.comboT - dt); if (G.comboT <= 0) G.combo = 0;
  for (let i = kits.length - 1; i >= 0; i--) {
    const k = kits[i]; if (k.home) { if (k.off > 0) { k.off -= dt; k.g.visible = k.off <= 0; continue; } k.t = 1000 + clock % 1000; } else k.t -= dt;
    k.g.rotation.y += dt; k.g.position.y = k.y + 0.08 + 0.05 * Math.sin(k.t * 3); k.g.visible = k.t > 4 || Math.sin(k.t * 14) > -0.3;
    const need = k.gun ? true : k.ammo ? Object.keys(STOCK).some(q => usable(q) && stock[q] < STOCK[q].max) : player.hp < maxHp() + (k.mega ? 60 : 0);
    const got = !player.dead && need && Math.abs(player.pos.y - k.y) < 1.3 && Math.hypot(k.g.position.x - player.pos.x, k.g.position.z - player.pos.z) < (k.gun ? 1.5 : 1.1);
    if (got && k.gun) takeGun(k.gun);
    else if (got && k.ammo) { fillStock('box'); pop(usable('rocket') || usable('ball') || usable('blade') ? 'GRENADES AND SPARE AMMO' : 'GRENADES', 1); sfx.good(); }
    else if (got && k.mega) { player.hp = Math.min(maxHp() + 60, player.hp + 100); pop('MEGA HEALTH', 1.2); sfx.good(); hudDirty = true; }
    else if (got) { player.hp = Math.min(maxHp(), player.hp + 35); pop('+35 HEALTH', 1); sfx.good(); hudDirty = true; }
    if (got && k.home) { k.off = k.mega ? 40 : 18; k.g.visible = false; continue; }
    if (got || k.t <= 0) { scene.remove(k.g); kits.splice(i, 1); }
  }
  for (let i = stuck.length - 1; i >= 0; i--) {   // blades that came to rest can be taken along again
    const m = stuck[i]; if (!m.userData.blade || player.dead || !has(8) || stock.blade >= STOCK.blade.max || Math.hypot(m.position.x - player.pos.x, m.position.z - player.pos.z) > 1.5 || Math.abs(m.position.y - player.pos.y - 0.9) > 1.6) continue;
    stuck.splice(i, 1); scene.remove(m); stock.blade++; pop('+1 BLADE', 0.8); sfx.click(); hudDirty = true;
  }
  if (net.role && G.choice) { G.pickT -= dt; hudDirty = true; if (G.pickT <= 0) choose(0); }
  if (S.mode !== 'waves' || guest() || G.over || (player.dead && !net.role)) return;
  if (G.choice || [...net.peers.values()].some(p => p.picking && p.ready)) return;   // the next wave waits for everyone's pick
  if (G.rest > 0) {
    G.rest -= dt;
    if (G.rest <= 0) { G.wave++; G.plan = planWave(G.wave, 1 + net.peers.size); G.left = G.plan.length; G.gap = 0; tellAll(['wave', G.wave]); startWave(); }
    return;
  }
  if (G.left > 0) {
    G.gap -= dt;
    if (G.gap <= 0 && bots.length < Math.min(3 + G.wave, 12) + 2 * net.peers.size) {
      const kind = G.plan[G.plan.length - G.left], n = G.wave;
      if (spawnBot(kind, waveTough(n), kind === 'brute' ? 0.4 : kind === 'boss' ? 0.5 : kind === 'mage' ? 0.75 : waveSpeed(n))) { G.left--; G.gap = Math.max(0.3, 1.5 - 0.15 * n) * rnd(0.7, 1.3); hudDirty = true; } else G.gap = 0.3;
    }
  } else if (!bots.length) { const bonus = 200 * G.wave; G.score += bonus; G.rest = 3; tellAll(['clear', G.wave, bonus]); clearWave(G.wave, bonus); }
}
// Wave 1 is slow and soft; from wave 6 on raiders run at full speed.
const waveSpeed = n => Math.min(1, 0.4 + 0.12 * (n - 1)), waveTough = n => n < 4 ? [0.55, 0.75, 0.9][n - 1] : Math.min(1 + 0.05 * (n - 4), 1.6);
const INTRO = { 1: 'RAIDERS', 2: 'BRUTES', 3: 'GUNNERS', 4: 'ARMOUR', 5: 'THE BOSS', 6: 'THE MAGICIAN', 7: 'FROST YARD' };
const HINT = { 2: 'Shoot the glowing core on their back. Jump when they slam', 3: 'Blue ones throw frost: dodge it', 4: 'Vests and helmets: go for the legs', 5: 'Core on its back, ×3 damage. Keep moving', 6: 'He vanishes and steps out of the violet smoke. Dodge his cards', 7: 'Run along the trains. A pad throws you onto the tower in the middle' };
// Who comes, in order. Every wave up to 5 brings something new; after that they mix, with a boss every fifth wave.
function planWave(n, players) {
  const many = Math.round((4 + 2.5 * n) * (1 + 0.6 * (players - 1))), out = [], special = k => { out.splice(Math.floor(rnd(1, out.length + 1)), 0, k); };
  for (let i = 0; i < many; i++) { const u = Math.random(); out.push(n >= 4 && u < Math.min(0.08 * (n - 2), 0.24) ? 'heavy' : n >= 3 && u > 1 - Math.min(0.15 + 0.05 * n, 0.42) ? (Math.random() < 0.4 ? 'frost' : 'gunner') : 'melee'); }
  if (n === 2) { out.length = Math.ceil(many * 0.6); out[1] = 'brute'; for (let i = 0; i < players; i++) special('brute'); }
  else if (n % 5 === 0) for (let i = 0; i < Math.ceil(players / 2) * Math.min(2, n / 5); i++) special('boss');
  else if (n > 5 && n % 5 === 1) for (let i = 0; i < Math.ceil(players / 2); i++) special('mage');
  else if (n > 2) for (let i = 0; i < Math.floor((n - 1) / 2) + players - 1; i++) special('brute');
  return out;
}
function startWave() { if (S.mode === 'waves' && mapFor(G.wave) > MAP) travel(1); bringGuns(G.wave); fillBarrels(); if (G.wave > 1) fillStock('wave'); pop('WAVE ' + G.wave + (INTRO[G.wave] ? ': ' + INTRO[G.wave] : G.wave % 5 === 1 && G.wave > 5 ? ': THE MAGICIAN' : G.wave % 5 ? '' : ': BOSS'), 3); if (HINT[G.wave]) { ui.hint.textContent = HINT[G.wave]; hintT = 7; } sfx.yell(G.wave % 5 ? 0.8 : 0.4); hudDirty = true; }
// The name and health of a boss, top centre.
const vigour = b => clamp(Math.min(b.segs.torso.hp / b.segs.torso.max, b.segs.head.hp / b.segs.head.max), 0, 1);   // whichever is closer to killing them
function showBoss() {
  const b = started && bots.find(q => (q.boss || q.mage) && q.alive), key = b ? b.id + ':' + Math.ceil(vigour(b) * 200) : ''; if (key === showBoss.was) return; showBoss.was = key;
  ui.boss.hidden = !b; if (b) { ui.bossName.textContent = b.mage ? 'THE MAGICIAN' : 'THE GIANT'; ui.bossHp.style.transform = 'scaleX(' + vigour(b) + ')'; }
}
let hintT = 0;
function clearWave(n, bonus) {
  if (player.dead) standUp(0.5); player.hp = Math.max(player.hp, Math.min(maxHp(), player.hp + 25)); offer(); bringGuns(n + 1);
  if (S.mode === 'waves' && mapFor(n + 1) > MAP) { ui.hint.textContent = 'Every weapon is yours. The fight moves to the ' + MAPS[1].d.name; hintT = 8; }
  pop('WAVE ' + n + ' CLEARED +' + bonus, 2.5); sfx.good(); hudDirty = true;
}

/* ---------- player ---------- */
const keys = Object.create(null);
// Half-Life style movement: quick on the ground, and in the air you keep your speed and can steer it.
// Hold Space to hop as you land without losing speed; strafing while you turn builds it up. Shift is a long jump.
const RUN = 8.2, JUMP = 7.4, TOP = 17;
let stepY = 0, nextLeap = 0, landed = 0;
function push(wx, wz, speed, accel, dt) { const v = player.vel, add = speed - (v.x * wx + v.z * wz); if (add <= 0) return; const a = Math.min(accel * speed * dt, add); v.x += wx * a; v.z += wz * a; }
function wish() {
  const f = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0), r = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0), sy = Math.sin(player.yaw), cy = Math.cos(player.yaw), l = Math.hypot(f, r) || 1;
  return { x: (-sy * f + cy * r) / l, z: (-cy * f - sy * r) / l, any: !!(f || r) };
}
function leap() {
  if (real < nextLeap || player.dead || ads > 0.5) return; nextLeap = real + 1.3;
  const w = wish(), v = player.vel, x = w.any ? w.x : -Math.sin(player.yaw), z = w.any ? w.z : -Math.cos(player.yaw), sp = clamp(Math.hypot(v.x, v.z) + 2, 14, TOP);
  v.x = x * sp; v.z = z * sp; player.vy = Math.max(player.vy, 5.6); player.ground = false; viewKick -= 0.02; sfx.leap();
}
function updatePlayer(dt) {
  const v = player.vel, p = player.pos;
  player.yaw += ((keys.ArrowLeft ? 1 : 0) - (keys.ArrowRight ? 1 : 0)) * 2.2 * dt;
  if (freeAim && !locked) {
    player.yaw -= edgeX * 2.8 * sens() / SENS * dt;
    if (keys.ArrowUp || keys.ArrowDown) freeY = null;
    if (freeY !== null) player.pitch += (freeY - player.pitch) * damp(20, dt);
  }
  player.pitch = clamp(player.pitch + ((keys.ArrowUp ? 1 : 0) - (keys.ArrowDown ? 1 : 0)) * 1.4 * dt, -1.5, 1.5);
  const w = wish(), sp = lerp(RUN, 3.4, ads) * (1 + 0.12 * lvl('boots')) * (1 - 0.45 * player.iceLeg) * (rushing() ? 1.25 : 1) * (S.weapon === 7 ? 0.88 - 0.3 * spool : 1);
  if (player.iceLeg > 0) { const k = Math.exp(-1.4 * player.iceLeg * dt); v.x *= k; v.z *= k; }
  player.iceHand = Math.max(0, player.iceHand - dt / 4); player.iceLeg = Math.max(0, player.iceLeg - dt / 4);
  pulled(dt);
  if (player.ground && keys.Space) { player.vy = JUMP; player.ground = false; }   // before friction, so hopping keeps speed
  if (player.ground) { const k = Math.exp(-(w.any ? 6 : 10) * dt); v.x *= k; v.z *= k; if (w.any) push(w.x, w.z, sp, 12, dt); }
  else if (w.any) { push(w.x, w.z, sp, 1.6, dt); push(w.x, w.z, 1.2, 60, dt); }
  const now = Math.hypot(v.x, v.z); if (now > TOP && !player.hook) { v.x *= TOP / now; v.z *= TOP / now; }
  const n = Math.ceil(Math.max(1, now * dt / 0.25)), h = dt / n;
  for (let i = 0; i < n; i++) {
    const ox = p.x, oz = p.z; p.x += v.x * h; p.z += v.z * h;
    if (collideCircle(p, 0.36, p.y) && h > 0) { const a = (p.x - ox) / h, b = (p.z - oz) / h, l = Math.hypot(a, b), m = Math.hypot(v.x, v.z), k = l > m ? m / l : 1; v.x = a * k; v.z = b * k; }   // slide along walls
  }
  for (const b of bots) {
    if (b.enter || Math.abs(p.y - b.pos.y) > 1.3) continue;
    const dx = p.x - b.pos.x, dz = p.z - b.pos.z, d = Math.hypot(dx, dz);
    const near = b.big ? 0.62 * b.k : b.tiny > 0.7 ? 0.1 : 0.75; if (d < near && d > 1e-4) { p.x = b.pos.x + dx / d * near; p.z = b.pos.z + dz / d * near; }
  }
  const pad = player.vy <= 0.1 && padAt(p);
  if (pad) { player.vy = pad.vy; v.x = pad.vx; v.z = pad.vz; player.ground = false; viewKick -= 0.03; sfx.pad(1); }
  const g = groundAt(p, 0.36, p.y), y0 = p.y;
  if (player.ground && p.y - g < 0.45) { p.y = g; player.vy = 0; stepY += y0 - g; }   // walk up and down stairs
  else {
    player.vy -= JUMP_G * dt; p.y += player.vy * dt; player.ground = false;
    const roof = roofAt(p, 0.3, y0) - 1.8; if (p.y > roof && player.vy > 0) { p.y = Math.max(y0, roof); player.vy = 0; }
    if (p.y <= g && player.vy <= 0) { if (player.vy < -9) { landed = Math.min(0.12, -player.vy * 0.007); sfx.thud(0.05); } if (g > y0) stepY += y0 - g; p.y = g; player.vy = 0; player.ground = true; }
  }
  stepY *= Math.exp(-14 * dt); landed *= Math.exp(-9 * dt);
  if (player.ground) airShot = false;
  if (player.ground) player.bob += Math.hypot(v.x, v.z) * dt * 1.25;
}
let fallen = 0;
function syncCamera() {
  viewKick = clamp(viewKick, -0.3, 0.3);
  const sway = player.ground ? Math.sin(player.bob) * 0.028 * clamp(Math.hypot(player.vel.x, player.vel.z) / 4.3, 0, 1.3) : 0;
  camera.position.set(player.pos.x, player.pos.y + 1.62 + clamp(stepY, -0.5, 0.5) - landed - fallen * 1.3 + sway * (1 - ads * 0.8), player.pos.z);
  // The scope drifts with your breathing; Shift steadies it.
  const br = scoped() && !player.dead ? (keys.ShiftLeft || keys.ShiftRight ? 0.0002 : 0.0019) : 0;
  const sk = paused ? 0 : shake * shake * 0.03 * camera.fov / BASE_FOV;
  camera.rotation.set(clamp(player.pitch + viewKick + br * Math.sin(real * 1.7) + sk * Math.sin(real * 71), -1.55, 1.55), player.yaw + br * Math.sin(real * 0.93) + sk * Math.sin(real * 83 + 1), player.roll + fallen * 0.9 + sk * Math.sin(real * 59 + 2));
  menuView();
  camera.updateMatrixWorld(true);
}
// Behind the main menu: a slow flight over the arena, with one gun after another turning on the right.
const still = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
let menuGuns = null, menuShown = -1;
function menuView() {
  if (started) { if (menuGuns) { for (const g of menuGuns) scene.remove(g); menuGuns = null; menuShown = -1; } return; }
  if (!menuGuns) menuGuns = guns.map((_, i) => { const g = gunModel(i); g.children[1].visible = false; g.children[0].position.y -= 0.85; g.children[0].traverse(o => { o.castShadow = false; if (o.isMesh && o.material.emissive && !o.material.emissive.getHex()) { o.material = o.material.clone(); o.material.emissive.copy(o.material.color); o.material.emissiveIntensity = 0.55; } }); scene.add(g); return g; });
  const t = still ? 0 : real, a = 0.6 + t * 0.035, i = Math.floor(t / 4.5) % guns.length;
  camera.position.set(Math.sin(a) * 21, 8.6 + Math.sin(t * 0.13), Math.cos(a) * 15); camera.lookAt(-Math.sin(a) * 5, 1.5, -Math.cos(a) * 5);
  const half = Math.tan(camera.fov * Math.PI / 360) * 1.7, wide = innerWidth > 820 && !$('start').classList.contains('help');
  menuGuns.forEach((g, j) => { g.visible = wide && i === j; });
  menuGuns[i].position.set(half * camera.aspect * 0.46, half * 0.04, -1.7).applyQuaternion(camera.quaternion).add(camera.position); menuGuns[i].rotation.set(0.12, camera.rotation.y + 1.2 + (still ? 0 : (t % 4.5) * 0.7), 0);
  if (i !== menuShown) { menuShown = i; $('showName').textContent = WEAPONS[i].name.toUpperCase(); $('showTip').textContent = WEAPONS[i].tip; $('showWave').textContent = ARRIVES[i] === 1 ? 'Yours from the start' : 'Unlocks in wave ' + wavesFor(i); $('best').textContent = G.best ? 'Your best score alone: ' + G.best.toLocaleString('en') : ''; }
}

/* ---------- interface ---------- */
const ui = { boss: $('boss'), bossName: $('bossName'), bossHp: $('bossHp'), start: $('start'), hud: $('hud'), pause: $('pause'), hitName: $('hitName'), hitMeta: $('hitMeta'), count: $('count'), chips: $('chips'), wname: $('wname'), wlist: $('wlist'), keys: $('keys'), extra: $('extra'), cross: $('cross'), mark: $('mark'), scope: $('scope'), frost: $('frost'), chill: $('chill'), tip: $('tip'), hint: $('hint'), team: $('team'), pop: $('pop'), call: $('call'), over: $('over'), hpFill: $('hpFill'), hpNum: $('hpNum'), fcFill: $('fcFill'), ammo: $('ammo'), score: $('score'), vig: $('vig'), lens: $('lens'), fade: $('fade'), rl: $('rl'), low: $('low'), rlPos: $('rlPos'), pick: $('pick'), perks: $('perks') };
{ const z = $('rlZone').style; z.left = SWEET[0] * 100 + '%'; z.width = (SWEET[1] - SWEET[0]) * 100 + '%'; }
let popT = 0;
function pop(text, t) { ui.pop.textContent = text; ui.pop.classList.add('on'); popT = t; }
let hudDirty = true, hudT = 0, noted = '';
function syncUi() {
  ui.start.hidden = started; ui.pause.hidden = !(started && paused && !player.dead); ui.pause.textContent = net.role ? 'CLICK TO RESUME. THE FIGHT GOES ON.' : 'PAUSED. CLICK TO RESUME.'; ui.over.hidden = !G.over; $('again').textContent = guest() ? 'WAITING FOR THE HOST' : 'PLAY AGAIN'; $('again').disabled = guest();
  document.body.classList.toggle('waves', S.mode === 'waves'); document.body.classList.toggle('all', S.all);
  ui.hud.classList.toggle('live', started);
  document.body.classList.toggle('free', started && freeAim && !locked);
  ui.cross.dataset.w = WEAPONS[S.weapon].name.split(' ')[0].toLowerCase();
  ui.wname.textContent = WEAPONS[S.weapon].name.toUpperCase(); ui.tip.textContent = WEAPONS[S.weapon].tip;
  ui.wlist.innerHTML = WEAPONS.map((w, i) => { if (!has(i)) return ''; const t = i === S.weapon ? 'b' : 'span'; return '<' + t + '>' + KEYNAME[i] + ' ' + w.name + '</' + t + '>'; }).filter(Boolean).join(' ');
  ui.keys.hidden = !S.help;
  const chip = (t, on, cool) => '<span class="chip' + (cool ? ' cool' : on ? ' on' : '') + '">' + t + '</span>';
  ui.chips.innerHTML = (net.role ? chip(S.slow ? 'Rush' : 'Rush off', false, S.slow > 0) + chip('Code ' + net.code, true) : chip('Time ' + SLOW[S.slow] + '\u00d7', true, S.slow > 0)) + (S.mode === 'practice' ? chip(S.chase ? 'Attacking' : 'Standing', S.chase) + chip(S.respawn ? 'Respawn on' : 'Respawn off', S.respawn) : '') + (S.debug ? chip('Skeleton', true, true) : '') + (S.mute ? chip('Muted', false) : '');
  hudDirty = true;
  ui.pick.hidden = !G.choice || player.dead;
  if (G.choice) $('cards').innerHTML = G.choice.map((k, i) => '<div class="card"><b>' + (i + 1) + '</b><strong>' + PERKS[k][0] + '</strong><span>' + PERKS[k][1] + '</span><small>' + (lvl(k) ? 'Owned: ' + lvl(k) + ' of ' + PERKS[k][2] : 'New') + '</small></div>').join('');
  ui.perks.innerHTML = Object.keys(G.perks).map(k => chip(PERKS[k][0] + (G.perks[k] > 1 ? ' \u00d7' + G.perks[k] : ''), true)).join('');
}
function updateHud(dt) {
  showBoss();
  ui.rl.hidden = reloadT <= 0 || player.dead || !!G.choice;
  { const n = ammoNote(); if (n !== noted) { noted = ui.low.textContent = n; ui.low.className = reloadT > 0 ? 'soft' : ''; } }
  if (reloadT > 0) { ui.rlPos.style.left = clamp(1 - reloadT / reloadDur, 0, 1) * 100 + '%'; ui.rl.className = reloadTry; }
  hudT -= dt; hitFlash = Math.max(0, hitFlash - dt); killFlash = Math.max(0, killFlash - dt);
  callOut(dt);
  const leaving = started && S.mode === 'waves' && G.wave > 0 && !G.over && !G.choice && G.rest > 0 && G.rest < 0.7 && mapFor(G.wave + 1) > MAP;
  fade = leaving ? Math.max(fade, 1 - G.rest / 0.7) : Math.max(0, fade - dt * 1.1); ui.fade.style.opacity = Math.min(1, fade);
  if (hintT > 0) { hintT -= dt; if (hintT <= 0) ui.hint.textContent = ''; }
  if (popT > 0) { popT -= dt; if (popT <= 0) ui.pop.classList.remove('on'); }
  ui.mark.className = killFlash > 0 ? 'on kill' : hitFlash > 0 ? 'on' : '';
  ui.cross.style.setProperty('--g', (recoil * 9 + Math.min(6, Math.hypot(player.vel.x, player.vel.z) * 0.4) + (player.ground ? 0 : 3)).toFixed(1) + 'px');
  ui.cross.style.opacity = 1 - clamp(ads * 1.6, 0, 1); ui.scope.hidden = !scoped() || player.dead;
  const low = S.mode === 'waves' ? clamp((40 - player.hp) / 40, 0, 1) * (0.4 + 0.1 * Math.sin(real * 5)) : 0;
  ui.vig.style.opacity = Math.max(player.hurt, low);
  ui.fcFill.style.width = player.focus + '%';
  const ice = Math.max(player.iceHand, player.iceLeg); ui.frost.style.opacity = ice;
  ui.chill.textContent = ice < 0.06 ? '' : player.iceHand > 0.06 && player.iceLeg > 0.2 ? 'Hands and legs frozen' : player.iceHand >= player.iceLeg ? 'Hands frozen: firing slower' : 'Legs frozen: running slower';
  if (S.weapon === 7) ui.cross.style.setProperty('--spool', spool.toFixed(2));
  ui.cross.classList.toggle('hot', S.weapon === 1 && heat > HOT);
  if (hudT > 0 && !hudDirty) return;
  hudT = 0.2; hudDirty = false;
  const n = bots.length;
  ui.count.textContent = S.mode === 'waves'
    ? (G.choice ? 'Pick an upgrade' + (net.role ? ', ' + Math.ceil(G.pickT) + ' s' : '') : G.rest > 0 ? (G.wave ? 'Wave ' + (G.wave + 1) + ' is coming' : 'Get ready') : 'Wave ' + G.wave + ', ' + (n + G.left) + ' left')
    : n + ' up, ' + stats.down + ' down, ' + stats.limbs + (stats.limbs === 1 ? ' limb off' : ' limbs off');
  ui.score.textContent = G.score.toLocaleString('en');
  ui.hpNum.textContent = Math.ceil(player.hp); ui.hpFill.style.width = Math.min(1, player.hp / maxHp()) * 100 + '%';
  ui.ammo.textContent = WEAPONS[S.weapon].melee ? 'NO AMMO NEEDED' : reloadT > 0 ? 'RELOADING' : ammo[S.weapon] + ' / ' + magOf(S.weapon) + (WEAPONS[S.weapon].stock && !freeAmmo() ? '  +' + stock[WEAPONS[S.weapon].stock] + ' SPARE' : '') + (hotMag[S.weapon] ? '  HOT' : '');
  const cnt = k => freeAmmo() ? '\u221e' : stock[k];
  ui.extra.textContent = 'Q Grenades ' + cnt('nade') + (WEAPONS[S.weapon].alt ? ', right click frost balls ' + cnt('ball') : ''); ui.ammo.classList.toggle('hot', hotMag[S.weapon] && reloadT <= 0); ui.ammo.classList.toggle('low', reloadT <= 0 && ammo[S.weapon] <= magOf(S.weapon) * 0.25);
  if (hitInfo) {
    ui.hitName.textContent = PART[hitInfo.name].toUpperCase();
    const tag = hitInfo.kill ? 'Killed' : hitInfo.sev ? CUTS[hitInfo.cut].text : '';
    ui.hitMeta.innerHTML = '\u2212' + hitInfo.dmg + ' damage' + (tag ? ', <b>' + tag + '</b>' : '') + (hitInfo.gait && !hitInfo.kill ? ', ' + ({ walk: 'walking', run: 'charging', react: 'clutching the wound', limp: 'limping', shuffle: 'shuffling', hop: 'hopping', crawl: 'crawling' }[hitInfo.gait] || hitInfo.gait) : '');
  } else { ui.hitName.textContent = 'NOTHING YET'; ui.hitMeta.textContent = 'Hits show the body part and damage'; }
}

let lockTimer = 0;
function setFree() { if (locked || player.dead) return; if (hadLock) { paused = true; syncUi(); return; } freeAim = true; paused = false; syncUi(); }
function requestLock() {
  clearTimeout(lockTimer);
  try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => setFree()); }
  catch (e) { setFree(); return; }
  lockTimer = setTimeout(() => { if (!locked) setFree(); }, 800);
}
document.addEventListener('pointerlockchange', () => {
  locked = document.pointerLockElement === canvas;
  if (locked) { hadLock = true; freeAim = false; paused = false; freeY = null; edgeX = 0; clearTimeout(lockTimer); }
  else if (started && !freeAim) { if (!player.dead) paused = true; letGo(); }
  syncUi();
});
document.addEventListener('pointerlockerror', () => setFree());

// all: every weapon from the first wave on.
function begin(mode, all) {
  if (started && !G.over) return;
  S.all = !!all;
  S.mode = mode; S.slow = 0; if (mode === 'waves') S.chase = true;
  started = true; paused = false; resetRoom();
  sfx.init(); canvas.focus(); if (!TEST) requestLock(); syncUi();
}
$('go').addEventListener('click', () => begin('waves'));
$('goPractice').addEventListener('click', () => begin('practice'));
// Ctrl+A twice within a second on the main menu: play alone with every weapon.
let lastAll = -9999;
window.addEventListener('keydown', e => {
  if (started || net.role || e.code !== 'KeyA' || !(e.ctrlKey || e.metaKey) || e.repeat) return;
  e.stopImmediatePropagation(); if (document.activeElement.tagName !== 'INPUT') e.preventDefault();   // in a text field the first press still selects the text
  if (e.timeStamp - lastAll < 1000) { lastAll = -9999; e.preventDefault(); document.activeElement.blur(); begin('waves', true); } else lastAll = e.timeStamp;
}, true);
$('again').addEventListener('click', () => begin(S.mode, S.all));
ui.pause.addEventListener('click', () => { sfx.init(); if (freeAim) { paused = false; syncUi(); } else requestLock(); });

const SENS = 0.0022, sens = () => SENS * Math.tan(camera.fov * Math.PI / 360) / Math.tan(BASE_FOV * Math.PI / 360);
let lastMove = 0;
document.addEventListener('mousemove', e => {
  if (!started || paused || player.dead || !(locked || freeAim)) return;
  const zoom = sens(), mx = clamp(e.movementX || 0, -300, 300), my = clamp(e.movementY || 0, -300, 300), m = Math.hypot(mx, my);
  // Browsers sometimes report one huge false jump while the mouse is captured, which would fling the view up. Skip it.
  const jump = locked && m > 160 && m > lastMove * 6 + 60; lastMove = m; if (jump) return;
  player.yaw -= mx * zoom;
  if (locked || ads > 0.05) { player.pitch = clamp(player.pitch - my * zoom, -1.5, 1.5); freeY = null; }
  if (!locked) {
    // Without mouse capture the cursor stops at the window's edges. Its height sets how far up or down you look, so the
    // view can always come back, and holding it near a side keeps you turning.
    const x = e.clientX / innerWidth * 2 - 1;
    edgeX = Math.sign(x) * sstep(0.7, 0.98, Math.abs(x));
    if (ads <= 0.05) freeY = clamp((1 - e.clientY / innerHeight * 2) * 1.35, -1.35, 1.35);
  }
});
document.addEventListener('mouseleave', () => { edgeX = 0; });
canvas.addEventListener('mousedown', e => {
  if (!started || player.dead) return;
  sfx.init();
  if (paused) { if (freeAim) { paused = false; syncUi(); } else requestLock(); return; }
  if (!locked && !freeAim) { requestLock(); return; }
  if (!locked && !TEST && e.timeStamp - lockAt > 1500) { lockAt = e.timeStamp; requestLock(); }   // capture failed earlier: keep trying
  if (e.button === 0) { mouseDown = true; fire(); }
  else if (e.button === 2) { rDown = true; if (WEAPONS[S.weapon].alt) altFire(); }
});
window.addEventListener('mouseup', e => { if (e.button === 0) mouseDown = false; if (e.button === 2) rDown = false; });
canvas.addEventListener('contextmenu', e => e.preventDefault());
canvas.addEventListener('wheel', e => { if (!started || paused) return; e.preventDefault(); nextWeapon(e.deltaY > 0 ? 1 : -1); }, { passive: false });

const BLOCK = { Space: 1, ArrowUp: 1, ArrowDown: 1, ArrowLeft: 1, ArrowRight: 1, Tab: 1 };
window.addEventListener('keydown', e => {
  if (!started || player.dead) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (BLOCK[e.code]) e.preventDefault();
  keys[e.code] = true;
  if (e.repeat) return;
  if (G.choice && !paused && /^Digit[123]$/.test(e.code)) { choose(+e.code[5] - 1); return; }
  switch (e.code) {
    case 'Digit1': pressSlot(0); break;
    case 'Digit2': pressSlot(1); break;
    case 'Digit3': pressSlot(2); break;
    case 'Digit4': pressSlot(3); break;
    case 'Digit5': pressSlot(4); break;
    case 'Digit6': pressSlot(5); break;
    case 'Digit7': pressSlot(6); break;
    case 'Digit8': pressSlot(7); break;
    case 'Digit9': pressSlot(8); break;
    case 'Digit0': pressSlot(9); break;
    case 'ShiftLeft': case 'ShiftRight': if (!paused) leap(); return;
    case 'KeyQ': if (!paused) throwNade(); break;
    case 'KeyE': if (!paused) shock(); break;
    case 'KeyT': S.slow = S.mode === 'waves' ? (S.slow || player.focus < 10 ? 0 : 1) : (S.slow + 1) % SLOW.length; break;
    case 'KeyB': S.debug = !S.debug; break;
    case 'KeyF': pressHammer(); break;
    case 'KeyK': if (S.mode === 'practice') S.chase = !S.chase; break;
    case 'KeyV': if (S.mode === 'practice') S.respawn = !S.respawn; break;
    case 'KeyG': if (S.mode === 'practice' && bots.length < 10 && spawnBot()) target = Math.max(target, bots.length); break;
    case 'KeyR': if (!paused) { if (reloadT > 0) timeReload(); else reload(); } break;
    case 'KeyC': otherMap(); break;
    case 'KeyX': if (S.mode === 'practice' && !bots.some(b => b.mage) && spawnBot('mage', 1, 0.75)) { S.chase = true; pop('THE MAGICIAN', 2); hudDirty = true; } break;
    case 'KeyN': if (guest()) pop('ONLY THE HOST CAN RESTART', 1); else resetRoom(); break;
    case 'KeyM': S.mute = !S.mute; if (S.mute && window.speechSynthesis) speechSynthesis.cancel(); break;
    case 'KeyL': S.look = !S.look; pop(S.look ? 'INK LOOK' : 'PLAIN LOOK', 0.9); break;
    case 'KeyH': S.help = !S.help; break;
    case 'KeyP': if (!locked) paused = !paused; break;
    default: return;
  }
  syncUi(); hudDirty = true;
});
window.addEventListener('keyup', e => { keys[e.code] = false; });
function letGo() { for (const k in keys) keys[k] = false; mouseDown = rDown = false; edgeX = 0; }
window.addEventListener('blur', letGo);

function resize() {
  const w = canvas.clientWidth || window.innerWidth || 1, h = canvas.clientHeight || window.innerHeight || 1;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2) * quality); renderer.setSize(w, h, false);
  if (ink) { const b = renderer.getDrawingBufferSize(new T.Vector2()); ink.size(b.x, b.y); }
  camera.aspect = gunCam.aspect = w / h; camera.updateProjectionMatrix(); gunCam.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

/* ---------- frame ---------- */
function updateGun(dt) {
  const gw = WEAPONS[S.weapon];
  if (reloadT > 0 && !paused) { reloadT -= dt / (1 + 0.6 * player.iceHand) * (rushing() ? 1.5 : 1); if (reloadT <= 0) finishReload(false); }
  if (started && !paused && !player.dead && !ammo[S.weapon] && reloadT <= 0 && swapT <= 0 && real > nextShot - gw.delay * 0.6 && !dry()) reload();   // empty: reload without being asked
  const aiming = rDown && !gw.alt && !gw.melee && started && !paused && !player.dead && reloadT <= 0 && swapT <= 0;
  ads += ((aiming ? 1 : 0) - ads) * damp(gw.scope ? 11 : 16, dt); if (!aiming && ads < 0.004) ads = 0;
  const fov = lerp(BASE_FOV, gw.fov, gw.scope ? sstep(0.35, 0.95, ads) : ads);
  if (Math.abs(fov - camera.fov) > 0.01) { camera.fov = fov; camera.updateProjectionMatrix(); }
  player.hurt = Math.max(0, player.hurt - dt * 1.6); player.roll *= Math.exp(-7 * dt);
  fallen += ((player.dead ? 1 : 0) - fallen) * (player.dead ? damp(3.5, dt) : 1);
  recoil = Math.max(0, recoil - dt * 7); viewKick *= Math.exp(-9 * dt);
  swapT = Math.max(0, swapT - dt); pumpT = Math.max(0, pumpT - dt); flashT = Math.max(0, flashT - dt);
  flashLight.intensity = Math.max(0, flashLight.intensity - dt * 40); flashLight.position.copy(camera.position);
  const w = WEAPONS[S.weapon], sp = clamp(Math.hypot(player.vel.x, player.vel.z) / 4.3, 0, 1.4);
  const dip = swapT > 0 ? Math.sin(Math.PI * swapT / 0.22) * 0.22 : 0;
  guns.forEach((g, i) => { g.visible = started && !player.dead && !scoped() && i === (swapT > 0.11 ? g.userData.prev : S.weapon); });
  if (swapT <= 0.11) guns.forEach(g => { g.userData.prev = S.weapon; });
  const rl = reloadT > 0 ? Math.sin(Math.PI * clamp(reloadT / reloadDur, 0, 1)) : 0, hipk = 1 - ads;
  gunRoot.position.set(0.21 * hipk + Math.cos(player.bob) * 0.006 * sp * hipk, lerp(-0.2, -w.sight, ads) - dip - rl * 0.13 + Math.abs(Math.sin(player.bob)) * 0.008 * sp * hipk, lerp(-0.52, -0.42, ads) + recoil * recoil * w.back);
  gunRoot.rotation.set(recoil * recoil * lerp(0.22, 0.06, ads) + rl * 0.5, 0.03 * hipk, rl * 0.35);
  if (!paused && real > nextShot + 0.12) heat = Math.max(0, heat - dt * 0.35);
  hotSteel.emissiveIntensity = Math.pow(heat, 2) * 1.6;
  if (!paused) {
    const turn = S.weapon === 7 && started && !player.dead && !G.choice && swapT <= 0 && reloadT <= 0 && (mouseDown || rDown) && ammo[7] > 0;
    spool = clamp(spool + (turn ? dt / 0.6 : -dt / 0.8), 0, 1); guns[7].userData.spin.rotation.z += spool * dt * 32;
    whirT -= dt; if (spool > 0.05 && S.weapon === 7 && whirT <= 0) { whirT = 0.09; sfx.whir(spool); }
  }
  handIce.visible = player.iceHand > 0.02 && !scoped() && started && !player.dead; if (handIce.visible) { handIce.scale.setScalar(0.4 + 0.6 * player.iceHand); gunRoot.rotation.z += Math.sin(real * 47) * 0.012 * player.iceHand; }
  if (!paused) { updateHammer(dt); updateRope(dt); } guns[11].userData.load.visible = ammo[11] > 0;
  const pump = guns[2].userData.pump;
  pump.position.z = -0.32 + (pumpT > 0.12 && pumpT < 0.45 ? Math.sin(Math.PI * (pumpT - 0.12) / 0.33) * 0.09 : 0);
  guns[3].userData.bolt.position.z = 0.02 + (S.weapon === 3 && pumpT > 0.3 && pumpT < 0.85 ? Math.sin(Math.PI * (pumpT - 0.3) / 0.55) * 0.09 : 0);
  guns[4].userData.load.visible = ammo[4] > 0 && real > nextShot - 0.35; guns[5].userData.load.visible = ammo[5] > 0 && (pumpT < 0.3 || S.weapon !== 5);
  { const b = guns[8].userData.load; b.visible = ammo[8] > 0 && real > nextShot - 0.3; b.rotation.y += dt * 2; }
  flash.visible = S.weapon !== 5 && S.weapon !== HAMMER && S.weapon !== 11 && S.weapon !== 9 && S.weapon !== 8 && flashT > 0 && started && !scoped() && !player.dead;
  if (flash.visible) {
    flash.material.map = w.tint ? mistTex : flashTex; flash.material.color.setHex(w.tint || 0xffffff); const g = guns[S.weapon]; flash.position.set(0, 0.012, g.userData.muzzle.position.z - 0.03);
    const s = (S.weapon >= 2 && S.weapon !== 6 ? 0.34 : 0.2) * rnd(0.8, 1.2); flash.scale.set(s, s, s); flash.rotation.z = Math.random() * 6.28;
  }
}

function tick(dtReal) {
  frameNo++; real += dtReal;
  const run = started && !paused && !player.dead;
  if (run && S.slow && S.mode === 'waves') { player.focus -= 18 / (1 + 0.5 * lvl('focus')) * dtReal; if (player.focus <= 0) { player.focus = 0; S.slow = 0; syncUi(); } }
  if (net.role) freeze = lastKill = 0;
  const dt = net.role && started ? dtReal : (started ? (paused ? 0 : player.dead ? 0.35 : SLOW[S.slow]) : 1) * dtReal * (freeze > 0 ? 0.08 : lastKill > 0 ? 0.25 : 1);
  if (!paused) { freeze = Math.max(0, freeze - dtReal); lastKill = Math.max(0, lastKill - dtReal); shake = Math.max(0, shake - dtReal * 2.6); }
  if (run) { updatePlayer(dtReal); for (let i = 0; i < 2 && mouseDown && WEAPONS[S.weapon].auto; i++) fire(); }   // twice, so a slow frame doesn't slow the machine gun
  clock += dt;
  for (const b of bots.slice()) b.update(dt);
  if (started) { updateShots(dt); updateFoes(dt); updateNades(dt); }
  updateBodyFx(dt); if (started) updateFlow(dt);
  for (const o of padRings) { const u = (real * 0.9 + o.userData.o) % 1; o.position.y = 0.1 + u * 1.5; o.material.opacity = (1 - u) * 0.8; o.scale.setScalar(1 - u * 0.25); }

  acc += dt; thud = 0;
  let n = 0;
  while (acc >= SUB && n < 12) { for (const B of bodies) if (!B.asleep) stepBody(B); acc -= SUB; n++; }
  if (acc > SUB * 4) acc = 0;
  alpha = clamp(acc / SUB, 0, 1);
  for (const B of bodies) syncBody(B);
  if (thud > 0.03) sfx.thud(thud);

  for (let i = emitters.length - 1; i >= 0; i--) {
    const e = emitters[i]; e.t -= dt;
    if (e.t <= 0 || !inScene(e.host)) { emitters.splice(i, 1); continue; }
    const pulse = Math.max(0, Math.sin(e.t * 9)); e.acc += dt * 95 * (e.t / 6) * (0.3 + 0.7 * pulse * pulse);
    while (e.acc >= 1) {
      e.acc -= 1; e.host.updateWorldMatrix(true, false);
      e.host.localToWorld(_a.copy(e.pos)); _b.copy(e.dir).transformDirection(e.host.matrixWorld);
      spray(_a, _b, 1, 3.1 * (0.4 + e.t / 6), 0.3);
    }
  }
  updateSparks(dt); updateBlood(dt); updateChips(dt); updateGibs(dt); updateHats(dt); updateSmoke(dt);
  for (const m of tracers) if (m.visible) { m.userData.t -= dtReal; m.material.opacity = clamp(m.userData.t / m.userData.dur, 0, 1); if (m.userData.t <= 0) m.visible = false; }
  if (ringT > 0) { ringT -= dt; const u = 1 - ringT / 0.45, s = 0.5 + u * 6.2; ring.scale.set(s, s, 1); ring.material.opacity = (1 - u) * 0.7; if (ringT <= 0) ring.visible = false; }

  if (started) updateGame(dt);
  if (net.role) updateNet(dtReal);
  if (started && S.mode === 'practice' && !barrels.length && !pending.length) fillBarrels();
  updateFires(dt); updateDust(dt);
  if (started && S.mode === 'practice' && S.respawn && bots.length < target) { respawnT += dt; if (respawnT > 2.2) { spawnBot(); respawnT = 0; hudDirty = true; } }
  trimBodies();
  syncCamera(); updateGun(dtReal); updateDebug(); updateHud(dtReal);
}
/* ---------- the ink look: outlines, corner shading, glow and colour, drawn over the finished picture ---------- */
// The scene goes to an off-screen picture first. The gun shares its depth buffer in the nearest GUN_D of the range.
const GUN_D = 0.4;
const ink = (() => {
  const gl = renderer.getContext();
  if (!renderer.capabilities.isWebGL2 || !gl.getExtension('EXT_color_buffer_float')) return null;
  const quadCam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), quadScene = new T.Scene(), quad = new T.Mesh(new T.PlaneGeometry(2, 2)); quad.frustumCulled = false; quadScene.add(quad);
  const small = () => new T.WebGLRenderTarget(4, 4, { type: T.HalfFloatType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter, depthBuffer: false });
  const main = new T.WebGLMultisampleRenderTarget(4, 4, { type: T.HalfFloatType, format: T.RGBAFormat, minFilter: T.LinearFilter, magFilter: T.LinearFilter });
  main.samples = 4; main.depthTexture = new T.DepthTexture(4, 4, T.UnsignedIntType);
  const a = [small(), small()], b = [small(), small()];
  const mk = (uniforms, frag) => new T.ShaderMaterial({ uniforms, depthTest: false, depthWrite: false, vertexShader: 'varying vec2 v; void main(){ v = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: 'varying vec2 v;\n' + frag });
  const bright = mk({ t: { value: null }, px: { value: new T.Vector2() } }, `uniform sampler2D t; uniform vec2 px;
    void main(){ vec3 c = vec3(0.); for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? -1. : 1., (i == 0 || i == 2) ? -1. : 1.); c += min(texture2D(t, v + o * px).rgb, vec3(6.)); }
      c *= .25; float m = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(.82, 1.5, m), 1.); }`);
  const blur = mk({ t: { value: null }, d: { value: new T.Vector2() } }, `uniform sampler2D t; uniform vec2 d;
    void main(){ vec3 c = texture2D(t, v).rgb * .227; c += (texture2D(t, v + d * 1.385).rgb + texture2D(t, v - d * 1.385).rgb) * .316; c += (texture2D(t, v + d * 3.231).rgb + texture2D(t, v - d * 3.231).rgb) * .0703; gl_FragColor = vec4(c, 1.); }`);
  const final = mk({ t: { value: null }, z: { value: main.depthTexture }, b1: { value: null }, b2: { value: null }, px: { value: new T.Vector2() }, k: { value: 1 }, time: { value: 0 }, fov: { value: 1 }, cam: { value: new T.Vector2(camera.near, camera.far) }, gun: { value: new T.Vector2(gunCam.near, gunCam.far) } }, `
    uniform sampler2D t, b1, b2; uniform highp sampler2D z; uniform vec2 px, cam, gun; uniform float k, time, fov;
    // One over the distance: it changes evenly across any flat surface, so a bend in it is an edge or a corner.
    float inv(vec2 p, out float g){ highp float d = texture2D(z, p).r; g = step(d, ${GUN_D.toFixed(2)}); vec2 c = g > .5 ? gun : cam; if (g > .5) d /= ${GUN_D.toFixed(2)}; return (1. - d * (c.y - c.x) / c.y) / c.x; }
    float soft(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); vec4 h = fract(sin(vec4(dot(i, vec2(127.1, 311.7)), dot(i + vec2(1., 0.), vec2(127.1, 311.7)), dot(i + vec2(0., 1.), vec2(127.1, 311.7)), dot(i + 1., vec2(127.1, 311.7)))) * 43758.5); return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y); }
    // Brush strokes: around each spot, take the calmest of four neighbouring patches. Fine noise melts together, edges stay sharp.
    vec3 paint(vec2 p, vec2 q){
      vec3 best = vec3(0.); float low = 1e9;
      for (int s = 0; s < 4; s++) { vec2 o = vec2(s < 2 ? -1. : 1., (s == 0 || s == 2) ? -1. : 1.); vec3 m = vec3(0.), n = vec3(0.);
        for (int i = 0; i < 9; i++) { vec3 c = min(texture2D(t, p + o * q * vec2(float(i - i / 3 * 3), float(i / 3))).rgb, vec3(4.)); m += c; n += c * c; }
        m /= 9.; n = n / 9. - m * m; float e = (n.r + n.g + n.b) / (dot(m, m) + .02); if (e < low) { low = e; best = m; } }
      return best; }
    float hash(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(.06711056, .00583715)))); }
    void main(){
      float g, g1, g2, g3, g4; float w = inv(v, g); vec2 pt = gl_FragCoord.xy / k; float dist = 1. / max(w, 1e-4);
      // The pen presses harder in some places than in others.
      vec2 e = px * k * mix(.8, 2.1, soft(pt / 38.)) * mix(1.15, .7, smoothstep(6., 30., dist));
      float l = inv(v - vec2(e.x, 0.), g1), r = inv(v + vec2(e.x, 0.), g2), u = inv(v + vec2(0., e.y), g3), d = inv(v - vec2(0., e.y), g4);
      float b1x = 2. * w - l - r, b2y = 2. * w - u - d, near = max(b1x, b2y) / max(w, .004), crease = -min(b1x, b2y) / max(w, .004);
      // The line sits on the nearer thing, so small bright things like flying blood keep their colour around them.
      float line = max(smoothstep(.02, .09, near), .6 * smoothstep(.02, .06, crease) * (1. - smoothstep(.1, .3, crease))) * (1. - smoothstep(45., 130., dist)) * mix(1., .7, smoothstep(12., 45., dist));
      if (abs(g1 + g2 + g3 + g4 - 4. * g) > .5) line = 1.;
      vec3 c = paint(v, px * k * 1.25), raw = texture2D(t, v).rgb; c = mix(c, raw, smoothstep(.02, .06, raw.r) * smoothstep(.75, .92, (raw.r - max(raw.g, raw.b)) / max(raw.r, 1e-3)));   // drops of blood are too small to paint over
      // Corner shading: a spot is in a corner when the points around it are a little nearer than a flat surface would be.
      // Much nearer (about half a metre) is something standing in front, which must not darken what is behind it.
      float ao = 0.;
      if (g < .5 && dist < 70.) { float a0 = hash(gl_FragCoord.xy) * 1.0472, rad = clamp(.55 * fov / dist, px.y * 3., .12), x;
        for (int i = 0; i < 6; i++) { float a = a0 + float(i) * 1.0472, q = rad * (i < 3 ? .45 : 1.); vec2 o = vec2(cos(a) * px.x / px.y, sin(a)) * q; float s1 = inv(v + o, x), g5 = x, s2 = inv(v - o, x); float n = (s1 + s2 - 2. * w) / w; if (g5 + x < .5) ao += clamp(n * 2.2, 0., 1.) * (1. - smoothstep(.2, .5, n * dist)); }
        ao = ao / 6. * (1. - smoothstep(30., 70., dist)); }
      float lum0 = max(c.r, max(c.g, c.b));
      c *= 1. - .75 * ao * (1. - smoothstep(.8, 1.4, lum0));
      c = mix(c, c * vec3(.05, .035, .03), line * .96 * (1. - smoothstep(.75, 1.5, lum0)) * (1. - .9 * smoothstep(.03, .08, c.r) * smoothstep(.75, .92, (c.r - max(c.g, c.b)) / max(c.r, 1e-3))));
      c += texture2D(b1, v).rgb * .5 + texture2D(b2, v).rgb * .65;
      // Light in soft steps, as if laid on in layers of paint.
      float lum = dot(c, vec3(.2126, .7152, .0722)), v0 = pow(max(lum, 1e-5), .4545) * 6., st = (floor(v0) + smoothstep(.25, .75, fract(v0))) / 6.;
      c *= mix(1., pow(max(st, .04), 2.2) / max(lum, 1e-4), .5 * (1. - smoothstep(.7, 1.1, lum)) * smoothstep(.002, .02, lum));
      // Teal in the shade, amber in the light. Plain colours are muted, the strong ones stay strong.
      float mx = max(c.r, max(c.g, c.b)), mn = min(c.r, min(c.g, c.b)), sat = (mx - mn) / max(mx, 1e-4);
      c = mix(vec3(lum), c, mix(.86, 1.12, smoothstep(.45, .85, sat)));
      c = max(c, 0.) * mix(vec3(1.), mix(vec3(.62, 1.02, 1.12), vec3(1.10, 1., .82), smoothstep(.02, .30, lum)), 1. - smoothstep(.6, .9, (c.r - max(c.g, c.b)) / max(c.r, 1e-4)));   // blood stays red
      c *= 1.05; c = (c * (2.51 * c + .03)) / (c * (2.43 * c + .59) + .14);
      c = pow(clamp(c, 0., 1.), vec3(1. / 2.2));
      // The tooth of the paper and the streaks of a wide brush, then dark corners.
      c *= 1. + (soft(vec2(pt.x * .035 + pt.y * .02, pt.y * .28 - pt.x * .1)) - .5) * .035 + (hash(gl_FragCoord.xy) - .5) * .03;
      vec2 q = v - .5; c *= 1. - dot(q, q) * .85;
      gl_FragColor = vec4(c, 1.);
    }`);
  const pass = (m, to) => { quad.material = m; renderer.setRenderTarget(to); renderer.render(quadScene, quadCam); };
  return {
    main,
    size(w, h) { main.setSize(w, h); [a, b].forEach((p, i) => p.forEach(q => q.setSize(Math.max(1, w >> (2 + i)), Math.max(1, h >> (2 + i))))); final.uniforms.px.value.set(1 / w, 1 / h); final.uniforms.k.value = Math.max(1, h / 1000); },
    draw() {
      renderer.setRenderTarget(main); renderer.clear(); renderer.render(scene, camera);
      gl.depthRange(0, GUN_D); renderer.render(gunScene, gunCam); gl.depthRange(0, 1);
      bright.uniforms.t.value = main.texture; bright.uniforms.px.value.copy(final.uniforms.px.value); pass(bright, a[0]);
      [a, b].forEach((p, i) => { const w = p[0].width, h = p[0].height, src = i ? a[0] : p[0]; blur.uniforms.t.value = src.texture; blur.uniforms.d.value.set((i ? 1.6 : 1) / w, 0); pass(blur, p[1]); blur.uniforms.t.value = p[1].texture; blur.uniforms.d.value.set(0, (i ? 1.6 : 1) / h); pass(blur, p[0]); });
      const u = final.uniforms; u.t.value = main.texture; u.b1.value = a[0].texture; u.b2.value = b[0].texture; u.time.value = real; u.fov.value = 0.5 / Math.tan(camera.fov * Math.PI / 360); pass(final, null);
    },
  };
})();
// Dust hanging in the evening light, always around the player.
const NDUST = 260, dustPos = new Float32Array(NDUST * 3), dustGeo = new T.BufferGeometry(); for (let i = 0; i < NDUST * 3; i++) dustPos[i] = rnd(-9, 9);
dustGeo.setAttribute('position', new T.BufferAttribute(dustPos, 3));
const dust = new T.Points(dustGeo, new T.PointsMaterial({ map: mistTex, color: 0xffc890, size: 0.035, transparent: true, opacity: 0.55, blending: T.AdditiveBlending, depthWrite: false })); dust.frustumCulled = false; scene.add(dust);
let dustOn = -1;
function updateDust(dt) {
  const snow = MAPS[MAP].d.snow; if (dustOn !== MAP) { dustOn = MAP; dust.material.color.setHex(snow ? 0xe8f2ff : 0xffc890); dust.material.size = snow ? 0.06 : 0.035; dust.material.opacity = snow ? 0.9 : 0.55; }
  const c = camera.position, w = (v, o) => v - 18 * Math.round((v - o) / 18);
  for (let i = 0; i < NDUST; i++) { const j = i * 3; dustPos[j] = w(dustPos[j] + (0.25 + 0.15 * Math.sin(clock + i)) * dt, c.x); dustPos[j + 1] = w(dustPos[j + 1] + (snow ? -1.1 - 0.5 * Math.sin(i) : 0.12 * Math.sin(clock * 0.7 + i * 2)) * dt, c.y); dustPos[j + 2] = w(dustPos[j + 2] + 0.12 * dt, c.z); }
  dustGeo.attributes.position.needsUpdate = true;
}
// If the computer can't keep up, draw fewer pixels. If a step doesn't help (say the browser caps the frame rate), undo it
// and leave the size alone from then on.
let quality = 1, slowT = 0, frames = 0, before = 0, settled = false;
function watchSpeed(dt) {
  if (settled || dt > 0.25 || document.hidden || !started || paused) { slowT = frames = 0; return; }
  slowT += dt; frames++; if (slowT < 3) return;
  const fps = frames / slowT;
  if (before && fps < before * 1.08) { quality += 0.15; settled = true; resize(); }
  else if (fps < 42 && quality > 0.6) { before = fps; quality -= 0.15; resize(); }
  else before = 0;
  slowT = frames = 0;
}
function render() {
  drawSplats(); drawGibs();
  if (ink && S.look) { ink.draw(); return; }
  renderer.setRenderTarget(null);
  renderer.clear(); renderer.render(scene, camera);
  renderer.clearDepth(); renderer.render(gunScene, gunCam);
}

/* ---------- start ---------- */
// Draw one of everything before play starts, so nothing stutters the first time it appears.
function warmUp() {
  const g = new T.Group(), was = [], show = o => { was.push([o, o.visible]); o.visible = true; };
  for (const k in SHOT) g.add(SHOT[k].make());
  g.add(new T.Mesh(geoSph, iceMat), new T.Mesh(shardGeo, shardMat), new T.Mesh(geoSph, nadeMat), new T.Mesh(geoSph, nadeLamp), new T.Mesh(woundGeo, woundMat), new T.Mesh(decalGeo, decalMat));
  g.add(...guns.map((_, i) => gunModel(i)));
  for (const m of splatMats) g.add(new T.Mesh(splatGeo, m));
  g.position.set(player.pos.x, 1.5, player.pos.z - 4); scene.add(g);
  const extra = [new Bot(0, 0, 0, 'gunner'), new Bot(1, 0, 0, 'heavy'), new Bot(-1, 0, 0, 'melee')];
  for (const o of guns.concat([flash, ring, dot, tracers[0], mists[0], smokes[0], fires[0]])) show(o);
  render();
  for (const [o, v] of was) o.visible = v;
  for (const b of extra) removeBot(b);
  scene.remove(g);
  for (const m of MAPS) if (m !== MAPS[MAP]) m.stage.traverse(o => { if (o.isMesh && o.material.map) renderer.initTexture(o.material.map); });   // so moving there doesn't stutter
}
/* ---------- co-op over WebRTC (PeerJS), one player hosts ---------- */
// The PeerJS service only introduces the browsers to each other; the game itself runs directly between them.
// 20 times a second everyone sends { e: events since last time, p: my player }. The host adds the raiders and the wave.
// An event is [name, ...values]; GUEST_SAYS lists what a guest may send, HOST_SAYS what the host sends.
const RATE = 1 / 20, PREFIX = 'limblab-coop-', MAXP = 4, KINDS = ['melee', 'gunner', 'heavy', 'frost', 'brute', 'boss', 'mage'], POSE = Object.keys(POSE0), SEGN = Object.keys(PART), FLY = ['rocket', 'bolt', 'pulse', 'ball', 'nade', 'blade', 'spear'];
let peer = null, sendT = 0, reviveT = 0, teamT = 0;
const num = (x, a, b) => { x = +x; return Number.isFinite(x) ? clamp(x, a, b) : clamp(0, a, b); };
const cleanName = s => String(s || '').replace(/[^\p{L}\p{N} _.-]/gu, '').trim().slice(0, 14) || 'Player';
const vec = a => { const v = unpack(Array.isArray(a) ? a : []); v.set(num(v.x, -99, 99), num(v.y, -99, 99), num(v.z, -99, 99)); return v; };
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// A raider on a guest's screen: it follows the host's updates, and hits on it are reported to the host.
class Puppet extends Bot {
  onHit(ref, point, dir, w) {
    const cy = Math.cos(this.yaw), sy = Math.sin(this.yaw), k = w.fl * (ref.name === 'torso' || ref.name === 'head' ? 1 : 0.6);
    this.fl.vp += (dir.x * sy + dir.z * cy) * k; this.fl.vr -= (dir.x * cy - dir.z * sy) * k;
    tellHost(['hit', this.id, ref.name, pack(point), pack(dir), [Math.round(w.dmg), w.J, w.fl, w.gib ? 1 : 0, w.cut, w.blood]]);
    if (Math.random() < 0.5) sfx.grunt(this.pitch); return [false, false];
  }
  chill(a, ref) { tellHost(['cold', this.id, a, ref ? ref.name : 'torso']); if (ref && ref.on) addShard(ref); }
  freeze(t) { tellHost(['ice', this.id, t]); }
  ignite(t) { if (this.burn < 1) { this.burn = 1.2; tellHost(['fire', this.id, t]); } }
  jolt(o) { this.fl.vp += o.vp || 0; this.fl.vr += o.vr || 0; tellHost(['jolt', this.id, o]); }
  shrink(a) { tellHost(['shr', this.id, a]); }
  yank() { tellHost(['yank', this.id]); }
  sever() { return null; }
  die() { /* only the host decides */ }
  follow(a) {
    let i = 1; const n = () => a[i++] / 100; this.to = this.to || new V3(); this.age = 0;
    const x = n(), y = n(), z = n(); this.vel.set(n(), 0, n()); this.toYaw = n(); const f = a[i++]; this.drawTo = y; this.to.set(x, y, z); this.hopTo = n();
    this.crawling = !!(f & 1); this.enter = f & 2 ? {} : null; this.lit = !!(f & 4); this.rage = !!(f & 8); this.gaitName = f & 1 ? 'crawl' : 'walk'; const ice = !!(f & 16); this.cold = n();
    if (ice && this.frozen <= 0) super.freeze(9); else if (!ice && this.frozen > 0) this.thaw();
    if (this.frozen > 0) this.frozen = 9;
    for (const k of POSE) this.tgt[k] = n();
    for (const k of SEGN) { const s = this.segs[k], hp = a[i++] / 100 * s.max; if (s.on && Math.abs(hp - s.hp) > s.max * 0.004) { if (hp < s.hp) this.leak = Math.max(this.leak, 4); s.hp = hp; stain(s); } if (s.ice && this.cold <= 0) { s.ice = 0; dropShards(s); stain(s); } else if (s.on && this.cold * 0.45 > s.ice) { s.ice = this.cold * 0.45; stain(s); } }
    const small = n(); if (small !== this.tiny) { this.tiny = small; this.size(); }
    if (!this.seenOnce) { this.seenOnce = true; this.pos.copy(this.to); this.drawY = this.drawTo; this.yaw = this.toYaw; }
  }
  update(dt) {
    if (this.bl) { this.blinking(dt); return; } if (!this.to) return; this.age += dt; if (this.age < 0.25) this.to.addScaledVector(this.vel, dt);
    if (this.pos.distanceTo(this.to) > 4) this.pos.copy(this.to);
    const k = damp(13, dt); this.pos.lerp(this.to, k); this.drawY += (this.drawTo - this.drawY) * damp(18, dt); this.yaw += angDiff(this.yaw, this.toYaw) * k;
    if (this.frozen > 0) { this.root.position.set(this.pos.x, this.drawY, this.pos.z); this.root.updateMatrixWorld(true); if (Math.random() < dt * 5) smoke(this.jp(pick(['hd', 'shL', 'shR', 'knL'])), 0.35, 0.9, 0xcfefff); return; }
    this.burn = this.lit ? 1.2 : Math.max(0, this.burn - dt);
    if (this.burn > 0 && Math.random() < dt * 26) flame(this.jp(pick(['hd', 'shL', 'shR', 'hipL', 'hipR', 'elL', 'elR', 'knL', 'knR'])), 0.5, 0.45);
    if (this.leak > 0) { this.leak -= dt; this.trail += Math.hypot(this.vel.x, this.vel.z) * dt; if (this.trail > 0.5) { this.trail = 0; splat(this.pos.x + rnd(-0.12, 0.12), this.pos.y, this.pos.z + rnd(-0.12, 0.12), 'y', rnd(0.16, 0.36)); } }
    const p = this.pose, f = this.fl, q = damp(18, dt); for (const n of POSE) p[n] += (this.tgt[n] - p[n]) * q;
    f.vp += (-70 * f.p - 9 * f.vp) * dt; f.vr += (-70 * f.r - 9 * f.vr) * dt; f.p = clamp(f.p + f.vp * dt, -0.6, 0.6); f.r = clamp(f.r + f.vr * dt, -0.6, 0.6);
    this.hop = lerp(this.hop || 0, this.hopTo, q); this.apply(this.hop, this.crawling, dt, false);
  }
}
const r100 = x => Math.round(x * 100);
function botLine(b) {
  const f = (b.gaitName === 'crawl' ? 1 : 0) | (b.enter ? 2 : 0) | (b.burn > 0 ? 4 : 0) | (b.rage ? 8 : 0) | (b.frozen > 0 ? 16 : 0), mv = b.frozen > 0 ? 0 : 1;
  return [b.id, r100(b.pos.x), r100(b.drawY), r100(b.pos.z), r100(b.vel.x * mv), r100(b.vel.z * mv), r100(b.yaw % 6.2832), f, r100(b.hopNow || 0), r100(b.cold)].concat(POSE.map(k => r100(b.pose[k])), SEGN.map(k => { const s = b.segs[k]; return s.on ? r100(s.hp / s.max) : 0; }), [r100(b.tiny)]);
}

/* friends: a figure in a bright vest, a name over its head */
function nameTag(name, hue) {
  const m = new T.Sprite(new T.SpriteMaterial({ map: tex(256, 64, g => { g.font = '600 34px "Saira Semi Condensed", sans-serif'; g.textAlign = 'center'; g.lineWidth = 7; g.strokeStyle = 'rgba(10,12,15,.9)'; g.strokeText(name, 128, 42); g.fillStyle = '#' + (HUES[hue % 4]).toString(16).padStart(6, '0'); g.fillText(name, 128, 42); }), transparent: true, depthTest: false, depthWrite: false, fog: false }));
  m.renderOrder = 6; return m;
}
function addPeer(id, name) {
  if (net.peers.has(id)) return net.peers.get(id);
  const p = { id, name, pos: new V3(START[0] + id * 1.5, 0, START[1]), to: new V3(START[0] + id * 1.5, 0, START[1]), vel: new V3(), yaw: 0, toYaw: 0, pitch: 0, weapon: 0, dead: false, picking: false, ready: false, hp: 100, max: 100, kills: 0, phase: 0, shots: new Map(), held: -1, gun: null, age: 0 };
  const b = p.body = seeded(id * 7919 + 13, () => new Bot(p.pos.x, p.pos.z, 0, 'ally', 1, 1, id)); b.root.traverse(o => { if (o.isMesh) parts.delete(o); });
  p.tag = nameTag(name, id); scene.add(p.tag); net.peers.set(id, p); lobby(); hudDirty = true; return p;
}
function dropPeer(id) {
  const p = net.peers.get(id); if (!p) return; net.peers.delete(id); removeBot(p.body); scene.remove(p.tag); p.tag.material.map.dispose(); for (const m of p.shots.values()) scene.remove(m);
  if (started) pop(p.name.toUpperCase() + ' LEFT', 1.6); lobby(); hudDirty = true;
}
const nadeMesh = () => { const g = new T.Group(); g.add(sph(NR, nadeMat, 0, 0, 0), sph(0.018, nadeLamp, 0.05, 0.03, 0)); return g; };
let shotNo = 0;
function myLine() {
  const f = (player.dead ? 1 : 0) | (G.choice ? 2 : 0) | (started ? 4 : 0) | (player.ground ? 8 : 0), fly = shots.map(s => [s.n || (s.n = ++shotNo), FLY.indexOf(s.kind), r100(s.p.x), r100(s.p.y), r100(s.p.z)]).concat(nades.map(s => [s.n || (s.n = ++shotNo), 4, r100(s.p.x), r100(s.p.y), r100(s.p.z)])).slice(0, 12);
  return [r100(player.pos.x), r100(player.pos.y), r100(player.pos.z), r100(player.vel.x), r100(player.vel.z), r100(player.yaw % 6.2832), r100(player.pitch), S.weapon, f, Math.ceil(player.hp), maxHp(), stats.kills, fly];
}
function readLine(p, a) {
  if (!Array.isArray(a)) return; const n = (i, lo, hi) => num(a[i] / 100, lo, hi);
  p.to.set(n(0, -HX, HX), n(1, -1, 60), n(2, -HZ, HZ)); p.vel.set(n(3, -30, 30), 0, n(4, -30, 30)); p.toYaw = n(5, -7, 7); p.pitch = n(6, -1.6, 1.6); p.weapon = Math.round(num(a[7], 0, WEAPONS.length - 1));
  const f = a[8] | 0, was = p.dead; p.dead = !!(f & 1); p.picking = !!(f & 2); p.ready = !!(f & 4); p.ground = !!(f & 8); p.hp = num(a[9], 0, 999); p.max = num(a[10], 1, 999); p.kills = num(a[11], 0, 1e6) | 0; p.age = 0;
  if (p.dead && !was && started) pop(p.name.toUpperCase() + ' IS DOWN', 1.6);
  const live = new Set(); if (Array.isArray(a[12])) for (const q of a[12].slice(0, 12)) {
    const k = FLY[q[1]]; if (!k) continue; live.add(q[0]); let m = p.shots.get(q[0]); const at = new V3(num(q[2] / 100, -99, 99), num(q[3] / 100, -9, 99), num(q[4] / 100, -99, 99));
    if (!m) { m = k === 'nade' ? nadeMesh() : SHOT[k].make(); m.position.copy(at); m.userData.k = k; scene.add(m); p.shots.set(q[0], m); } else m.lookAt(k === 'blade' ? _c.set(at.x, m.position.y, at.z) : at);
    m.userData.to = at;
  }
  for (const [k, m] of p.shots) if (!live.has(k)) { scene.remove(m); p.shots.delete(k); }
}
function posePeer(p, dt) {
  const b = p.body; p.age += dt; if (p.age < 0.25) p.to.addScaledVector(p.vel, dt); const k = damp(14, dt); if (p.pos.distanceTo(p.to) > 5) p.pos.copy(p.to); p.pos.lerp(p.to, k); p.yaw += angDiff(p.yaw, p.toYaw) * k;
  b.root.visible = p.tag.visible = p.ready && started; if (!b.root.visible) return;
  const sp = Math.hypot(p.vel.x, p.vel.z), P = Object.assign(b.tgt, POSE0), run = clamp(sp / 6, 0, 1), side = Math.sin(p.phase), c = Math.cos(p.phase), fwd = -(p.vel.x * Math.sin(p.yaw) + p.vel.z * Math.cos(p.yaw)) < -0.5 ? -1 : 1; p.phase += dt * 11 * run * fwd;
  if (p.dead) { P.tP = 1.3; P.hP = -0.6; P.saL = 2.2; P.saR = 1.9; P.elL = 0.7; P.knL = P.knR = 0.32; }
  else if (!p.ground) { P.hipL = 0.7; P.hipR = 0.15; P.knL = 1.1; P.knR = 0.7; }
  else { P.hipL = 0.75 * side * run; P.hipR = -0.75 * side * run; P.knL = 0.1 + run * 1.15 * Math.max(0, c); P.knR = 0.1 + run * 1.15 * Math.max(0, -c); P.tP = 0.12 * run; }
  if (!p.dead) { P.shR = 1.45 + P.tP + p.pitch; P.elR = 0.12; P.shL = 1.25 + P.tP + p.pitch; P.elL = 0.35; P.saL = -0.35; P.saR = 0; P.hP = -p.pitch * 0.7; if (p.smack > 0) { p.smack -= dt; P.shR = p.smack > 0.3 ? 2.8 : 0.5; } }
  const q = damp(16, dt); for (const n of POSE) b.pose[n] += (P[n] - b.pose[n]) * q;
  b.pos.copy(p.pos); b.drawY = p.pos.y; b.yaw = p.yaw + Math.PI; b.apply(0, p.dead, dt, false);
  if (p.held !== p.weapon) {   // the same gun model the player sees, held along the forearm
    if (p.gun && p.gun.parent) p.gun.parent.remove(p.gun); p.held = p.weapon; const g = p.gun = guns[p.weapon].clone(); g.visible = true; g.userData = {}; g.traverse(o => { o.castShadow = o.isMesh; });
    const h = new T.Group(); h.add(g); h.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(new V3(-1, 0, 0), new V3(0, 0, 1), new V3(0, 1, 0))); h.position.set(0, -0.36, 0.05); b.N.elR.add(h); p.gun = h;
  }
  p.gun.visible = !p.dead;
  const d = camera.position.distanceTo(p.pos), s = clamp(d * 0.05, 0.35, 2.4); p.tag.position.set(p.pos.x, p.pos.y + (p.dead ? 0.8 : 2.05) + s * 0.1, p.pos.z); p.tag.scale.set(s * 2.4, s * 0.6, 1);
  for (const m of p.shots.values()) { m.position.lerp(m.userData.to, damp(24, dt)); if (m.userData.k === 'rocket') smoke(m.position, 0.34, 0.9, 0xb8b4ae); }
}
// Tell the others about a shot so they see and hear it. ends: where the bullets stopped.
function shareShot(w, ends) { if (net.role) { const ev = ['gun', net.id, w, ends]; tellHost(ev); tellAll(ev); } }
function showShot(p, w, ends) {
  const from = p.body.N.elR.localToWorld(new V3(0, -0.75, 0.05)); if (WEAPONS[w].spray) { if (ends[0]) jet(from, ends[0], 7); sfx.flames(camera.position.distanceTo(p.pos)); return; }
  if (WEAPONS[w].melee) { p.smack = 0.5; sfx.swing(); return; } if (WEAPONS[w].arc) { if (ends[0]) zap(from, ends[0], 0.08); if (camera.position.distanceTo(p.pos) < 30) sfx.shot(13); return; }
  if (WEAPONS[w].shrink) { if (ends[0]) beam(from, ends[0]); return; }
  p.body.fl.vp -= 1; burst(from, 6, UP, 2, 0.5, WEAPONS[w].tint || 0xffc46b);
  for (const e of ends) { tracer(from, e, w === 3 ? 0xdfe9f0 : undefined, w === 3 ? 0.6 : undefined); burst(e, 4, UP, 1.8, 0.8, 0xffe2b0); }
  if (camera.position.distanceTo(p.pos) < 34) sfx.enemyShot(camera.position.distanceTo(p.pos) * 0.6); if (WEAPONS[w].shot) return;
}

/* down, and back up */
function goDown() {
  player.pos.y = groundAt(player.pos, 0.36, player.pos.y); player.ground = true; player.vy = 0; player.vel.set(0, 0, 0);
  player.hp = 0; player.dead = true; S.slow = 0; reloadT = 0; mouseDown = rDown = false; if (G.choice) choose(0);
  ui.hint.textContent = ''; hintT = 0; sfx.scream(1); syncUi();
}
function standUp(share) { player.dead = false; player.hp = Math.max(1, maxHp() * share); player.hurt = 0; reviveT = 0; sfx.good(); syncUi(); }
function updateRevive(dt) {
  let near = null; if (!player.dead && !G.over) for (const p of net.peers.values()) if (p.dead && p.ready && p.pos.distanceTo(player.pos) < 2.6) near = p;
  if (!near) { reviveT = Math.max(0, reviveT - dt); return; }   // a slam that throws you off costs a little, not everything
  reviveT += dt; pop('REVIVING ' + near.name.toUpperCase() + ' ' + Math.min(100, Math.round(reviveT / 2.5 * 100)) + '%', 0.2);
  if (reviveT >= 2.5) { reviveT = 0; near.dead = false; if (guest()) tellHost(['rev', near.id]); else { const l = net.links.get(near.id); if (l) l.out.push(['rev']); } }
}

/* what a guest may tell the host; every value is checked because it comes from another computer */
const hitCut = c => own(CUTS, c) ? c : 'shred';
const botBy = id => bots.find(b => b.id === id && b.alive);
const GUEST_SAYS = {
  hit(p, id, seg, at, dir, w) {
    const b = botBy(id); if (!b || !own(b.segs, seg) || !Array.isArray(w)) return; const s = b.segs[seg]; if (!s.on) return;
    const q = { dmg: num(w[0], 0, 3000), J: num(w[1], 0, 20), fl: num(w[2], 0, 10), gib: !!w[3], cut: hitCut(w[4]), blood: num(w[5], 0, 40) }, point = vec(at), d = vec(dir).normalize();
    if (q.blood) bloodHit(s, point, d.clone().negate(), d, q, true); b.onHit(s, point, d, q);
  },
  cold(p, id, a, seg) { const b = botBy(id); if (b) b.chill(num(a, 0, 1), own(b.segs, seg) ? b.segs[seg] : null); },
  ice(p, id, t) { const b = botBy(id); if (b && !b.enter) b.freeze(num(t, 0, 5)); },
  shr(p, id, a) { const b = botBy(id); if (b) b.shrink(num(a, 0, 0.2)); },
  yank(p, id) { const b = botBy(id); if (b) b.yank(p.pos); },
  fire(p, id, t) { const b = botBy(id); if (b) b.ignite(num(t, 0, 4)); },
  jolt(p, id, o) {
    const b = botBy(id); if (!b || !o || typeof o !== 'object') return; const a = (v, i) => num(Array.isArray(v) ? v[i] : 0, -12, 12);
    b.jolt({ k: [a(o.k, 0), a(o.k, 1)], stagger: num(o.stagger, 0, 2), vp: num(o.vp, -5, 5), vr: num(o.vr, -5, 5), hp: num(o.hp, 0, 400), up: num(o.up, 0, 8), d: [a(o.d, 0), a(o.d, 1), a(o.d, 2)], J: 2 });
  },
  boom(p, at, R, dmg, cut) { explode(vec(at), num(R, 1, 5), num(dmg, 0, 800), 0, hitCut(cut)); },
  burn(p, at) { burnGround(vec(at), 2.3, 4.5, false); tellAll(['burn', pack(vec(at))], p.id); },
  bar(p, x, z) { const b = barrels.find(q => q.x === x && q.z === z); if (b) blowBarrel(b); },
  gun(p, id, w, ends) { w = Math.round(num(w, 0, WEAPONS.length - 1)); const e = (Array.isArray(ends) ? ends : []).slice(0, 3).map(vec); showShot(p, w, e); tellAll(['gun', p.id, w, e.map(pack)], p.id); },
  pts(p, n) { G.score += Math.round(num(n, 0, 20000)); hudDirty = true; },
  rev(p, id) { if (id === 0) { if (player.dead && !G.over) standUp(0.5); } else { const l = net.links.get(id); if (l) l.out.push(['rev']); } },
  bye(p) { dropLink(p.id); },
};
const HOST_SAYS = {
  you(id) { net.id = id; },
  who(list) { for (const [id, name] of list) if (id !== net.id) addPeer(id, cleanName(name)); for (const id of [...net.peers.keys()]) if (!list.some(q => q[0] === id)) dropPeer(id); },
  start() { G.over = true; begin('waves'); },
  reset() { if (!started || player.dead || G.over) { G.over = true; begin('waves'); } else resetRoom(); },
  sp(id, seed, look, tough, spd, x, z, yaw) { if (bots.some(b => b.id === id)) return; const b = seeded(seed, () => new Puppet(x, z, yaw, KINDS.includes(look) ? look : 'melee', tough, spd)); b.id = id; bots.push(b); },
  map(i) { travel(i ? 1 : 0); },
  gone(id, seg) { const b = botBy(id), s = b && b.segs[seg]; if (!s || !s.on) return; for (const q of [s, b.segs[DISTAL[seg]]]) if (q) { q.on = false; q.vis.visible = false; q.vis.traverse(o => { if (o.isMesh) parts.delete(o); }); } markCut(s); },
  bl(id, seg, at, dir, blood) { const b = botBy(id); if (!b || !b.segs[seg] || !b.segs[seg].on || !blood) return; const d = unpack(dir); bloodHit(b.segs[seg], unpack(at), d.clone().negate(), d, { blood }, true); },
  blk(id, to) { const b = botBy(id); if (b && b.mage) b.vanish(unpack(to)); },
  hat(id, dir) { const b = botBy(id); if (b && b.segs.head.hat) throwHat(b.segs.head, unpack(dir), 5); },
  sev(id, seg, dir, J, cut, by) { const b = botBy(id); if (!b) return; Bot.prototype.sever.call(b, seg, unpack(dir), J, cut || undefined); if (by === net.id) { hitFlash = 0.14; if (hitInfo) { hitInfo.sev = true; hitInfo.cut = own(CUTS, cut) ? cut : 'shred'; hudDirty = true; } } },
  die(id, at, dir, J, head, cut, by, ice, burnt) {
    const b = botBy(id); if (!b) return; b.by = by; b.frozen = ice ? 1 : 0; b.burn = burnt ? 1 : 0; Bot.prototype.die.call(b, unpack(at), unpack(dir), J, head, cut || undefined);
    if (by === net.id && hitInfo) { hitInfo.kill = true; hudDirty = true; }
  },
  es(id, to, hit) { const b = botBy(id); if (!b) return; const from = b.N.elR.localToWorld(new V3(0, -0.5, 0.045)), e = unpack(to); burst(from, 8, UP, 2, 0.5, 0xffc46b); tracer(from, e); if (!hit) burst(e, 5, UP, 1.8, 0.8, 0xffe2b0); b.fl.vp -= 0.8; sfx.enemyShot(b.pos.distanceTo(player.pos)); },
  hurt(d, from) { if (!player.dead) hurt(d, unpack(from)); },
  foe(kind, p, v, from) { addFoe(kind, unpack(p), unpack(v), unpack(from)); },
  qk(p, R, dmg) { quake(unpack(p), R, dmg); },
  boom(p, R, self, cut) { showing = true; try { explode(unpack(p), R, 0, self, cut); } finally { showing = false; } },
  burn(p) { burnGround(unpack(p), 2.3, 4.5, false); },
  bar(x, z) { const b = barrels.find(q => q.x === x && q.z === z); if (b) takeBarrel(b); },
  gun(id, w, ends) { const p = net.peers.get(id); if (p) showShot(p, w, ends.map(unpack)); },
  drop(x, z, a, y) { dropKit(x, z, !!a, y); },
  wave(n) { G.wave = n; startWave(); },
  clear(n, bonus) { clearWave(n, bonus); },
  rev() { if (player.dead && !G.over) standUp(0.5); },
  over() { gameOver(); },
  bye() { leaveNet('The host left the game.'); },
};
function hear(table, evs, first) { if (Array.isArray(evs)) for (const e of evs) if (Array.isArray(e) && own(table, e[0])) { try { table[e[0]](...first, ...e.slice(1)); } catch (err) { console.warn('co-op message skipped', e[0], err); } } }

/* sending and receiving */
function updateNet(dt) {
  for (const p of net.peers.values()) posePeer(p, dt);
  if (started) updateRevive(dt);
  if (net.role === 'host' && started && !G.over && player.dead && [...net.peers.values()].every(p => p.dead || !p.ready)) { tellAll(['over']); gameOver(); }
  teamT -= dt; if (teamT <= 0) { teamT = 0.25; showTeam(); }
  sendT -= dt; if (sendT > 0) return; sendT = Math.max(sendT + RATE, 0);
  const now = performance.now();
  if (net.role === 'guest') {
    const l = net.links.get(0); if (!l) return; l.send({ e: net.said.splice(0), p: myLine() });
    if (now - l.heard > 12000) leaveNet('The connection to the host was lost.');
  } else {
    const b = started ? bots.map(botLine) : [], g = [G.wave, G.left, +G.rest.toFixed(1), G.score], all = [[0, myLine()]].concat([...net.peers.values()].filter(p => p.last).map(p => [p.id, p.last]));
    for (const l of [...net.links.values()]) { l.send({ e: l.out.splice(0), b, g, P: all.filter(q => q[0] !== l.id) }); if (now - l.heard > 12000) dropLink(l.id); }
  }
}
function fromHost(m) {
  if (!m || typeof m !== 'object') return; hear(HOST_SAYS, m.e, []);
  if (net.role !== 'guest') return;
  if (Array.isArray(m.g)) { const [w, left, rest, score] = m.g; if (G.score !== score || G.left !== left) hudDirty = true; G.wave = w; G.left = left; G.rest = rest; G.score = score; }
  if (Array.isArray(m.P)) for (const [id, line] of m.P) { const p = net.peers.get(id); if (p) readLine(p, line); }
  if (Array.isArray(m.b) && started) { const by = new Map(m.b.map(a => [a[0], a])); for (const b of bots.slice()) { const a = by.get(b.id); if (a && b.follow) b.follow(a); else if (!a) { bots.splice(bots.indexOf(b), 1); removeBot(b); } } }
}
function fromGuest(id, m) {
  const p = net.peers.get(id); if (!p || !m || typeof m !== 'object') return; if (Array.isArray(m.p)) { readLine(p, m.p); p.last = m.p; }
  if (started) as(id, () => hear(GUEST_SAYS, Array.isArray(m.e) ? m.e.slice(0, 400) : [], [p])); else if (Array.isArray(m.e) && m.e.some(e => e && e[0] === 'bye')) dropLink(id);
}
function roster() { return [[0, net.name]].concat([...net.peers.values()].map(p => [p.id, p.name])); }
function dropLink(id) { const l = net.links.get(id); if (!l) return; net.links.delete(id); dropPeer(id); try { l.conn.close(); } catch (e) { /* already closed */ } tellAll(['who', roster()]); }
function link(conn, id) { return { id, conn, out: [], heard: performance.now(), send(m) { if (conn.open) try { conn.send(m); } catch (e) { console.warn('co-op send failed', e); } } }; }
function say(text) { $('netMsg').textContent = text; }
function peerError(e) {
  const t = e && e.type;
  if (t === 'peer-unavailable') leaveNet('No game with that code. Check the code, and that the host still has the game open.');
  else if (t === 'network' || t === 'server-error' || t === 'socket-error' || t === 'socket-closed') { if (!net.links.size && !started) leaveNet('Could not reach the matchmaking service. Check your connection and try again.'); }
  else if (t === 'browser-incompatible') leaveNet('This browser does not support direct connections between players.');
  else console.warn('co-op', t, e);
}
const saveName = () => { net.name = cleanName($('pname').value); try { localStorage.setItem('limblab.name', net.name); } catch (e) { /* optional */ } };
function hostGame() {
  if (net.role || !window.Peer) return; saveName(); say('Opening your game...');
  net.role = 'host'; net.id = 0; let tries = 0;
  const open = () => {
    net.code = Array.from({ length: 5 }, () => pick('ABCDEFGHJKMNPQRSTUVWXYZ23456789'.split(''))).join(''); peer = new window.Peer(PREFIX + net.code);
    peer.on('open', () => { say(''); lobby(); });
    peer.on('error', e => { if (e.type === 'unavailable-id' && tries++ < 5) { peer.destroy(); open(); } else peerError(e); });
    peer.on('disconnected', () => { const q = peer; setTimeout(() => { if (net.role === 'host' && peer === q && !q.destroyed) try { q.reconnect(); } catch (e) { /* friends already in keep playing */ } }, 2000); });
    peer.on('connection', conn => {
      conn.on('open', () => {
        let id = 1; while (net.links.has(id)) id++;
        if (id >= MAXP) { conn.send({ e: [['full']] }); setTimeout(() => conn.close(), 500); return; }
        const l = link(conn, id); net.links.set(id, l); addPeer(id, cleanName(conn.metadata && conn.metadata.name));
        conn.on('data', m => { l.heard = performance.now(); if (net.links.get(id) === l) fromGuest(id, m); }); conn.on('close', () => { if (net.links.get(id) === l) dropLink(id); });
        l.out.push(['you', id]); tellAll(['who', roster()]);
        if (started) welcome(l); pop(net.peers.get(id).name.toUpperCase() + ' JOINED', 1.6); lobby();
      });
    });
  };
  open(); lobby();
}
// Bring someone who joins mid-game up to date.
function welcome(l) {
  l.out.push(['start']); if (MAP) l.out.push(['map', MAP]); for (const [x, z] of BARRELS) if (!barrels.some(b => b.x === x && b.z === z)) l.out.push(['bar', x, z]);
  for (const b of bots) { l.out.push(card(b)); for (const k in b.segs) if (!b.segs[k].on && k !== 'head') l.out.push(['gone', b.id, k]); }
}
HOST_SAYS.full = () => leaveNet('That game is full (' + MAXP + ' players).');
function joinGame(code) {
  code = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''); if (net.role || !window.Peer) return; if (code.length !== 5) { say('Type the 5-letter code from the friend who hosts.'); return; }
  saveName(); say('Connecting...'); net.role = 'guest'; net.code = code; net.id = 1; lobby(); peer = new window.Peer(); const q = peer;
  peer.on('error', peerError);
  peer.on('open', () => {
    const conn = q.connect(PREFIX + code, { reliable: true, serialization: 'json', metadata: { name: net.name } }), l = link(conn, 0);
    const slow = setTimeout(() => { if (!conn.open && peer === q) leaveNet('Could not connect to the host. A strict network or firewall may block direct connections.'); }, 20000);
    conn.on('open', () => { clearTimeout(slow); l.heard = performance.now(); net.links.set(0, l); say('Connected. Waiting for the host to start.'); lobby(); });
    conn.on('data', m => { l.heard = performance.now(); if (peer === q) fromHost(m); }); conn.on('close', () => { if (peer === q) leaveNet('The host left the game.'); });
  });
}
function leaveNet(why) {
  if (!net.role) return; const q = peer; peer = null;
  for (const l of net.links.values()) l.send({ e: [['bye']] }); for (const id of [...net.peers.keys()]) dropPeer(id);
  net.links.clear(); net.role = ''; net.id = 0; net.code = ''; net.said.length = 0; setTimeout(() => { if (q) q.destroy(); }, 200);
  started = false; G.over = false; paused = false; S.slow = 0; resetRoom(); if (document.pointerLockElement) document.exitPointerLock(); say(why || ''); lobby(); syncUi();
}
window.addEventListener('pagehide', () => { for (const l of net.links.values()) l.send({ e: [['bye']] }); });

/* the lobby on the start card, and the team list in the corner */
// The link friends open. A game opened from disk or a local server hands out the public address, which works for everyone.
const HOME = 'https://medin-n.github.io/limb-lab/';
const inviteLink = () => (/^https?:$/.test(location.protocol) && !/^(localhost|127\.|\[::1\])/.test(location.hostname) ? location.origin + location.pathname : HOME) + '#join=' + net.code;
function lobby() {
  const on = !!net.role; $('coopOff').hidden = on; $('coopOn').hidden = !on; $('solo').hidden = on; $('goCoop').hidden = net.role !== 'host'; $('inviteRow').hidden = net.role !== 'host'; $('invite').value = on ? inviteLink() : '';
  $('code').textContent = net.code; const l = $('lobby'); l.textContent = ''; if (on) for (const [id, name] of roster0()) { const e = document.createElement('li'); e.textContent = name + (id === net.id ? ' (you)' : ''); e.style.color = '#' + HUES[id % 4].toString(16).padStart(6, '0'); l.appendChild(e); }
  for (let i = l.children.length; on && i < MAXP; i++) { const e = document.createElement('li'); e.className = 'open'; e.textContent = 'Open spot'; l.appendChild(e); }
}
const roster0 = () => [[net.id, net.name]].concat([...net.peers.values()].map(p => [p.id, p.name])).sort((a, b) => a[0] - b[0]);
function showTeam() {
  ui.team.textContent = ''; for (const p of net.peers.values()) {
    const e = document.createElement('div'), n = document.createElement('b'), h = document.createElement('span'); n.textContent = p.name; n.style.color = '#' + HUES[p.id % 4].toString(16).padStart(6, '0');
    h.textContent = !p.ready ? 'loading' : p.dead ? 'DOWN' : Math.ceil(p.hp) + ' hp, ' + p.kills + ' kills'; if (p.dead) h.className = 'bad'; e.append(n, h); ui.team.appendChild(e);
  }
  if (started && player.dead && !G.over) ui.chill.textContent = 'You are down. A friend can stand next to you to revive you, or hold on until the wave is cleared.';
}
$('host').addEventListener('click', hostGame);
$('join').addEventListener('click', () => joinGame($('joinCode').value));
$('joinCode').addEventListener('keydown', e => { if (e.key === 'Enter') joinGame($('joinCode').value); });
// Pasting the whole invite link works too.
$('joinCode').addEventListener('paste', e => { const m = /#join=([A-Za-z0-9]{5})/.exec(e.clipboardData ? e.clipboardData.getData('text') : ''); if (m) { e.preventDefault(); $('joinCode').value = m[1].toUpperCase(); } });
$('pname').addEventListener('keydown', e => { if (e.key === 'Enter' && $('joinCode').value) joinGame($('joinCode').value); });
$('how').addEventListener('click', () => { const on = $('help').hidden; $('help').hidden = !on; $('start').classList.toggle('help', on); $('how').setAttribute('aria-expanded', on); });
$('leave').addEventListener('click', () => leaveNet(''));
$('goCoop').addEventListener('click', () => { tellAll(['start']); begin('waves'); });
$('invite').addEventListener('focus', () => $('invite').select());
$('copy').addEventListener('click', () => {
  const byHand = () => { $('invite').focus(); $('invite').select(); say('Press Ctrl+C to copy the link.'); };
  if (navigator.clipboard) navigator.clipboard.writeText(inviteLink()).then(() => say('Link copied. Send it to your friends.'), byHand); else byHand();
});
try { $('pname').value = localStorage.getItem('limblab.name') || ''; } catch (e) { /* optional */ }
function invited() { const m = /^#join=([A-Za-z0-9]{5})$/.exec(location.hash); if (m && !net.role) { $('joinCode').value = m[1].toUpperCase(); say('Your friend is waiting. Press Join game.'); } }
window.addEventListener('hashchange', invited); invited();


/* ---------- start-up ---------- */
function boot(data) {
  if (data && typeof data === 'object') {
    if (Number.isInteger(data.weapon)) S.weapon = clamp(data.weapon, 0, WEAPONS.length - 1);
    if (Number.isInteger(data.slow)) S.slow = clamp(data.slow, 0, SLOW.length - 1);
    for (const k of ['chase', 'respawn', 'mute', 'help', 'look']) if (typeof data[k] === 'boolean') S[k] = data[k];
  }
  guns.forEach(g => { g.userData.prev = S.weapon; });
  resize(); resetRoom(); syncUi(); syncCamera(); warmUp();
  if (TEST) {
    window.__lab = { swingNow: () => blow, reelNow: () => reel, pressSlot, pressHammer, sweep, deck, shapes, hats, throwHat, SHAPES, BUILDS, STYLES, batches, T, S, net, owned, press: setWeapon, nextWeapon, bringGuns, chain: () => [chain, called, voice && voice.name], planWave, spawnFor: spawnBot, quake, throwRock, hosting: hostGame, joining: joinGame, updateNet, bots, bodies, parts, player, camera, WEAPONS, colliders, tick, render, spawnBot, spawnAt, resetRoom, shock, removeBot, G, ammo, stock, shots, nades, stuck, gibList, foes, burning, heat: v => { if (v !== undefined) heat = v; return heat; }, throwFrost, chillPlayer, burnGround, altFire, throwNade, hurt, choose, explode, barrels, hot: hotMag, PERKS, reloadState: () => [reloadT, reloadDur, reloadTry], timeReload, stats, kits, dropKit, keys, leap, PADS, NAV, flows, nodeAt, groundAt, SUPPLY, BARRELS, DOORS, START, FIRST, useMap, travel, otherMap, map: () => MAP, MAPS, reset: resetRoom, flood, statics,
      begin(mode, all) { freeAim = true; begin(mode || 'practice', all); }, zoom(on) { rDown = on; }, reload,
      aimAt(v) { const e = camera.position; const dx = v.x - e.x, dy = v.y - e.y, dz = v.z - e.z; player.yaw = Math.atan2(-dx, -dz); player.pitch = Math.atan2(dy, Math.hypot(dx, dz)); viewKick = 0; freeY = null; edgeX = 0; syncCamera(); },
      fireNow() { nextShot = 0; swapT = 0; reloadT = 0; if (!ammo[S.weapon]) ammo[S.weapon] = 1; spool = 1; fire(); }, hold(on) { mouseDown = on; }, spool: () => spool, setWeapon(i) { S.weapon = i; swapT = 0; syncUi(); } };
    tick(0); render();
    return;
  }
  let last = 0;
  const loop = t => { requestAnimationFrame(loop); const dt = Math.min(0.05, Math.max(0, (t - last) / 1000)); watchSpeed((t - last) / 1000); last = t; tick(dt); render(); };
  // A hidden page gets no frames. In co-op the game has to go on, for the others' sake, so a worker keeps time instead.
  try {
    const w = new Worker(URL.createObjectURL(new Blob(['setInterval(() => postMessage(0), 33)']))); let was = 0;
    w.onmessage = () => { const t = performance.now(), d = (t - was) / 1000; was = t; if (document.hidden && net.role) tick(Math.min(0.1, d)); };
  } catch (e) { /* the game then waits while hidden */ }
  requestAnimationFrame(t => { last = t; loop(t); });
}
const hot = window.claude && window.claude.hot;
if (hot && hot.snapshot) { try { hot.snapshot(() => ({ weapon: S.weapon, slow: S.slow, chase: S.chase, respawn: S.respawn, mute: S.mute, help: S.help, look: S.look })); } catch (e) { /* optional */ } }
if (hot && hot.ready) hot.ready(boot); else boot((hot && hot.data) || {});
})();
