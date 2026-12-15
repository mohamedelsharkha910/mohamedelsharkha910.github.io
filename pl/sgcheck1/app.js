import * as THREE from 'three';
import { GLTFLoader } from './jsm/GLTFLoader.js';
import { OrbitControls } from './jsm/OrbitControls.js';

const $ = (id) => document.getElementById(id);
const toastEl = $('toast');
let toastTimer = 0;
function toast(msg, ms = 2200) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('show'), ms);
}

const BODY_URL = {
  m: './assets/characters/character_male_approved.glb?v=2',
  f: './assets/characters/character_female_approved.glb?v=2',
};

const state = {
  gender: 'm',
  skin: null,
  eye: '#5b3a1e',
  hairColor: null,
  height: 0,
  shoulder: 0,
  waist: 0,
  hair: null,       // {name} or null = default built-in hair
  brows: null,
  lashes: null,
  cheeks: null,
  props: { hats: null },
  shapesSel: { lips: [], nose: [], cheeks: [] },
  slots: { top: null, bottom: null, outfit: null, shoes: null },
  tab: 'eyes',
  filter: 'm',
  name: null,
  nameAuto: false,
  nameSeq: 0,
};

// ---------- three setup ----------
const stage = $('stage');
const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
stage.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(32, 1, 0.05, 40);
camera.position.set(0, 1.15, 3.4);

const hemi = new THREE.HemisphereLight(0xdfe9ff, 0x2a2f38, 1.5);
scene.add(hemi);
const key = new THREE.DirectionalLight(0xffffff, 2.2);
key.position.set(1.6, 3.2, 2.6);
scene.add(key);
const rim = new THREE.DirectionalLight(0x9fc4ff, 1.1);
rim.position.set(-2.2, 1.6, -2.4);
scene.add(rim);
const fill = new THREE.DirectionalLight(0xffe6cc, 0.55);
fill.position.set(-1.2, 0.8, 2.2);
scene.add(fill);

const controls = new OrbitControls(camera, renderer.domElement);
controls.minDistance = 0.08;
controls.maxDistance = 12;
controls.target.set(0, 0.95, 0);
controls.enablePan = false;
controls.enableDamping = true;
controls.dampingFactor = 0.08;
controls.minDistance = 1.2;
controls.maxDistance = 6;
controls.minPolarAngle = 0.4;
controls.maxPolarAngle = Math.PI * 0.62;

const VER = (document.querySelector('script[type=module]')?.src.match(/v=(\d+)/) || [])[1] || '?';
document.addEventListener('DOMContentLoaded', () => {
  const el = document.getElementById('ver');
  if (el) el.textContent = 'v' + VER;
});
const loader = new GLTFLoader();
const clock = new THREE.Clock();
const characterRoot = new THREE.Group();
scene.add(characterRoot);

let body = null;          // { root, boneMap, mats:[] }
let SHAPES = { lips: [], nose: [], cheeks: [], ears: [] };
let shapesLoaded = false;
let bodyBasePos = null;
let bodyShapeMesh = null;
let eyeDiscs = [];
let hairMesh = null;
let garmentCache = new Map();  // url -> meshes[] template
const PROP_CATS = ['hats', 'glasses', 'beards', 'masks', 'jewelry'];
const slotObjects = { top: null, bottom: null, outfit: null, shoes: null, hair: null, brows: null, lashes: null, hats: null, glasses: null, beards: null, masks: null, jewelry: null };
const syncList = [];
let currentHairName = null;
let builtInHairMeshes = [];
let builtInClothMeshes = [];

function resize() {
  const w = stage.clientWidth, h = stage.clientHeight;
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
window.addEventListener('resize', resize);

function animate() {
  requestAnimationFrame(animate);
  if (syncList.length) syncBones();
  controls.update();
  renderer.render(scene, camera);
}

// ---------- body ----------
function disposeGroup(g) {
  g.traverse((o) => {
    if (o.isMesh) {
      o.geometry?.dispose?.();
      const m = o.material;
      if (Array.isArray(m)) m.forEach((x) => x.dispose?.());
      else m?.dispose?.();
    }
  });
}

async function loadBody(gender) {
  bodyShapeMesh = null; bodyBasePos = null;
  $('loading').style.display = 'flex';
  $('loading').textContent = 'بيحمّل الجسم…';
  if (body) {
    characterRoot.remove(body.root);
    disposeGroup(body.root);
    body = null;
  }
  eyeDiscs.forEach((d) => { if (d.parent) d.parent.remove(d); d.geometry.dispose(); d.material.dispose(); });
  eyeDiscs = [];
  faceMeshRef = null;
  faceOrig = null;

  const gltf = await loader.loadAsync(BODY_URL[gender]);
  const root = gltf.scene;
  const boneMap = {};
  builtInHairMeshes = [];
  builtInClothMeshes = [];
  root.traverse((o) => {
    if (o.isBone) boneMap[o.name] = o;
    if (o.isMesh || o.isSkinnedMesh) {
      o.frustumCulled = false;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      const n = (o.name || '') + ' ' + mats.map((m) => (m && m.name) || '').join(' ');
      if (/hair|updo|braid|bob/i.test(n)) { builtInHairMeshes.push(o); }
      if (/briefs|underwear|boxer|panties|panty|_bra\b|^bra\b/i.test(n)) { builtInClothMeshes.push(o); }
    }
  });
  let eyeInfo = null;
  root.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        if (m && /Human\.body/i.test(m.name || '')) {
          m.transparent = false; m.alphaTest = 0.5; m.depthWrite = true; m.needsUpdate = true;
        }
      });
      if (/high-poly/i.test((o.name || '') + ' ' + ((o.material && o.material.name) || ''))) {
        o.visible = true;
        eyeMeshObj = o;
        const bb = new THREE.Box3().setFromObject(o);
        if (bb.isEmpty() === false) {
          const c = bb.getCenter(new THREE.Vector3());
          characterRoot.worldToLocal(c);
          eyeInfo = { x: Math.abs(c.x) * 0.62, y: c.y, z: c.z, r: (bb.max.y - bb.min.y) / 2 };
        }
      }
    }
  });
  characterRoot.add(root);
  body = { root, boneMap, eyeInfo };
  seedOrigNormals(findShapeMesh());
  applyBodyTweaks();
  applySkin(state.skin);
  fixLidMargin();
  state.eyeOn = false;
  buildEyes();
  builtInHairMeshes.forEach((m) => { m.visible = false; });
  builtInClothMeshes.forEach((m) => { m.visible = false; });
  $('loading').style.display = 'none';
  frameCamera();
}

function frameCamera() {
  if (!body) return;
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  body.root.updateMatrixWorld(true);
  body.root.traverse((o) => { if (o.isBone) { o.getWorldPosition(v); box.expandByPoint(v); } });
  if (box.isEmpty()) box.setFromObject(body.root);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());
  size.y *= 1.08;
  const fov = camera.fov * Math.PI / 180;
  const fitH = (size.y / 2) / Math.tan(fov / 2);
  const fitW = (size.x / 2) / Math.tan(Math.atan(Math.tan(fov / 2) * camera.aspect));
  const dist = Math.max(fitH, fitW) * 1.18;
  controls.target.set(center.x, center.y, center.z);
  camera.position.set(center.x, center.y + size.y * 0.04, center.z + dist);
  camera.near = Math.max(dist / 100, 0.01);
  camera.far = dist * 20;
  camera.updateProjectionMatrix();
  controls.update();
  console.log('frame', JSON.stringify({size: size.toArray().map(n=>+n.toFixed(2)), dist: +dist.toFixed(2), aspect: +camera.aspect.toFixed(2)}));
}

function applyBodyTweaks() {}

// The body texture paints the eyelid margin in a strong red that reads as an
// injury once the eyeballs sit in the sockets. Repaint just those two spots in
// the skin texture toward the surrounding skin. Lips, iris and sclera are other
// parts of the atlas and are left alone.
const LID_UV = [[0.833, 0.485], [0.837, 0.550]];
function softenLidMargin(tex) {
  if (!tex || !tex.image) return tex;
  if (tex.userData && tex.userData.lidFixed) return tex;
  try {
    const img = tex.image;
    const w = img.width, h = img.height;
    if (!w || !h) return tex;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const id = ctx.getImageData(0, 0, w, h);
    const px = id.data;
    const rad = Math.max(10, Math.round(w * 0.021));
    for (const [u, v] of LID_UV) {
      const cx = Math.round(u * w);
      const cy = Math.round((tex.flipY ? 1 - v : v) * h);
      let sr = 0, sg = 0, sb = 0, n = 0;
      for (let a = 0; a < 360; a += 5) {
        for (const rr of [rad + 5, rad + 9, rad + 13]) {
          const x = Math.round(cx + Math.cos(a * Math.PI / 180) * rr);
          const y = Math.round(cy + Math.sin(a * Math.PI / 180) * rr);
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const k = (y * w + x) * 4;
          sr += px[k]; sg += px[k + 1]; sb += px[k + 2]; n++;
        }
      }
      if (!n) continue;
      const skin = [sr / n, sg / n, sb / n];
      for (let dy = -rad; dy <= rad; dy++) {
        for (let dx = -rad; dx <= rad; dx++) {
          const dd = Math.sqrt(dx * dx + dy * dy);
          if (dd > rad) continue;
          const x = cx + dx, y = cy + dy;
          if (x < 0 || y < 0 || x >= w || y >= h) continue;
          const k = (y * w + x) * 4;
          const R = px[k], G = px[k + 1], B = px[k + 2];
          const dist = Math.sqrt((R - skin[0]) * (R - skin[0]) + (G - skin[1]) * (G - skin[1]) + (B - skin[2]) * (B - skin[2]));
          if (dist < 10) continue;
          const a = Math.min(0.98, 0.62 + dist / 100) * (1 - 0.22 * dd / rad);
          px[k] = R + (skin[0] - R) * a;
          px[k + 1] = G + (skin[1] - G) * a;
          px[k + 2] = B + (skin[2] - B) * a;
        }
      }
    }
    ctx.putImageData(id, 0, 0);
    const out = new THREE.Texture(cv);
    out.flipY = tex.flipY; out.colorSpace = tex.colorSpace;
    out.wrapS = tex.wrapS; out.wrapT = tex.wrapT; out.needsUpdate = true;
    out.userData = { lidFixed: true };
    return out;
  } catch (e) { return tex; }
}

function fixLidMargin() {
  if (!body) return;
  body.root.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    const nm = (o.name || '') + ' ' + mats.map((m) => (m && m.name) || '').join(' ');
    if (/high-poly/i.test(nm)) return;
    mats.forEach((m) => {
      if (m && /Human\.body/i.test(m.name || '') && m.map) { m.map = softenLidMargin(m.map); m.needsUpdate = true; }
    });
  });
}

function applySkin(skinName) {
  if (!body) return;
  const url = skinName ? './assets/skins/' + encodeURIComponent(skinName) + '.jpg' : null;
  body.root.traverse((o) => {
    if (!o.isMesh && !o.isSkinnedMesh) return;
    const mats = Array.isArray(o.material) ? o.material : [o.material];
    mats.forEach((m) => {
      if (!m || !m.name) return;
      if (!/Human\.(body|high-poly\.body)$/i.test(m.name)) return;
      if (!url) return;
      new THREE.TextureLoader().load(url, (tex) => {
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = false;
        m.map = softenLidMargin(tex);
        m.color.set(0xffffff);
        m.needsUpdate = true;
      });
    });
  });
}

// ---------- eyes ----------
const EYE_ANCHORS = {
  m: { x: 0.0280, y: 1.5855, z: 0.1319, r: 0.0150 },
  f: { x: 0.0273, y: 1.4619, z: 0.1052, r: 0.0136 },
};

function eyeAnchorsFromMesh(mesh) {
  if (!mesh) return null;
  const pos = mesh.geometry.attributes.position;
  let minY = 1e9, maxY = -1e9;
  for (let i = 0; i < pos.count; i++) { const y = pos.getY(i); if (y > maxY) maxY = y; if (y < minY) minY = y; }
  const h = maxY - minY, cut = maxY - h * 0.14;
  let hx = 0, hz = 0, hmin = 1e9;
  for (let i = 0; i < pos.count; i++) {
    const y = pos.getY(i);
    if (y > cut) { const x = Math.abs(pos.getX(i)), z = pos.getZ(i); if (x > hx) hx = x; if (z > hz) hz = z; if (y < hmin) hmin = y; }
  }
  const headH = maxY - hmin;
  return { x: hx * 0.34, y: maxY - headH * 0.455, z: hz * 0.58, r: headH * 0.042 };
}

let eyeMeshObj = null;
const eyeTintCache = new Map();

function findEyeMesh() {
  if (eyeMeshObj && eyeMeshObj.parent) return eyeMeshObj;
  eyeMeshObj = null;
  if (!body) return null;
  body.root.traverse((o) => {
    if ((o.isMesh || o.isSkinnedMesh) && !eyeMeshObj && /high-poly/i.test((o.name || '') + ' ' + ((o.material && o.material.name) || ''))) eyeMeshObj = o;
  });
  return eyeMeshObj;
}

// The shipped eyeballs sit slightly inside the lid opening, which leaves the
// socket flesh showing as a red line along the lid margin. Grow each eyeball a
// little about its own centre so it fills the opening. The position attribute is
// interleaved and normalised (KHR_mesh_quantization), so read and write through
// getX/setXYZ, which handle the dequantisation, and stay under 1.0 to avoid the
// int16 clamp flattening the outer surface.
function fitEyeGeometry(mesh) {
  const geo = mesh && mesh.geometry;
  if (!geo || !geo.attributes || !geo.attributes.position) return;
  if (!geo.userData) geo.userData = {};
  if (geo.userData.eyeFit) return;
  const p = geo.attributes.position;
  const n = p.count;
  if (!n) return;
  const v = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { v[i * 3] = p.getX(i); v[i * 3 + 1] = p.getY(i); v[i * 3 + 2] = p.getZ(i); }
  const cL = [0, 0, 0], cR = [0, 0, 0];
  let nL = 0, nR = 0;
  for (let i = 0; i < n; i++) {
    const x = v[i * 3];
    const c = x > 0 ? cL : cR;
    if (x > 0) nL++; else nR++;
    c[0] += v[i * 3]; c[1] += v[i * 3 + 1]; c[2] += v[i * 3 + 2];
  }
  if (!nL || !nR) return;
  for (let k = 0; k < 3; k++) { cL[k] /= nL; cR[k] /= nR; }
  const s = 1.05;
  for (let i = 0; i < n; i++) {
    const c = v[i * 3] > 0 ? cL : cR;
    p.setXYZ(i, c[0] + (v[i * 3] - c[0]) * s, c[1] + (v[i * 3 + 1] - c[1]) * s, c[2] + (v[i * 3 + 2] - c[2]) * s);
  }
  p.needsUpdate = true;
  geo.computeBoundingSphere();
  geo.userData.eyeFit = true;
}

function tintedEyeTexture(orig, hex) {
  const key = hex + '|' + (orig && orig.uuid);
  if (eyeTintCache.has(key)) return eyeTintCache.get(key);
  try {
    const img = orig.image;
    const w = img.width, h = img.height;
    const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const id = ctx.getImageData(0, 0, w, h); const px = id.data;
    const hx = String(hex).replace('#', '');
    const tr = parseInt(hx.slice(0, 2), 16) || 91;
    const tg = parseInt(hx.slice(2, 4), 16) || 58;
    const tb = parseInt(hx.slice(4, 6), 16) || 30;
    for (let i = 0; i < px.length; i += 4) {
      const r = px[i], g = px[i + 1], b = px[i + 2];
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      const lum = (r + g + b) / 3;
      const sat = mx ? (mx - mn) / mx : 0;
      // sclera is neutral grey/white, the pupil is near-black: leave both alone and
      // recolour only the coloured iris band, keeping its own shading.
      if (sat < 0.22 || lum < 30) continue;
      const k = Math.max(0.35, Math.min(1.25, lum / 78));
      px[i] = Math.min(255, tr * k);
      px[i + 1] = Math.min(255, tg * k);
      px[i + 2] = Math.min(255, tb * k);
    }
    ctx.putImageData(id, 0, 0);
    const t = new THREE.Texture(cv);
    t.flipY = orig.flipY; t.colorSpace = orig.colorSpace; t.needsUpdate = true;
    eyeTintCache.set(key, t);
    return t;
  } catch (e) { return orig; }
}

// The body already ships real eyeballs (the mesh exported as "high-poly").
// Keep them visible and only tint the iris; no fake spheres on the face.
function buildEyes() {
  eyeDiscs.forEach((d) => { if (d.parent) d.parent.remove(d); d.geometry.dispose(); d.material.dispose(); });
  eyeDiscs = [];
  const mesh = findEyeMesh();
  if (!mesh) return;
  mesh.visible = true;
  fitEyeGeometry(mesh);
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  mats.forEach((m) => {
    if (!m) return;
    if (!m.userData) m.userData = {};
    if (!m.userData.eyeOrigMap) m.userData.eyeOrigMap = m.map;
    if (!m.userData.eyeOrigColor) m.userData.eyeOrigColor = m.color ? m.color.getHex() : 0xffffff;
    const orig = m.userData.eyeOrigMap;
    const want = state.eyeOn && state.eye ? String(state.eye) : null;
    if (!want) {
      // no eye chosen: the socket must read as an empty shadow, not bare red flesh
      m.map = null;
      if (m.color) m.color.setHex(0x2a1a12);
    } else {
      m.map = orig ? tintedEyeTexture(orig, want) : orig;
      if (m.map) { m.map.offset.set(0, EYE_UV_Y); m.map.needsUpdate = true; }
      if (m.color) m.color.setHex(m.userData.eyeOrigColor);
    }
    m.needsUpdate = true;
  });
}

function buildEyesOld() {
  if (!body) return;
  eyeDiscs.forEach((d) => { scene.remove(d); d.geometry.dispose(); d.material.dispose(); });
  eyeDiscs = [];
  const b = body.boneMap;
  const head = b['head'] || b['Head'] || b['spine05'];
  const geo = new THREE.CircleGeometry(0.0062, 18);
  ['eye.L', 'eye.R'].forEach((n) => {
    const bone = b[n];
    if (!bone) return;
    const p = new THREE.Vector3();
    bone.getWorldPosition(p);
    characterRoot.worldToLocal(p);
    const dir = new THREE.Vector3(0, 0, 1);
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(state.eye) });
    const disc = new THREE.Mesh(geo, mat);
    disc.position.copy(p.clone().add(dir.clone().multiplyScalar(0.0125)));
    disc.lookAt(p.clone().add(dir.clone().multiplyScalar(1)));
    disc.renderOrder = 3;
    characterRoot.add(disc);
    eyeDiscs.push(disc);
  });
}

// ---------- garments ----------
// The library pieces were skinned to the OLD 137-bone rig (root, spine01..05, neck01..03,
// upperleg01/02.L, ...). The bodies are now the 65-bone workshop rig (pelvis, spine_01..03,
// neck_01, thigh_l, calf_l, ...). Every garment is retargeted by name, then by position, so
// its own rest offsets are kept and only the body's movement is applied on top.
const OLD2NEW = {
  root: 'root',
  spine01: 'pelvis', spine02: 'spine_01', spine03: 'spine_02', spine04: 'spine_03', spine05: 'spine_03',
  neck01: 'neck_01', neck02: 'neck_01', neck03: 'neck_01', head: 'Head',
  'clavicle.L': 'clavicle_l', 'clavicle.R': 'clavicle_r',
  'shoulder01.L': 'clavicle_l', 'shoulder01.R': 'clavicle_r',
  'upperarm01.L': 'upperarm_l', 'upperarm02.L': 'upperarm_l',
  'upperarm01.R': 'upperarm_r', 'upperarm02.R': 'upperarm_r',
  'lowerarm01.L': 'lowerarm_l', 'lowerarm02.L': 'lowerarm_l',
  'lowerarm01.R': 'lowerarm_r', 'lowerarm02.R': 'lowerarm_r',
  'hand.L': 'hand_l', 'hand.R': 'hand_r', 'wrist.L': 'hand_l', 'wrist.R': 'hand_r',
  'pelvis.L': 'pelvis', 'pelvis.R': 'pelvis',
  'upperleg01.L': 'thigh_l', 'upperleg02.L': 'thigh_l',
  'upperleg01.R': 'thigh_r', 'upperleg02.R': 'thigh_r',
  'lowerleg01.L': 'calf_l', 'lowerleg02.L': 'calf_l',
  'lowerleg01.R': 'calf_r', 'lowerleg02.R': 'calf_r',
  'foot.L': 'foot_l', 'foot.R': 'foot_r',
  'toe1-1.L': 'ball_l', 'toe1-1.R': 'ball_r',
  'breast.L': 'spine_03', 'breast.R': 'spine_03',
  'metacarpal1.L': 'hand_l', 'metacarpal1.R': 'hand_r',
  'metacarpal2.L': 'hand_l', 'metacarpal2.R': 'hand_r',
  'metacarpal3.L': 'hand_l', 'metacarpal3.R': 'hand_r',
  'metacarpal4.L': 'hand_l', 'metacarpal4.R': 'hand_r',
  'finger1-1.L': 'index_01_l', 'finger1-2.L': 'index_02_l', 'finger1-3.L': 'index_03_l',
  'finger2-1.L': 'middle_01_l', 'finger2-2.L': 'middle_02_l', 'finger2-3.L': 'middle_03_l',
  'finger3-1.L': 'ring_01_l', 'finger3-2.L': 'ring_02_l', 'finger3-3.L': 'ring_03_l',
  'finger4-1.L': 'pinky_01_l', 'finger4-2.L': 'pinky_02_l', 'finger4-3.L': 'pinky_03_l',
  'finger5-1.L': 'thumb_01_l', 'finger5-2.L': 'thumb_02_l', 'finger5-3.L': 'thumb_03_l',
  'finger1-1.R': 'index_01_r', 'finger1-2.R': 'index_02_r', 'finger1-3.R': 'index_03_r',
  'finger2-1.R': 'middle_01_r', 'finger2-2.R': 'middle_02_r', 'finger2-3.R': 'middle_03_r',
  'finger3-1.R': 'ring_01_r', 'finger3-2.R': 'ring_02_r', 'finger3-3.R': 'ring_03_r',
  'finger4-1.R': 'pinky_01_r', 'finger4-2.R': 'pinky_02_r', 'finger4-3.R': 'pinky_03_r',
  'finger5-1.R': 'thumb_01_r', 'finger5-2.R': 'thumb_02_r', 'finger5-3.R': 'thumb_03_r',
};

// fallback for anything the name table misses: the closest body bone by rest position
function nearestBodyBone(gb, used) {
  if (!body) return null;
  const gp = new THREE.Vector3();
  gb.getWorldPosition(gp);
  let best = null, bd = Infinity;
  for (const n in body.boneMap) {
    const b = body.boneMap[n];
    if (used && used.has(b)) continue;
    const bp = new THREE.Vector3();
    b.getWorldPosition(bp);
    const d = bp.distanceToSquared(gp);
    if (d < bd) { bd = d; best = b; }
  }
  return best;
}

function buildRigMap(entry) {
  if (!body || !entry || !entry.bones) return null;
  if (entry.rig) return entry.rig;
  const rig = [];
  const used = new Set();
  for (const name in entry.bones) {
    let bb = null;
    const mapped = OLD2NEW[name];
    if (mapped && body.boneMap[mapped]) bb = body.boneMap[mapped];
    else if (body.boneMap[name]) bb = body.boneMap[name];
    if (!bb) continue;
    const gb = entry.bones[name];
    rig.push({ g: gb, b: bb, gp: gb.position.clone(), gq: gb.quaternion.clone(), gs: gb.scale.clone(),
               bp: bb.position.clone(), bq: bb.quaternion.clone(), bs: bb.scale.clone() });
    used.add(bb);
  }
  // anything still unmatched: put it on the nearest free body bone so it rides along
  for (const name in entry.bones) {
    if (rig.some((r) => r.g === entry.bones[name])) continue;
    const bb = nearestBodyBone(entry.bones[name], used);
    if (!bb) continue;
    const gb = entry.bones[name];
    rig.push({ g: gb, b: bb, gp: gb.position.clone(), gq: gb.quaternion.clone(), gs: gb.scale.clone(),
               bp: bb.position.clone(), bq: bb.quaternion.clone(), bs: bb.scale.clone() });
  }
  entry.rig = rig;
  console.log('rigmap', (entry.scene && entry.scene.name) || '?', rig.length, 'of', Object.keys(entry.bones).length);
  return rig;
}

const _rq1 = new THREE.Quaternion();
const _rv1 = new THREE.Vector3();


function slotFor(item) {
  if (/eyebrow/i.test(item.n)) return 'brows';
  if (/eyelash/i.test(item.n)) return 'lashes';
  if (item.c === 'hair') return 'hair';
  if (item.c === 'shoes') return 'shoes';
  if (item.c === 'outfit') return 'outfit';
  if (/trouser|jean|pant|short|skirt|leg|boxer|brief/i.test(item.n)) return 'bottom';
  return 'top';
}

function urlFor(item) {
  return item.k === 'hair'
    ? './assets/hair/' + encodeURIComponent(item.n) + '.glb'
    : './assets/clothes/' + encodeURIComponent(item.n) + '.glb';
}

async function loadGarment(item) {
  const url = urlFor(item);
  if (garmentCache.has(url)) return garmentCache.get(url);
  const gltf = await loader.loadAsync(url);
  gltf.scene.updateMatrixWorld(true);
  const bones = {};
  gltf.scene.traverse((o) => { if (o.isBone) bones[o.name] = o; });
  garmentCache.set(url, { scene: gltf.scene, bones });
  return garmentCache.get(url);
}

function clearTabSelection(t) {
  const names = new Set((tabList(t) || []).map((x) => x.n));
  Object.keys(slotObjects).forEach((sl) => {
    const cur = (state.slots && state.slots[sl] != null) ? state.slots[sl] : state[sl];
    if (cur != null && names.has(cur)) {
      clearSlot(sl);
      if (state.slots && state.slots[sl] !== undefined) state.slots[sl] = null;
      if (state[sl] !== undefined) state[sl] = null;
    }
  });
  if (state.props) Object.keys(state.props).forEach((k) => {
    const cur = state.props[k];
    if (cur && names.has(cur)) { clearSlot(k); state.props[k] = null; }
  });
  if (state.shapesSel && state.shapesSel[t]) { state.shapesSel[t] = []; applyShapes(); }
  if (t === 'eyes') { state.eye = DEFAULT_EYE; state.eyeOn = false; buildEyes(); }
  renderItems();
}

function clearSlot(slot) {
  const obj = slotObjects[slot];
  if (obj) {
    if (obj.scene && obj.scene.parent) obj.scene.parent.remove(obj.scene);
    else if (obj.scene) characterRoot.remove(obj.scene);
    slotObjects[slot] = null;
  }
  if (slot === 'hair') {
    const k = syncList.findIndex((x) => x.isHair);
    if (k >= 0) syncList.splice(k, 1);
    currentHairName = null;
    builtInHairMeshes.forEach((m) => { m.visible = true; });
  }
}

function inflateGeometry(geo, amount) {
  if (!amount || !geo) return;
  const pos = geo.attributes.position;
  const nor = geo.attributes.normal;
  if (!pos || !nor) return;
  for (let i = 0; i < pos.count; i++) {
    pos.setXYZ(i,
      pos.getX(i) + nor.getX(i) * amount,
      pos.getY(i) + nor.getY(i) * amount,
      pos.getZ(i) + nor.getZ(i) * amount);
  }
  pos.needsUpdate = true;
  geo.computeBoundingSphere();
  geo.computeBoundingBox();
}

function alignHair(entry) {
  if (!body || !entry.bones) return;
  const hb = entry.bones['head'] || entry.bones['Head'];
  const bb = body.boneMap['head'] || body.boneMap['Head'];
  if (!hb || !bb) return;
  entry.scene.updateMatrixWorld(true);
  const delta = new THREE.Matrix4().copy(bb.matrixWorld)
    .multiply(new THREE.Matrix4().copy(hb.matrixWorld).invert());
  entry.scene.applyMatrix4(delta);
}

function recolorHair(hex) {
  const tint = new THREE.Color(hex);
  for (const g of syncList) {
    if (!g.isHair) continue;
    g.scene.traverse((o) => {
      if (!o.isMesh && !o.isSkinnedMesh) return;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        if (!m || !m.map) return;
        if (!m.userData.origMap) m.userData.origMap = m.map;
        const src = m.userData.origMap;
        const img = src.image;
        if (!img || !img.width) return;
        const c = document.createElement('canvas');
        c.width = img.width; c.height = img.height;
        const ctx = c.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, c.width, c.height);
        for (let k = 0; k < d.data.length; k += 4) {
          const l = (0.299 * d.data[k] + 0.587 * d.data[k + 1] + 0.114 * d.data[k + 2]) / 255;
          const f = 0.55 + 1.7 * Math.pow(l, 0.75);
          d.data[k] = Math.min(255, tint.r * 255 * f);
          d.data[k + 1] = Math.min(255, tint.g * 255 * f);
          d.data[k + 2] = Math.min(255, tint.b * 255 * f);
        }
        ctx.putImageData(d, 0, 0);
        const tex = new THREE.CanvasTexture(c);
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = src.flipY;
        tex.wrapS = src.wrapS; tex.wrapT = src.wrapT;
        m.map = tex;
        m.needsUpdate = true;
      });
    });
  }
}

function fitScale(entry) {
  if (!body || !entry.bones) return 1;
  const refs = ['upperleg01.L', 'lowerleg01.L', 'upperarm01.L', 'spine01', 'neck01'];
  let sum = 0, n = 0;
  refs.forEach((k) => {
    const b = body.boneMap[OLD2NEW[k] || k], g = entry.bones[k];
    if (b && g) {
      const lb = b.position.length(), lg = g.position.length();
      if (lg > 1e-4) { sum += lb / lg; n++; }
    }
  });
  return n ? sum / n : 1;
}

function attachGarment(entry, inflate) {
  console.log('attach', entry.scene && entry.scene.name, 'ratio', +fitScale(entry).toFixed(3), 'bones', Object.keys(entry.bones || {}).length);
  entry.rig = null;
  buildRigMap(entry);
  const scene = entry.scene;
  scene.traverse((o) => {
    if (o.isMesh || o.isSkinnedMesh) {
      o.frustumCulled = false;
      if (inflate) inflateGeometry(o.geometry, inflate);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      mats.forEach((m) => {
        if (!m) return;
        m.side = THREE.DoubleSide;
        if (entry.isHair) {
          m.transparent = true;
          m.alphaTest = 0.45;
          m.depthWrite = true;
        } else {
          m.transparent = false;
          m.alphaTest = 0;
          m.depthWrite = true;
        }
        m.needsUpdate = true;
      });
    }
  });
  // the new body is authored smaller and its root carries a scale, so the piece is scaled
  // by the same factor: skinning takes the bones' world matrix, so a group scale on the
  // piece's own root is what puts it on the body at the right size.
  const bscale = (body && body.root) ? (body.root.scale.x || 1) : 1;
  const host = characterRoot;
  if (entry.isHair) {
    scene.scale.setScalar(bscale);
    host.add(scene);
    alignHair(entry);
    if (state.hairColor) recolorHair(state.hairColor);
  } else {
    scene.scale.setScalar(fitScale(entry) * bscale);
    host.add(scene);
  }
  return entry;
}

function syncBones() {
  if (!body) return;
  for (const g of syncList) {
    const rig = g.rig || buildRigMap(g);
    if (!rig) continue;
    for (let i = 0; i < rig.length; i++) {
      const r = rig[i];
      // the body bone's own movement since the piece was put on, applied on top of the
      // piece's rest pose: each rig keeps its rest offsets, only the motion transfers.
      _rq1.copy(r.bq).invert().multiply(r.b.quaternion);
      r.g.quaternion.copy(r.gq).multiply(_rq1);
      _rv1.copy(r.b.position).sub(r.bp);
      r.g.position.copy(r.gp).add(_rv1);
      r.g.scale.copy(r.gs);
    }
  }
}

// brows and lashes sit on the face: bake their skinned pose into a static mesh
// pinned to the head bone, so they ride the head instead of fighting the skin.
function attachFacial(entry, kind) {
  if (!body) return null;
  const headBone = body.boneMap['head'] || body.boneMap['Head'];
  if (!headBone) return null;
  const src = entry.scene;
  characterRoot.add(src);
  alignHair(entry);
  src.updateMatrixWorld(true);
  let srcMesh = null;
  src.traverse((o) => { if ((o.isSkinnedMesh || o.isMesh) && !srcMesh) srcMesh = o; });
  if (!srcMesh) { characterRoot.remove(src); return null; }
  const geo = srcMesh.geometry;
  const pos = geo.attributes.position;
  const hp = new THREE.Vector3();
  headBone.getWorldPosition(hp);
  const pushZ = kind === 'lashes' ? 0.005 : 0.011;
  const arr = new Float32Array(pos.count * 3);
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    if (srcMesh.applyBoneTransform) srcMesh.applyBoneTransform(i, v);
    v.applyMatrix4(srcMesh.matrixWorld);
    v.z += pushZ;
    arr[i * 3] = v.x; arr[i * 3 + 1] = v.y; arr[i * 3 + 2] = v.z;
  }
  characterRoot.remove(src);
  const ng = new THREE.BufferGeometry();
  ng.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  if (geo.index) ng.setIndex(geo.index.clone());
  ng.computeVertexNormals();
  const mat = new THREE.MeshPhysicalMaterial({
    color: kind === 'lashes' ? 0x140e0a : 0x2f1d12,
    roughness: 0.8, metalness: 0, side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(ng, mat);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(new THREE.Matrix4().copy(headBone.matrixWorld).invert());
  headBone.add(mesh);
  return { scene: mesh, isFacial: true };
}

async function pickItem(item) {
  const slot = slotFor(item);
  if (item.s === 'bad') toast('القطعة دي مش شغالة على الجسم (العظام مش مطابقة)', 2600);
  $('loading').style.display = 'flex';
  $('loading').textContent = 'بيحمّل القطعة…';
  try {
    const entry = await loadGarment(item);
    if (slot === 'brows' || slot === 'lashes') {
      clearSlot(slot);
      const obj = attachFacial(entry, slot);
      if (!obj) { toast('مقدرتش أركّب القطعة دي', 2200); $('loading').style.display = 'none'; return; }
      slotObjects[slot] = obj;
      state[slot] = item.n;
    } else if (slot === 'hair') {
      clearSlot('hair');
      builtInHairMeshes.forEach((m) => { m.visible = false; });
      entry.isHair = true;
      slotObjects.hair = attachGarment(entry, 0.004);
      currentHairName = item.n;
      state.hair = item.n;
    } else if (slot === 'outfit') {
      clearSlot('top'); clearSlot('bottom'); clearSlot('outfit');
      slotObjects.outfit = attachGarment(entry, 0.006);
      state.slots.outfit = item.n;
      state.slots.top = null; state.slots.bottom = null;
    } else {
      clearSlot(slot);
      slotObjects[slot] = attachGarment(entry, slot === 'shoes' ? 0.003 : 0.006);
      state.slots[slot] = item.n;
      if (state.slots.outfit && (slot === 'top' || slot === 'bottom')) { clearSlot('outfit'); state.slots.outfit = null; }
    }
    markSelection();
  } catch (e) {
    console.warn('load failed', item.n, e);
    toast('مقدرتش أحمّل القطعة دي', 2600);
  }
  $('loading').style.display = 'none';
}

// ---------- UI ----------
const EYES = ['#3a2a18', '#5b3a1e', '#8a5a2b', '#3f6b4a', '#4a6fa5', '#6b7280'];
const DEFAULT_EYE = '#5b3a1e';
// the shipped eye texture puts the iris low on the eyeball, which reads as a downcast
// gaze; lift it so the pupils sit on the visible front of the eye.
const EYE_UV_Y = 0;
const STATUS_MARK = { ok: '✔', warn: '⚠', bad: '✖' };

let catalog = [];
let CHEEKS = [];
let PROPS = [];
let skins = [];

function isSelected(item) {
  if (/eyebrow/i.test(item.n)) return state.brows === item.n;
  if (/eyelash/i.test(item.n)) return state.lashes === item.n;
  if (item.k === 'hair') return state.hair === item.n;
  const slot = slotFor(item);
  if (slot === 'outfit') return state.slots.outfit === item.n;
  return state.slots[slot] === item.n;
}

const EYE_THUMBS = {};
function eyeThumb(c) {
  if (EYE_THUMBS[c]) return EYE_THUMBS[c];
  const cv = document.createElement('canvas');
  cv.width = 160; cv.height = 100;
  const g = cv.getContext('2d');
  g.fillStyle = '#e0bb96';
  g.fillRect(0, 0, 160, 100);
  g.save();
  g.translate(80, 52);
  g.beginPath(); g.ellipse(0, 0, 58, 26, 0, 0, Math.PI * 2);
  g.fillStyle = '#f6f3ee'; g.fill();
  g.beginPath(); g.arc(0, 2, 20, 0, Math.PI * 2); g.fillStyle = c; g.fill();
  g.beginPath(); g.arc(0, 2, 9, 0, Math.PI * 2); g.fillStyle = '#0a0a0a'; g.fill();
  g.beginPath(); g.arc(-7, -6, 5, 0, Math.PI * 2); g.fillStyle = 'rgba(255,255,255,.9)'; g.fill();
  g.restore();
  g.strokeStyle = '#3a2a1e'; g.lineWidth = 4; g.lineCap = 'round';
  g.beginPath(); g.moveTo(24, 52); g.quadraticCurveTo(80, 22, 136, 52); g.stroke();
  const url = cv.toDataURL('image/png');
  EYE_THUMBS[c] = url;
  return url;
}

let faceMeshRef = null;
let faceOrig = null;

function faceMesh() {
  if (faceMeshRef && faceMeshRef.parent) return faceMeshRef;
  faceMeshRef = null;
  if (!body) return null;
  body.root.traverse((o) => {
    if ((o.isMesh || o.isSkinnedMesh) && /^base/i.test(o.name || '')) {
      const c = o.geometry.attributes.position.count;
      if (!faceMeshRef || c > faceMeshRef.geometry.attributes.position.count) faceMeshRef = o;
    }
  });
  return faceMeshRef;
}

function ensureFaceFloat() {
  const m = faceMesh();
  if (!m) return null;
  const pos = m.geometry.attributes.position;
  if (!faceOrig) {
    const arr = new Float32Array(pos.count * 3);
    for (let i = 0; i < pos.count; i++) {
      arr[i * 3] = pos.getX(i); arr[i * 3 + 1] = pos.getY(i); arr[i * 3 + 2] = pos.getZ(i);
    }
    faceOrig = arr;
    m.geometry.setAttribute('position', new THREE.BufferAttribute(arr.slice(), 3));
  }
  return m;
}

function resetFaceMorph() {
  const m = faceMesh();
  if (!m || !faceOrig) return;
  const attr = m.geometry.attributes.position;
  attr.array.set(faceOrig);
  attr.needsUpdate = true;
  m.geometry.computeVertexNormals();
}

function applyCheek(item) {
  const m = ensureFaceFloat();
  if (!m || !item) return;
  resetFaceMorph();
  const attr = m.geometry.attributes.position;
  const sc = new THREE.Vector3();
  m.getWorldScale(sc);
  const k = sc.x || 1;
  const n = attr.array.length;
  item.d.forEach(([i, dx, dy, dz]) => {
    const o = i * 3;
    if (o + 2 >= n) return;
    attr.array[o] += dx / k;
    attr.array[o + 1] += dy / k;
    attr.array[o + 2] += dz / k;
  });
  attr.needsUpdate = true;
  m.geometry.computeVertexNormals();
}

async function attachProp(item) {
  if (!body) return null;
  const headBone = body.boneMap['head'] || body.boneMap['Head'];
  if (!headBone) return null;
  const data = await fetch(item.file).then((r) => r.json());
  const v = data.v;
  let minx = 1e9, maxx = -1e9, miny = 1e9, maxy = -1e9, minz = 1e9, maxz = -1e9;
  for (let i = 0; i < v.length; i += 3) {
    if (v[i] < minx) minx = v[i]; if (v[i] > maxx) maxx = v[i];
    if (v[i + 1] < miny) miny = v[i + 1]; if (v[i + 1] > maxy) maxy = v[i + 1];
    if (v[i + 2] < minz) minz = v[i + 2]; if (v[i + 2] > maxz) maxz = v[i + 2];
  }
  const headCats = { hats: 0.045 };
  const gOff = (state.gender === 'm' ? 0.127 : 0) + (headCats[item.cat] || 0);
  const geo = new THREE.BufferGeometry();
  const arr = new Float32Array(v.length);
  if (item.tex) {
    const zOff = (state.gender === 'm' && (item.cat === 'glasses' || item.cat === 'beards' || item.cat === 'masks')) ? 0.027 : 0;
    for (let i = 0; i < v.length; i += 3) {
      arr[i] = v[i];
      arr[i + 1] = v[i + 1] + gOff;
      arr[i + 2] = v[i + 2] + zOff;
    }
  } else {
    const dx = Math.max(maxx - minx, 1e-6);
    const k = 0.2 / dx;
    const box = new THREE.Box3().setFromObject(body.root);
    const headTop = box.max.y;
    const cx = (minx + maxx) / 2, cz = (minz + maxz) / 2;
    for (let i = 0; i < v.length; i += 3) {
      arr[i] = (v[i] - cx) * k;
      arr[i + 1] = (v[i + 1] - miny) * k + (headTop - 0.055 + gOff);
      arr[i + 2] = (v[i + 2] - cz) * k + 0.035;
    }
  }
  geo.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  if (data.i && data.i.length) geo.setIndex(data.i);
  geo.computeVertexNormals();
  let mat;
  if (item.tex) {
    const tex = await new THREE.TextureLoader().loadAsync(item.tex);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.flipY = true;
    mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.65, metalness: 0.05, side: THREE.DoubleSide, alphaTest: 0.35 });
  } else {
    mat = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.65, metalness: 0.05, side: THREE.DoubleSide });
  }
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.matrixAutoUpdate = false;
  mesh.matrix.copy(new THREE.Matrix4().copy(headBone.matrixWorld).invert());
  headBone.add(mesh);
  return { scene: mesh, isProp: true };
}

async function attachGlb(item) {
  if (!body) return null;
  const gltf = await loader.loadAsync(item.glb);
  gltf.scene.updateMatrixWorld(true);
  let gHead = null;
  gltf.scene.traverse((o) => { if (o.isBone && o.name === 'head' && !gHead) gHead = o; });
  const ourHead = body.boneMap['head'];
  if (!ourHead || !gHead) return null;
  const P = new THREE.Matrix4().multiplyMatrices(ourHead.matrixWorld, new THREE.Matrix4().copy(gHead.matrixWorld).invert());
  gltf.scene.matrixAutoUpdate = false;
  gltf.scene.matrix.copy(P);
  gltf.scene.matrixWorldNeedsUpdate = true;
  characterRoot.add(gltf.scene);
  return { scene: gltf.scene, isGlb: true };
}

let SHAPES_INDEX = null;
async function loadShapeIndex() {
  if (SHAPES_INDEX) return;
  SHAPES_INDEX = await fetch('./shapes_index.json?t=' + Date.now()).then((r) => r.json()).catch(() => ({ lips: [], nose: [], cheeks: [], ears: [] }));
  SHAPES = { lips: SHAPES_INDEX.lips || [], nose: SHAPES_INDEX.nose || [], cheeks: SHAPES_INDEX.cheeks || [], ears: SHAPES_INDEX.ears || [] };
}
async function loadShapes() {
  await loadShapeIndex();
  if (shapesLoaded) return;
  const full = await fetch('./shapes.json?t=' + Date.now()).then((r) => r.json()).catch(() => null);
  if (full) SHAPES = { lips: full.lips || SHAPES.lips || [], nose: full.nose || SHAPES.nose || [], cheeks: full.cheeks || SHAPES.cheeks || [], ears: full.ears || SHAPES.ears || [] };
  shapesLoaded = true;
}

function findShapeMesh() {
  if (bodyShapeMesh && bodyShapeMesh.geometry.attributes.position.count === 13307) return bodyShapeMesh;
  bodyShapeMesh = null;
  if (!body) return null;
  body.root.traverse((o) => { if (o.isMesh && !bodyShapeMesh && o.geometry.attributes.position.count === 13307) bodyShapeMesh = o; });
  return bodyShapeMesh;
}

function ensureFloatPositions(mesh) {
  const pos = mesh.geometry.attributes.position;
  if (pos && pos.array instanceof Float32Array && !pos.isInterleavedBufferAttribute) return pos;
  const n = pos.count, arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { arr[i * 3] = pos.getX(i); arr[i * 3 + 1] = pos.getY(i); arr[i * 3 + 2] = pos.getZ(i); }
  mesh.geometry.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
  bodyBasePos = arr.slice();
  return mesh.geometry.attributes.position;
}

const bodyOrigNormals = new WeakMap();
function seedOrigNormals(mesh) {
  if (!mesh) return;
  const n = mesh.geometry.attributes.normal;
  if (n && !bodyOrigNormals.has(mesh.geometry)) bodyOrigNormals.set(mesh.geometry, n.array.slice());
}
// computeVertexNormals() rebuilds every normal from the current positions, and the body
// mesh has degenerate faces around the eye sockets and the mouth rim. There the rebuild
// produces zero-length or flipped normals and those faces render black (the torn,
// speckled eyelids). Keep the shipped normal for every vertex that a morph did not
// actually move, and for any moved vertex whose rebuilt normal collapsed.
function restoreShippedNormals(mesh, moved) {
  if (!mesh) return 0;
  const n = mesh.geometry.attributes.normal;
  if (!n) return 0;
  const base = bodyOrigNormals.get(mesh.geometry);
  if (!base || base.length !== n.array.length) { seedOrigNormals(mesh); return 0; }
  const a = n.array;
  let fixed = 0;
  for (let i = 0, v = 0; i < a.length; i += 3, v++) {
    const l = Math.hypot(a[i], a[i + 1], a[i + 2]);
    const usable = isFinite(l) && l > 1e-6;
    if (moved && moved[v] && usable) continue;
    a[i] = base[i]; a[i + 1] = base[i + 1]; a[i + 2] = base[i + 2];
    fixed++;
  }
  n.needsUpdate = true;
  return fixed;
}

const SHAPES_READY = true; // deltas baked into body vertex space (UV-matched)
function applyShapes() {
  const mesh = findShapeMesh();
  if (mesh) ensureFloatPositions(mesh);
  const selCount = ['lips', 'nose', 'cheeks', 'ears'].reduce((n, c) => n + ((state.shapesSel[c] || []).length), 0);
  if (mesh) {
    const pos = mesh.geometry.attributes.position;
    if (!bodyBasePos || bodyBasePos.length !== pos.array.length) bodyBasePos = pos.array.slice();
    if (selCount === 0) { pos.array.set(bodyBasePos); pos.needsUpdate = true; mesh.geometry.computeVertexNormals(); restoreShippedNormals(mesh, null); }
  }
  if (!SHAPES_READY) {
    if (selCount > 0) toast('الشكل ده لسه مش متوصل بالجسم', 2600);
    return;
  }
  if (!mesh) return;
  const pos = mesh.geometry.attributes.position;
  if (!bodyBasePos || bodyBasePos.length !== pos.array.length) bodyBasePos = pos.array.slice();
  const base = bodyBasePos;
  const out = pos.array;
  out.set(base);
  const moved = new Uint8Array(pos.count);
  ['lips', 'nose', 'cheeks', 'ears'].forEach((cat) => {
    (state.shapesSel[cat] || []).forEach((key) => {
      const sh = (SHAPES[cat] || []).find((x) => x.n === key);
      if (!sh || !sh.i || !sh.d) return;
      for (let k = 0; k < sh.i.length; k++) {
        const v = sh.i[k] * 3;
        out[v] += sh.d[k * 3];
        out[v + 1] += sh.d[k * 3 + 1];
        out[v + 2] += sh.d[k * 3 + 2];
        moved[sh.i[k]] = 1;
      }
    });
  });
  pos.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  restoreShippedNormals(mesh, moved);
}

function renderItems() {
  const wrap = $('items');
  wrap.innerHTML = '';
  wrap.classList.toggle('shapes', state.tab === 'lips' || state.tab === 'nose' || state.tab === 'cheeks' || state.tab === 'ears');
  const list = tabList(state.tab);

  if (!list.length) {
    wrap.innerHTML = '<div style="color:#93a1b3;font-size:12px;padding:8px">مفيش قطع في القسم ده</div>';
    return;
  }
  const frag = document.createDocumentFragment();
  const withNone = [{ n: '__none', ar: 'بدون', none: true }].concat(list);
  withNone.forEach((item) => {
    const b = document.createElement('button');
    if (item.none) {
      b.className = 'item';
      b.innerHTML = '<span class="nm">بدون</span>';
      b.addEventListener('click', () => { clearTabSelection(state.tab); });
      frag.appendChild(b);
      return;
    }
    const sel = state.tab === 'eyes' ? (state.eyeOn && state.eye === item.c) : isSelected(item);
    b.className = 'item' + (sel ? ' on' : '');
    b.dataset.n = item.n;
    if (state.tab === 'lips' || state.tab === 'nose' || state.tab === 'cheeks' || state.tab === 'ears') {
      const cat = state.tab;
      const on = (state.shapesSel[cat] || []).includes(item.n);
      b.className = 'item' + (on ? ' on' : '');
      if (item.img) {
        b.classList.add('pic');
        b.innerHTML = '<img loading="lazy" decoding="async" src="' + item.img + '" alt=""><span class="nm">' + (item.ar || item.n) + '</span>';
      } else {
        b.innerHTML = '<span class="nm">' + (item.ar || item.n) + '</span>';
      }
      b.addEventListener('click', () => {
        const arr = state.shapesSel[cat] || [];
        const k = arr.indexOf(item.n);
        if (k >= 0) arr.splice(k, 1); else arr.push(item.n);
        state.shapesSel[cat] = arr;
        applyShapes();
        renderItems();
      });
      frag.appendChild(b);
      return;
    }
    if (PROP_CATS.includes(state.tab)) {
      const cat = state.tab;
      b.className = 'item' + (state.props[cat] === item.n ? ' on' : '');
      if (item.img) {
        b.classList.add('pic');
        b.innerHTML = '<img loading="lazy" decoding="async" src="' + item.img + '" alt=""><span class="nm">' + (item.ar || item.n) + '</span><span class="orig">' + item.n + '</span>';
      } else {
        b.innerHTML = '<span class="nm">' + (item.ar || item.n) + '</span><span class="orig">' + item.n + '</span>';
      }
      b.addEventListener('click', async () => {
        if (state.props[cat] === item.n) { clearSlot(cat); state.props[cat] = null; renderItems(); return; }
        clearSlot(cat);
        const obj = item.glb ? await attachGlb(item) : await attachProp(item);
        if (obj) { slotObjects[cat] = obj; state.props[cat] = item.n; }
        renderItems();
      });
      frag.appendChild(b);
      return;
    }
    if (state.tab === 'cheeks') {
      b.className = 'item' + (state.cheeks === item.n ? ' on' : '');
      b.innerHTML = '<span class="nm">' + (item.ar || item.n) + '</span><span class="orig">' + item.n + '</span>';
      b.addEventListener('click', () => { state.cheeks = item.n; applyCheek(item); renderItems(); });
      frag.appendChild(b);
      return;
    }
    if (state.tab === 'eyes') {
      b.className = 'item pic' + (sel ? ' on' : '');
      b.innerHTML = '<img class="th" alt="" src="' + eyeThumb(item.c) + '"><span class="nm">' + item.ar + '</span>';
      b.addEventListener('click', () => { state.eye = item.c; state.eyeOn = true; buildEyes(); renderItems(); });
    } else {
      b.innerHTML = '<span class="nm">' + (item.ar || item.n.replace(/_/g, ' ')) + '</span><span class="orig">' + item.n.replace(/_/g, ' ') + '</span>';
      b.addEventListener('click', () => { if (isSelected(item)) { const t = state.tab; clearSlot(t); if (state.slots[t] !== undefined) state.slots[t] = null; if (state[t] !== undefined) state[t] = null; renderItems(); return; } pickItem(item); });
    }
    frag.appendChild(b);
  });
  wrap.appendChild(frag);
}

function markSelection() {
  [...$('items').children].forEach((el) => {
    if (!el.dataset || !el.dataset.n) return;
    const item = catalog.find((i) => i.n === el.dataset.n);
    if (item) el.classList.toggle('on', isSelected(item));
  });
}

const EYE_STYLES = [
  { n: 'eye_brown', ar: 'عين بني', c: '#4a3220' },
  { n: 'eye_dark', ar: 'عين أسود', c: '#241a12' },
  { n: 'eye_hazel', ar: 'عين عسلي', c: '#8a6a2f' },
  { n: 'eye_green', ar: 'عين أخضر', c: '#4a6b46' },
  { n: 'eye_blue', ar: 'عين أزرق', c: '#4a6fa5' },
  { n: 'eye_grey', ar: 'عين رمادي', c: '#6b7280' },
];

function clothSection(item) {
  const n = item.n.toLowerCase();
  if (item.c === 'outfit') return 'outfit';
  if (item.c === 'shoes') return 'shoes';
  if (item.c === 'underwear') return 'underwear';
  if (/jacket|coat|blazer|hoodie|sweater|cardigan|cloak|cape|parka/.test(n)) return 'jacket';
  if (/trousers|pants|jeans|shorts|skirt|legging|tight|sweatpants/.test(n)) return 'bottom';
  if (/shirt|tshirt|tee|tank|top|blouse|vest|bodysuit|polo/.test(n)) return 'top';
  return 'acc';
}

// men's pieces for the man, women's for the woman, unisex for both (parent, 15 Dec)
function genderOk(i) {
  const g = i && i.g;
  if (!g || g === 'u') return true;
  return g === state.gender;
}

function tabList(k) {
  if (k === 'eyes') return EYE_STYLES;
  if (k === 'hair') return catalog.filter((i) => i.k === 'hair' && !/eyebrow|eyelash/.test(i.n) && genderOk(i));
  if (k === 'brows') return catalog.filter((i) => i.k === 'hair' && /eyebrow/.test(i.n) && genderOk(i));
  if (k === 'lashes') return catalog.filter((i) => i.k === 'hair' && /eyelash/.test(i.n) && genderOk(i));
  if (PROP_CATS.includes(k)) return PROPS.filter((x) => x.cat === k);
  if (k === 'lips' || k === 'nose' || k === 'cheeks' || k === 'ears') return SHAPES[k] || [];
  return catalog.filter((i) => clothSection(i) === k && genderOk(i));
}

function renderTabs() {
  const tabs = [
    ['eyes', 'عيون'], ['hair', 'شعر'], ['brows', 'حواجب'], ['lashes', 'رموش'], ['lips', 'شفايف'], ['nose', 'مناخير'], ['cheeks', 'خدود'], ['ears', 'ودان'], ['hats', 'طواقي'], ['glasses', 'نظارات'], ['beards', 'لحى'], ['masks', 'أقنعة'], ['jewelry', 'حلي'],
    ['outfit', 'أطقم كاملة'], ['top', 'تيشيرتات وقمصان'], ['bottom', 'بناطيل'], ['jacket', 'جواكت'],
    ['shoes', 'جزامات'], ['underwear', 'داخلي'], ['acc', 'أكسسوارات'],
  ];
  const t = $('tabs');
  t.innerHTML = '';
  tabs.forEach(([k, label]) => {
    const b = document.createElement('button');
    b.className = 'tab' + (state.tab === k ? ' on' : '');
    b.textContent = label;
    b.onclick = async () => { state.tab = k; if (k === 'lips' || k === 'nose' || k === 'cheeks' || k === 'ears') { await loadShapeIndex(); renderTabs(); renderItems(); loadShapes(); return; } renderTabs(); renderItems(); };
    t.appendChild(b);
  });
}

function renderFilters() {
  const f = $('filters');
  if (f) f.innerHTML = '';
}

function renderSkins() {
  const w = $('skins');
  w.innerHTML = '';
  const none = document.createElement('button');
  none.className = 'sw' + (state.skin === null ? ' on' : '');
  none.style.background = 'linear-gradient(135deg,#c9a37a,#8b6244)';
  none.title = 'جلد الجسم الأصلي';
  none.onclick = () => { state.skin = null; applySkin(null); renderSkins(); };
  w.appendChild(none);
  skins.forEach((s) => {
    const b = document.createElement('button');
    b.className = 'sw' + (state.skin === s ? ' on' : '');
    b.style.backgroundImage = `url('./assets/skins/${encodeURIComponent(s)}.jpg')`;
    b.title = s.replace(/_/g, ' ');
    b.onclick = () => { state.skin = s; applySkin(s); renderSkins(); };
    w.appendChild(b);
  });
}

const HAIR_COLORS = ['#141210', '#3b2a1a', '#6b4a2f', '#a5744a', '#c9a15f', '#9a9a9a'];

function setHairColor(hex) {
  state.hairColor = hex;
  if (syncList.some((g) => g.isHair)) recolorHair(hex);
  renderHairColors();
}

function renderHairColors() {
  if (!$('haircolors')) return;
  const w = $('haircolors');
  if (!w) return;
  w.innerHTML = '';
  HAIR_COLORS.forEach((c) => {
    const b = document.createElement('button');
    b.className = 'sw' + (state.hairColor === c ? ' on' : '');
    b.style.background = c;
    b.onclick = () => setHairColor(c);
    w.appendChild(b);
  });
}

function renderEyes() {
  if (!$('eyes')) return;
  const w = $('eyes');
  w.innerHTML = '';
  EYES.forEach((c) => {
    const b = document.createElement('button');
    b.className = 'sw' + (state.eye === c ? ' on' : '');
    b.style.background = c;
    b.onclick = () => { state.eye = c; state.eyeOn = true; buildEyes(); renderEyes(); };
    w.appendChild(b);
  });
}

function bindSliders() {}

function selectionJson() {
  return {
    tool: 'street-gangs-character-editor',
    version: 1,
    saved_at: new Date().toISOString(),
    name: state.name || '',
    gender: state.gender,
    body: state.gender === 'm' ? 'character_male_approved' : 'character_female_approved',
    body_size: 'fixed',
    skin: state.skin,
    eye_color: state.eye,
    hair: state.hair,
    brows: state.brows,
    lashes: state.lashes,
    cheeks: state.cheeks,
    hats: state.props.hats,
    hair_color: state.hairColor,
    clothes: {
      top: state.slots.top,
      bottom: state.slots.bottom,
      outfit: state.slots.outfit,
      shoes: state.slots.shoes,
    },
  };
}

function nextAutoName() {
  let n = 1;
  try { n = (parseInt(localStorage.getItem('sgNameSeq') || '0', 10) || 0) + 1; } catch (e) { n = 1; }
  state.nameSeq = n;
  return 'شخصية ' + n;
}

function refreshJson() {
  $('json').value = JSON.stringify(selectionJson(), null, 2);
}

function openOutput() {
  if (!state.name) { state.name = nextAutoName(); state.nameAuto = true; }
  if ($('cname')) $('cname').value = state.name;
  refreshJson();
  $('out').classList.add('show');
}

// ---------- boot ----------
async function boot() {
  resize();
  animate();
  bindSliders();
  const [cat, sk, ch] = await Promise.all([
    fetch('./catalog.json?t=' + Date.now()).then((r) => r.json()),
    fetch('./skins.json').then((r) => r.json()),
    fetch('./cheeks.json?t=' + Date.now()).then((r) => r.json()).catch(() => []),
  ]);
  PROPS = await fetch('./props.json?t=' + Date.now()).then((r) => r.json()).catch(() => []);
  await loadShapeIndex();
  catalog = cat;
  skins = sk;
  CHEEKS = ch || [];
  renderSkins();
  renderEyes();
  renderHairColors();
  renderTabs();
  renderFilters();
  renderItems();
  // draw the UI first, then bring the body in without blocking the first paint
  const bodyReady = loadBody(state.gender).catch((e) => console.warn('body load', e));
  const _q0 = new URLSearchParams(location.search);
  if (false && !_q0.get('demo') && !_q0.get('only')) { try { await applyDefaultLook(); } catch (e) { console.warn('default look', e); } }
  window.__dbg = { scene, characterRoot, camera, controls, renderer, state, catalog, pickItem, clearSlot,
    get body() { return body; },
    listMeshes() { const a = []; characterRoot.traverse((o) => { if (o.isMesh || o.isSkinnedMesh) a.push((o.visible ? '+' : '-') + o.name + ' :: ' + ((o.material && o.material.name) || '')); }); return a; } };
  toast('اسحب لتدوير الشخصية', 2600);
  const qs = new URLSearchParams(location.search);
  await bodyReady;
  if (qs.get('eye')) { state.eye = '#' + qs.get('eye'); state.eyeOn = true; buildEyes(); renderEyes(); }
  if (qs.get('skin')) { state.skin = qs.get('skin'); applySkin(state.skin); renderSkins(); }
  if (qs.get('g') === 'f' && state.gender !== 'f') {
    state.gender = 'f'; state.filter = 'f';
    $('gf').classList.add('on'); $('gm').classList.remove('on');
    await switchGender();
  }
  if (qs.get('demo') || qs.get('only')) {
    const g = state.gender;
    const picks = [];
    const only = qs.get('only');
    if (only) picks.push(only);
    else {
      picks.push(qs.get('outfit') || (g === 'm' ? 'male_casualsuit01' : 'toigo_dress_with_tiered_skirt'));
      if (qs.get('top')) picks.push(qs.get('top'));
      if (qs.get('bottom')) picks.push(qs.get('bottom'));
      picks.push(qs.get('shoes') || (g === 'm' ? 'toigo_ankle_boots_male' : 'toigo_ballet_flats'));
      if (!qs.get('nohair')) picks.push(qs.get('hair') || (g === 'm' ? 'culturalibre_hair_05' : 'elvs_50s_updo'));
    }
    for (const n of picks) {
      const it = catalog.find((x) => x.n === n);
      if (it) await pickItem(it);
    }
    if (qs.get('haircolor')) setHairColor(qs.get('haircolor'));
    frameCamera();
    if (qs.get('faceview') && body) {
      const head = body.boneMap['head'] || body.boneMap['Head'];
      if (head) {
        const p2 = new THREE.Vector3();
        head.getWorldPosition(p2);
        characterRoot.worldToLocal(p2);
        controls.target.set(p2.x, p2.y + 0.045, p2.z);
        camera.position.set(p2.x + 0.1, p2.y + 0.09, p2.z + 0.4);
        camera.near = 0.01;
        camera.updateProjectionMatrix();
        controls.update();
      }
    }
  }

  $('gm').onclick = async () => {
    if (state.gender === 'm') return;
    state.gender = 'm';
    state.filter = 'm';
    $('gm').classList.add('on'); $('gf').classList.remove('on');
    renderFilters(); renderItems();
    await switchGender();
  };
  $('gf').onclick = async () => {
    if (state.gender === 'f') return;
    state.gender = 'f';
    state.filter = 'f';
    $('gf').classList.add('on'); $('gm').classList.remove('on');
    renderFilters(); renderItems();
    await switchGender();
  };
  $('clear').onclick = () => {
    ['top', 'bottom', 'outfit', 'shoes', 'brows', 'lashes'].forEach((s) => { clearSlot(s); if (state.slots[s] !== undefined) state.slots[s] = null; else state[s] = null; });
    state.cheeks = null; resetFaceMorph(); renderItems();
    markSelection();
  };
  $('face').onclick = () => {
    if (!body) return;
    const head = body.boneMap['head'] || body.boneMap['Head'];
    if (!head) return;
    const p = new THREE.Vector3();
    head.getWorldPosition(p);
    characterRoot.worldToLocal(p);
    controls.target.set(p.x, p.y + 0.06, p.z);
    camera.position.set(p.x + 0.16, p.y + 0.12, p.z + 0.52);
    camera.near = 0.01;
    camera.updateProjectionMatrix();
    controls.update();
    toast('منظر الوش — اسحب للتغيير', 2000);
  };
  if ($('full')) $('full').onclick = () => { frameCamera(); camera.fov = 32; camera.updateProjectionMatrix(); toast('الجسم كامل', 1600); };
  $('save').onclick = openOutput;
  if ($('open')) $('open').onclick = () => { if ($('openfile')) $('openfile').click(); };
  if ($('openfile')) $('openfile').addEventListener('change', async (ev) => {
    const f = ev.target.files && ev.target.files[0];
    if (!f) return;
    try {
      const obj = JSON.parse(await f.text());
      await importCharacter(obj);
      toast('اتفتحت: ' + (obj.name || 'شخصية'), 2400);
    } catch (e) {
      console.warn('import failed', e);
      toast('الملف مش مقروء', 2600);
    }
    ev.target.value = '';
  });
  if ($('cname')) {
    $('cname').addEventListener('input', () => {
      state.name = $('cname').value;
      state.nameAuto = false;
      refreshJson();
    });
  }
  $('close').onclick = () => $('out').classList.remove('show');
  $('copy').onclick = async () => {
    try {
      await navigator.clipboard.writeText($('json').value);
      toast('اتنسخ');
    } catch (e) {
      $('json').select();
      toast('اختار النص وانسخه', 2600);
    }
  };
  $('dl').onclick = () => {
    try {
      const prev = parseInt(localStorage.getItem('sgNameSeq') || '0', 10) || 0;
      localStorage.setItem('sgNameSeq', String(Math.max(prev, state.nameSeq || 0)));
    } catch (e) {}
    state.nameAuto = false;
    const blob = new Blob([$('json').value], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const fn = (state.name || 'character').replace(/[\\/:*?"<>|]/g, '').trim() || 'character';
    a.download = fn + '.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
  };
}

async function importCharacter(obj) {
  if (!obj || typeof obj !== 'object') throw new Error('bad json');
  const g = obj.gender === 'f' ? 'f' : 'm';
  if (state.gender !== g) {
    state.gender = g; state.filter = g;
    if ($('gf')) $('gf').classList.toggle('on', g === 'f');
    if ($('gm')) $('gm').classList.toggle('on', g === 'm');
    await switchGender();
  }
  ['top', 'bottom', 'outfit', 'shoes', 'hair', 'brows', 'lashes', 'cheeks', 'hats'].forEach((s) => {
    try { clearSlot(s); } catch (e) {}
    if (state.slots && s in state.slots) state.slots[s] = null;
  });
  state.hair = null; state.brows = null; state.lashes = null; state.cheeks = null;
  state.props.hats = null; state.hairColor = null;
  builtInHairMeshes.forEach((m) => { m.visible = false; });
  builtInClothMeshes.forEach((m) => { m.visible = false; });
  state.skin = obj.skin || null; applySkin(state.skin);
  const c = obj.clothes || {};
  for (const n of [c.top, c.bottom, c.outfit, c.shoes, obj.hair, obj.brows, obj.lashes, obj.hats]) {
    if (!n) continue;
    const it = catalog.find((x) => x.n === n);
    if (!it) { console.warn('import: not in library', n); continue; }
    try { await pickItem(it); } catch (e) { console.warn('import pick', n, e); }
  }
  if (obj.hair_color) setHairColor(obj.hair_color);
  state.eye = obj.eye_color || '#5b3a1e';
  state.eyeOn = !!obj.eye_color;
  buildEyes();
  state.name = obj.name || null; state.nameAuto = false;
  if ($('cname')) $('cname').value = state.name || '';
  try { renderSkins(); } catch (e) {}
  try { renderEyes(); } catch (e) {}
  try { markSelection(); } catch (e) {}
  frameCamera();
  refreshJson();
}
window.__importCharacter = importCharacter;

async function applyDefaultLook() {
  const g = state.gender;
  const picks = g === 'm'
    ? ['elvs_male_logo_tshirt1', 'mindfront_male_trousers_1', 'shoes01', 'culturalibre_hair_05']
    : ['elvs_frilled_party_dress', 'shoes02', 'elvs_50s_updo'];
  for (const n of picks) {
    const it = catalog.find((x) => x.n === n);
    if (it) { try { await pickItem(it); } catch (e) { console.warn('default pick', n, e); } }
  }
  frameCamera();
}

async function switchGender() {
  ['top', 'bottom', 'outfit', 'shoes', 'hair'].forEach((s) => { clearSlot(s); state.slots[s] = null; });
  const hair = state.hair;
  state.hair = null;
  await loadBody(state.gender);
  if (hair) {
    const item = catalog.find((i) => i.n === hair && i.k === 'hair');
    if (item) await pickItem(item);
  }
  markSelection();
}

boot().catch((e) => {
  console.error(e);
  $('loading').textContent = 'في مشكلة في التحميل';
});
