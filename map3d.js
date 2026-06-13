// ===== 3D 위성 지도 렌더러 (Three.js) =====
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { CSS2DRenderer, CSS2DObject } from 'three/addons/renderers/CSS2DRenderer.js';

const Z = 7; // 위성/고도 타일 줌레벨
const W = 220; // 지형 가로 월드 폭
const METERS_TO_WORLD = 0.02;
const OCEAN_Y = 0.35;
const PIN_H = 7;

let scene, camera, renderer, labelRenderer, controls;
let raycaster, pointer;
let onClickCb = null;
let ready = false;
let waterMesh = null, waterBase = null;
let clock = null;
const markers = new Map();   // id -> { group, sphere, label, ring }
const edgeLines = new Map();  // 'a-b' -> Line
const pickables = [];

// ---- 타일/좌표 변환 ----
const lon2tileX = (lon) => (lon + 180) / 360 * Math.pow(2, Z);
const lat2tileY = (lat) => {
  const r = lat * Math.PI / 180;
  return (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * Math.pow(2, Z);
};

let TILE = null; // {minX, minY, countX, countY, D}
function computeTiles() {
  const e = MAP_EXTENT;
  const minX = Math.floor(lon2tileX(e.lonMin));
  const maxX = Math.floor(lon2tileX(e.lonMax));
  const minY = Math.floor(lat2tileY(e.latMax)); // 위도 큰 쪽이 타일 y 작음(북쪽)
  const maxY = Math.floor(lat2tileY(e.latMin));
  const countX = maxX - minX + 1;
  const countY = maxY - minY + 1;
  const D = W * countY / countX;
  TILE = { minX, minY, countX, countY, D };
}

// 위경도 -> 정규화 uv (0..1, v=0이 북쪽)
function project(lon, lat) {
  const u = (lon2tileX(lon) - TILE.minX) / TILE.countX;
  const v = (lat2tileY(lat) - TILE.minY) / TILE.countY;
  return { u: Math.min(1, Math.max(0, u)), v: Math.min(1, Math.max(0, v)) };
}
function worldXZ(u, v) { return { x: (u - 0.5) * W, z: (v - 0.5) * TILE.D }; }

// ---- 고도 데이터 ----
let HEIGHT = null; // { data:Float32Array, w, h }
function heightMeters(u, v) {
  if (!HEIGHT) return 0;
  const { data, w, h } = HEIGHT;
  const fx = u * (w - 1), fy = v * (h - 1);
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const x1 = Math.min(w - 1, x0 + 1), y1 = Math.min(h - 1, y0 + 1);
  const tx = fx - x0, ty = fy - y0;
  const a = data[y0 * w + x0], b = data[y0 * w + x1];
  const c = data[y1 * w + x0], d = data[y1 * w + x1];
  const top = a + (b - a) * tx, bot = c + (d - c) * tx;
  return top + (bot - top) * ty;
}
function heightWorld(u, v) { return Math.max(0, heightMeters(u, v)) * METERS_TO_WORLD; }

function loadImage(url) {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

// 위성 타일을 캔버스에 합성 -> 텍스처
async function buildSatelliteTexture() {
  const { minX, minY, countX, countY } = TILE;
  const cv = document.createElement('canvas');
  cv.width = countX * 256; cv.height = countY * 256;
  const c = cv.getContext('2d');
  c.fillStyle = '#16384f'; c.fillRect(0, 0, cv.width, cv.height); // 바다색 배경
  let ok = 0;
  const jobs = [];
  for (let x = 0; x < countX; x++) {
    for (let y = 0; y < countY; y++) {
      const tx = minX + x, ty = minY + y;
      const url = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${Z}/${ty}/${tx}`;
      jobs.push(loadImage(url).then(img => {
        if (img) { c.drawImage(img, x * 256, y * 256, 256, 256); ok++; }
      }));
    }
  }
  await Promise.all(jobs);
  if (ok === 0) return null;
  const tex = new THREE.CanvasTexture(cv);
  tex.flipY = false;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

// 고도 타일 -> 다운샘플 높이맵
async function buildHeightData() {
  const { minX, minY, countX, countY } = TILE;
  const ds = 64; // 타일당 다운샘플 픽셀
  const cv = document.createElement('canvas');
  cv.width = countX * ds; cv.height = countY * ds;
  const c = cv.getContext('2d');
  let ok = 0;
  const jobs = [];
  for (let x = 0; x < countX; x++) {
    for (let y = 0; y < countY; y++) {
      const tx = minX + x, ty = minY + y;
      const url = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${tx}/${ty}.png`;
      jobs.push(loadImage(url).then(img => {
        if (img) { c.drawImage(img, x * ds, y * ds, ds, ds); ok++; }
      }));
    }
  }
  await Promise.all(jobs);
  if (ok === 0) return;
  let imgData;
  try { imgData = c.getImageData(0, 0, cv.width, cv.height); }
  catch (e) { return; } // CORS 오염 시 평지 유지
  const w = cv.width, h = cv.height;
  const data = new Float32Array(w * h);
  const px = imgData.data;
  for (let i = 0; i < w * h; i++) {
    const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
    data[i] = (r * 256 + g + b / 256) - 32768;
  }
  HEIGHT = { data, w, h };
}

// ---- 지형 메시 ----
let terrainMesh = null;
function buildTerrain(texture) {
  const gx = 180, gz = Math.round(180 * TILE.countY / TILE.countX);
  const geo = new THREE.BufferGeometry();
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= gz; j++) {
    for (let i = 0; i <= gx; i++) {
      const u = i / gx, v = j / gz;
      const { x, z } = worldXZ(u, v);
      pos.push(x, heightWorld(u, v), z);
      uv.push(u, v);
    }
  }
  const row = gx + 1;
  for (let j = 0; j < gz; j++) {
    for (let i = 0; i < gx; i++) {
      const a = j * row + i, b = a + 1, cc = a + row, d = cc + 1;
      idx.push(a, cc, b, b, cc, d);
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();

  let mat;
  if (texture) {
    mat = new THREE.MeshStandardMaterial({ map: texture, roughness: 0.95, metalness: 0.02 });
  } else {
    // 폴백: 고도 기반 색
    const colors = [];
    for (let j = 0; j <= gz; j++) for (let i = 0; i <= gx; i++) {
      const m = heightMeters(i / gx, j / gz);
      let col;
      if (m < 2) col = new THREE.Color('#244a63');
      else if (m < 150) col = new THREE.Color('#3f7a3a');
      else if (m < 600) col = new THREE.Color('#6b7e3a');
      else if (m < 1200) col = new THREE.Color('#8a6f43');
      else col = new THREE.Color('#cdd3d8');
      colors.push(col.r, col.g, col.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 0 });
  }
  if (terrainMesh) { scene.remove(terrainMesh); terrainMesh.geometry.dispose(); }
  terrainMesh = new THREE.Mesh(geo, mat);
  terrainMesh.renderOrder = 0;
  scene.add(terrainMesh);
}

// ---- 바다 ----
function buildOcean() {
  const geo = new THREE.PlaneGeometry(W * 2.8, TILE.D * 2.8, 80, 80);
  geo.rotateX(-Math.PI / 2);
  waterBase = Float32Array.from(geo.attributes.position.array);
  const mat = new THREE.MeshStandardMaterial({
    color: 0x1d4f70, transparent: true, opacity: 0.86,
    roughness: 0.12, metalness: 0.55,
  });
  waterMesh = new THREE.Mesh(geo, mat);
  waterMesh.position.y = OCEAN_Y;
  scene.add(waterMesh);
}
function animateWater(t) {
  if (!waterMesh) return;
  const p = waterMesh.geometry.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = waterBase[i * 3], z = waterBase[i * 3 + 2];
    const y = Math.sin(x * 0.05 + t * 1.1) * 0.35 + Math.cos(z * 0.06 + t * 0.9) * 0.3;
    p.array[i * 3 + 1] = y;
  }
  p.needsUpdate = true;
  waterMesh.geometry.computeVertexNormals();
}

// ---- 지역 마커 ----
const OWNER_COLOR = { south: 0x2f7de1, north: 0xd8403a, neutral: 0x6b7785 };
function buildMarkers(provs) {
  provs.forEach(p => {
    const { u, v } = project(p.lon, p.lat);
    const { x, z } = worldXZ(u, v);
    const y = heightWorld(u, v);
    const group = new THREE.Group();
    group.position.set(x, y, z);

    // 기둥
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(1.1, 1.4, PIN_H, 12),
      new THREE.MeshStandardMaterial({ color: 0x223040, roughness: 0.6, metalness: 0.3 })
    );
    pillar.position.y = PIN_H / 2;
    group.add(pillar);

    // 헤드 구체
    const sphere = new THREE.Mesh(
      new THREE.SphereGeometry(p.capital ? 3 : 2.4, 20, 16),
      new THREE.MeshStandardMaterial({ color: OWNER_COLOR[p.owner], emissive: OWNER_COLOR[p.owner], emissiveIntensity: 0.25, roughness: 0.35, metalness: 0.2 })
    );
    sphere.position.y = PIN_H + (p.capital ? 3 : 2.4);
    sphere.userData.pid = p.id;
    pillar.userData.pid = p.id;
    group.add(sphere);
    pickables.push(sphere, pillar);

    // 수도 링
    if (p.capital) {
      const ring = new THREE.Mesh(
        new THREE.TorusGeometry(4.6, 0.4, 8, 32),
        new THREE.MeshStandardMaterial({ color: 0xe9b949, emissive: 0xe9b949, emissiveIntensity: 0.5 })
      );
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.4;
      group.add(ring);
    }

    // 타깃 표시 링(공격/이동 가능 시 표시)
    const targetRing = new THREE.Mesh(
      new THREE.RingGeometry(4.8, 6.2, 32),
      new THREE.MeshBasicMaterial({ color: 0xff5a52, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    targetRing.rotation.x = -Math.PI / 2;
    targetRing.position.y = 0.5;
    targetRing.visible = false;
    group.add(targetRing);

    // 라벨
    const div = document.createElement('div');
    div.className = 'prov-label ' + p.owner;
    div.innerHTML = `<span class="pl-troops">${p.troops}</span><span class="pl-name">${p.capital ? '★ ' : ''}${p.name}</span>`;
    const label = new CSS2DObject(div);
    label.position.set(0, PIN_H + 9, 0);
    group.add(label);

    scene.add(group);
    markers.set(p.id, { group, sphere, label, ring: targetRing, div });
  });
}

function buildEdges(provs) {
  const seen = new Set();
  provs.forEach(p => {
    (ADJACENCY[p.id] || []).forEach(nid => {
      const key = [p.id, nid].sort().join('-');
      if (seen.has(key)) return;
      seen.add(key);
      const q = provs.find(x => x.id === nid);
      const a = markers.get(p.id).group.position;
      const b = markers.get(q.id).group.position;
      const geo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(a.x, a.y + 1.5, a.z), new THREE.Vector3(b.x, b.y + 1.5, b.z)
      ]);
      const mat = new THREE.LineBasicMaterial({ color: 0x88a0b8, transparent: true, opacity: 0.35 });
      const line = new THREE.Line(geo, mat);
      scene.add(line);
      edgeLines.set(key, { line, a: p.id, b: nid });
    });
  });
}

// ================= 공개 API =================
function init(provs, onClick) {
  onClickCb = onClick;
  const container = document.getElementById('scene');
  computeTiles();

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9fc0e0);
  scene.fog = new THREE.Fog(0x9fc0e0, 380, 720);

  const w = container.clientWidth, h = container.clientHeight;
  camera = new THREE.PerspectiveCamera(48, w / h, 0.5, 3000);
  camera.position.set(0, 165, 245);

  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(w, h);
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  container.appendChild(renderer.domElement);

  labelRenderer = new CSS2DRenderer();
  labelRenderer.setSize(w, h);
  labelRenderer.domElement.style.position = 'absolute';
  labelRenderer.domElement.style.top = '0';
  labelRenderer.domElement.style.pointerEvents = 'none';
  container.appendChild(labelRenderer.domElement);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 0, 0);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 70;
  controls.maxDistance = 600;
  controls.minPolarAngle = 0.15;
  controls.maxPolarAngle = 1.45;

  scene.add(new THREE.HemisphereLight(0xcfe2f5, 0x40402c, 0.85));
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.15);
  sun.position.set(-180, 260, 160);
  scene.add(sun);

  // 임시 평지 지형(텍스처/고도 로딩 전)
  buildTerrain(null);
  buildOcean();
  buildMarkers(provs);
  buildEdges(provs);

  raycaster = new THREE.Raycaster();
  pointer = new THREE.Vector2();
  setupInput(container);

  clock = new THREE.Clock();
  ready = true;
  animate();
  window.addEventListener('resize', onResize);
  const ro = new ResizeObserver(onResize);
  ro.observe(container);

  // 비동기로 실제 위성/고도 로딩 후 지형 갱신
  loadTerrainAssets(provs);
}

async function loadTerrainAssets(provs) {
  try {
    await buildHeightData();
    const tex = await buildSatelliteTexture();
    buildTerrain(tex);
    // 고도 반영해 마커/엣지 높이 재배치
    provs.forEach(p => {
      const { u, v } = project(p.lon, p.lat);
      const y = heightWorld(u, v);
      const m = markers.get(p.id);
      if (m) m.group.position.y = y;
    });
    edgeLines.forEach(({ line, a, b }) => {
      const pa = markers.get(a).group.position, pb = markers.get(b).group.position;
      line.geometry.setFromPoints([
        new THREE.Vector3(pa.x, pa.y + 1.5, pa.z), new THREE.Vector3(pb.x, pb.y + 1.5, pb.z)
      ]);
    });
  } catch (e) {
    console.warn('지형 에셋 로딩 실패, 폴백 사용:', e);
  } finally {
    const ld = document.getElementById('map-loading');
    if (ld) ld.classList.add('hidden');
  }
}

function onResize() {
  const container = document.getElementById('scene');
  if (!container) return;
  const w = container.clientWidth, h = container.clientHeight;
  camera.aspect = w / h; camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  labelRenderer.setSize(w, h);
}

function setupInput(container) {
  let downX = 0, downY = 0, downT = 0;
  const el = renderer.domElement;
  el.addEventListener('pointerdown', e => { downX = e.clientX; downY = e.clientY; downT = performance.now(); });
  el.addEventListener('pointerup', e => {
    const moved = Math.hypot(e.clientX - downX, e.clientY - downY);
    if (moved > 6 || performance.now() - downT > 450) return; // 드래그는 무시
    const rect = el.getBoundingClientRect();
    pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
    pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(pointer, camera);
    const hits = raycaster.intersectObjects(pickables, false);
    if (hits.length && onClickCb) onClickCb(hits[0].object.userData.pid);
  });
}

function animate() {
  requestAnimationFrame(animate);
  const t = clock.getElapsedTime();
  animateWater(t);
  controls.update();
  // 마커 헤드 살짝 맥동
  markers.forEach(m => { m.sphere.rotation.y += 0.01; });
  renderer.render(scene, camera);
  labelRenderer.render(scene, camera);
}

// 게임 상태로 시각 갱신
function update(state) {
  if (!ready) return;
  const provById = {};
  state.provs.forEach(p => provById[p.id] = p);
  const sel = state.selected ? provById[state.selected] : null;

  state.provs.forEach(p => {
    const m = markers.get(p.id);
    if (!m) return;
    const col = OWNER_COLOR[p.owner];
    m.sphere.material.color.setHex(col);
    m.sphere.material.emissive.setHex(col);
    const isSel = sel && sel.id === p.id;
    m.sphere.material.emissiveIntensity = isSel ? 0.85 : 0.25;
    m.group.scale.setScalar(isSel ? 1.35 : 1);

    // 라벨
    m.div.className = 'prov-label ' + p.owner;
    m.div.innerHTML = `<span class="pl-troops">${p.troops}</span><span class="pl-name">${p.capital ? '★ ' : ''}${p.name}</span>`;

    // 타깃 링
    let show = false, color = 0xff5a52;
    if (sel && sel.owner === 'south' && !state.acted.has(sel.id) && (ADJACENCY[sel.id] || []).includes(p.id)) {
      if (p.owner === 'north') { show = true; color = 0xff5a52; }
      else if (p.owner === 'south' && p.id !== sel.id) { show = true; color = 0x46c06a; }
    }
    m.ring.visible = show;
    if (show) m.ring.material.color.setHex(color);
  });

  // 전선 라인 색
  edgeLines.forEach(({ line, a, b }) => {
    const front = provById[a].owner !== provById[b].owner;
    line.material.color.setHex(front ? 0xe9772b : 0x88a0b8);
    line.material.opacity = front ? 0.7 : 0.3;
  });
}

window.Map3D = { init, update, get ready() { return ready; } };
