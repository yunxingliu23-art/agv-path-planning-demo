import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';

const COLORS_AGV = ['#E41A1C', '#377EB8', '#4DAF4A', '#984EA3', '#FF7F00'];
const PHASE_TEXT = {
  idle: '待开始', search: '搜索中', exec: '执行中', done: '已完成', nopath: '无可行路径', stopped: '已停止',
};

const S = {
  cols: 64,
  rows: 48,
  blocked: new Set(),
  start: [1, 1],
  goal: [63, 41],
  mode: 'single',
  algorithm: 'astar',
  people: { enabled: true, count: 5, period: 2, seed: 11 },
  agents: [],
  independent: false,
  presets: {},
  scenarios: {},
  trace: null,
  phase: 'idle',
  searchEvents: [],
  searchIndex: 0,
  ticks: [],
  tickIndex: 0,
  expanded: 0,
  replans: 0,
  currentTick: 0,
  arrived: 0,
  waits: 0,
  playing: false,
  acc: 0,
  showSafety: true,
  showTrail: true,
  showSearch: true,
  trailHistory: new Map(),
  replanUntil: 0,
  toastTimer: null,
};

const $ = (selector) => document.querySelector(selector);
const sceneHost = $('#scene');

let renderer, scene, camera, controls, clock;
let mapGroup, markerGroup, goalGroup;
let shelfMesh = null;
let markerA = null;
let markerB = null;
let tileMesh = null;
let tileCount = 0;
let currentTile = null;
let agvGroup, peopleGroup, pathGroup, trailGroup, conflictGroup;
let agvObjects = new Map();
let peopleMeshes = [];
let pathMesh = null;
let replanMeshes = [];
let replanUntil = 0;

const dummy = new THREE.Object3D();

// ---------- 基础工具 ----------
const keyOf = (x, y) => `${x},${y}`;
const parseKey = (key) => key.split(',').map(Number);
const display = (cell) => `${cell[1] + 1},${cell[0] + 1}`;
const free = (cell) => {
  const [x, y] = cell;
  return x >= 0 && x < S.cols && y >= 0 && y < S.rows && !S.blocked.has(keyOf(x, y));
};
const fmt = (value, digits = 1) => {
  if (value === null || value === undefined) return '—';
  if (typeof value !== 'number') return String(value);
  return Number.isInteger(value) ? String(value) : value.toFixed(digits);
};

function parseCoord(text) {
  let value = String(text).trim().replace(/[（），]/g, (ch) => ({ '（': '(', '）': ')', '，': ',' }[ch]));
  if (value.startsWith('(') || value.endsWith(')')) {
    if (!(value.startsWith('(') && value.endsWith(')'))) throw new Error('括号必须成对');
    value = value.slice(1, -1).trim();
  }
  const match = value.match(/^(\d+)(?:\s*,\s*|\s+)(\d+)$/);
  if (!match) throw new Error('请输入“行,列”，例如 2,2');
  const row = Number(match[1]);
  const col = Number(match[2]);
  if (row < 1 || row > S.rows || col < 1 || col > S.cols) {
    throw new Error(`坐标超出范围：行 1–${S.rows}，列 1–${S.cols}`);
  }
  return [col - 1, row - 1];
}

function toast(text, isError = false) {
  const el = $('#toast');
  el.textContent = text;
  el.classList.toggle('error', Boolean(isError));
  el.classList.add('show');
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function world(cell, height = 0) {
  const [x, y] = cell;
  return new THREE.Vector3(x - S.cols / 2 + 0.5, height, y - S.rows / 2 + 0.5);
}

function agentColor(index) {
  return COLORS_AGV[index % COLORS_AGV.length];
}

function multiAgents() {
  if (S.trace && S.trace.mode === 'multi' && S.trace.agents) return S.trace.agents;
  return S.agents.map((agent, index) => ({
    id: index,
    color: agentColor(index),
    start: agent.start,
    goal: agent.goal,
  }));
}

// ---------- 场景 ----------
function initThree() {
  renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(sceneHost.clientWidth, sceneHost.clientHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.98;
  sceneHost.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b1726);
  scene.fog = new THREE.Fog(0x0b1726, 110, 215);

  camera = new THREE.PerspectiveCamera(45, sceneHost.clientWidth / sceneHost.clientHeight, 0.1, 600);
  resetCamera();

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 18;
  controls.maxDistance = 190;
  controls.maxPolarAngle = Math.PI * 0.48;
  controls.target.set(0, 0, 0);

  scene.add(new THREE.HemisphereLight(0xcfe4ff, 0x1a2330, 0.95));
  const sun = new THREE.DirectionalLight(0xffffff, 1.9);
  sun.position.set(45, 85, 35);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -50;
  sun.shadow.camera.right = 50;
  sun.shadow.camera.top = 50;
  sun.shadow.camera.bottom = -50;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 220;
  sun.shadow.bias = -0.0006;
  scene.add(sun);
  const fill = new THREE.DirectionalLight(0x7fb6ff, 0.5);
  fill.position.set(-45, 42, -40);
  scene.add(fill);

  mapGroup = new THREE.Group();
  markerGroup = new THREE.Group();
  goalGroup = new THREE.Group();
  agvGroup = new THREE.Group();
  peopleGroup = new THREE.Group();
  pathGroup = new THREE.Group();
  trailGroup = new THREE.Group();
  conflictGroup = new THREE.Group();
  scene.add(mapGroup, markerGroup, goalGroup, agvGroup, peopleGroup, pathGroup, trailGroup, conflictGroup);

  clock = new THREE.Clock();
  window.addEventListener('resize', resize);
}

function resetCamera() {
  const span = Math.max(S.cols, S.rows, 20);
  camera.position.set(span * 0.82, span * 0.92, span * 1.12);
  camera.lookAt(0, 0, 0);
  if (controls) {
    controls.target.set(0, 0, 0);
    controls.update();
  }
}

function resize() {
  if (!renderer || !camera) return;
  const width = sceneHost.clientWidth;
  const height = sceneHost.clientHeight;
  if (!width || !height) return;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height);
}

function disposeNode(node) {
  if (!node) return;
  node.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((material) => {
        if (material.map) material.map.dispose();
        material.dispose();
      });
    }
  });
  if (node.parent) node.parent.remove(node);
}

function clearGroup(group) {
  if (!group) return;
  for (let index = group.children.length - 1; index >= 0; index -= 1) {
    const child = group.children[index];
    group.remove(child);
    disposeNode(child);
  }
}

// ---------- 地图 ----------
function makeLabelSprite(text, colorHex) {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, 128, 128);
  ctx.beginPath();
  ctx.arc(64, 64, 46, 0, Math.PI * 2);
  ctx.fillStyle = '#0b1726';
  ctx.fill();
  ctx.lineWidth = 7;
  ctx.strokeStyle = colorHex;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  ctx.font = '700 62px "Microsoft YaHei", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 68);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const material = new THREE.SpriteMaterial({ map: texture, transparent: true, depthWrite: false });
  const sprite = new THREE.Sprite(material);
  sprite.scale.set(1.05, 1.05, 1.05);
  return sprite;
}

function makeMarker(cell, color, label) {
  const group = new THREE.Group();
  const p = world(cell);
  group.position.set(p.x, 0, p.z);
  const hex = `#${color.toString(16).padStart(6, '0')}`;
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.34, 0.46, 32),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.9, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;
  group.add(ring);
  const orb = new THREE.Mesh(
    new THREE.SphereGeometry(0.27, 20, 16),
    new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.35, roughness: 0.4 }),
  );
  orb.position.y = 0.5;
  orb.castShadow = true;
  group.add(orb);
  const sprite = makeLabelSprite(label, hex);
  sprite.position.y = 1.15;
  group.add(sprite);
  return group;
}

function makeGoalMarker(cell, color, label) {
  const group = new THREE.Group();
  const p = world(cell);
  group.position.set(p.x, 0, p.z);
  const colorObject = new THREE.Color(color);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.3, 0.42, 28),
    new THREE.MeshBasicMaterial({ color: colorObject, transparent: true, opacity: 0.75, side: THREE.DoubleSide }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.04;
  group.add(ring);
  const sprite = makeLabelSprite(label, color);
  sprite.position.y = 0.55;
  sprite.scale.set(0.7, 0.7, 0.7);
  group.add(sprite);
  return group;
}

function buildGoals(useTrace = false) {
  clearGroup(goalGroup);
  if (S.mode !== 'multi') return;
  const agents = useTrace && S.trace && S.trace.mode === 'multi' && S.trace.agents
    ? S.trace.agents
    : S.agents.map((agent, index) => ({ id: index, color: agentColor(index), start: agent.start, goal: agent.goal }));
  agents.forEach((agent, index) => {
    goalGroup.add(makeGoalMarker(agent.goal, agent.color || agentColor(index), String((agent.id ?? index) + 1)));
  });
}

function buildMap() {
  clearGroup(mapGroup);
  clearGroup(markerGroup);
  shelfMesh = null;
  markerA = null;
  markerB = null;

  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(S.cols, S.rows),
    new THREE.MeshStandardMaterial({ color: 0x2f5f86, roughness: 0.92, metalness: 0.04 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  mapGroup.add(floor);

  const points = [];
  for (let x = 0; x <= S.cols; x += 1) {
    points.push(x - S.cols / 2, 0.02, -S.rows / 2, x - S.cols / 2, 0.02, S.rows / 2);
  }
  for (let y = 0; y <= S.rows; y += 1) {
    points.push(-S.cols / 2, 0.02, y - S.rows / 2, S.cols / 2, 0.02, y - S.rows / 2);
  }
  const gridGeometry = new THREE.BufferGeometry();
  gridGeometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
  mapGroup.add(new THREE.LineSegments(
    gridGeometry,
    new THREE.LineBasicMaterial({ color: 0x8fc7ff, transparent: true, opacity: 0.16 }),
  ));

  const borderPoints = [
    -S.cols / 2, 0.03, -S.rows / 2, S.cols / 2, 0.03, -S.rows / 2,
    S.cols / 2, 0.03, S.rows / 2, -S.cols / 2, 0.03, S.rows / 2, -S.cols / 2, 0.03, -S.rows / 2,
  ];
  const borderGeometry = new THREE.BufferGeometry();
  borderGeometry.setAttribute('position', new THREE.Float32BufferAttribute(borderPoints, 3));
  mapGroup.add(new THREE.Line(
    borderGeometry,
    new THREE.LineBasicMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.55 }),
  ));

  if (S.blocked.size) {
    const geometry = new THREE.BoxGeometry(0.96, 1.25, 0.96);
    const material = new THREE.MeshStandardMaterial({ color: 0xC0504D, roughness: 0.72, metalness: 0.08 });
    const mesh = new THREE.InstancedMesh(geometry, material, S.blocked.size);
    let index = 0;
    for (const key of S.blocked) {
      const [x, y] = parseKey(key);
      dummy.position.set(x - S.cols / 2 + 0.5, 0.625, y - S.rows / 2 + 0.5);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
      index += 1;
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    shelfMesh = mesh;
    mapGroup.add(mesh);
  }

  markerA = makeMarker(S.start, 0x22c55e, 'A');
  markerB = makeMarker(S.goal, 0x8b5cf6, 'B');
  markerGroup.add(markerA, markerB);
  markerA.visible = S.mode === 'single';
  markerB.visible = S.mode === 'single';
  buildGoals(false);
}

// ---------- 动态对象 ----------
function makeAGV(color) {
  const group = new THREE.Group();
  const colorObject = new THREE.Color(color);
  const body = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.38, 0.62),
    new THREE.MeshStandardMaterial({ color: colorObject, roughness: 0.35, metalness: 0.35 }),
  );
  body.position.y = 0.22;
  body.castShadow = true;
  group.add(body);
  const top = new THREE.Mesh(
    new THREE.CylinderGeometry(0.17, 0.17, 0.18, 16),
    new THREE.MeshStandardMaterial({ color: 0xfff7ed, emissive: colorObject, emissiveIntensity: 0.35, roughness: 0.4 }),
  );
  top.position.y = 0.5;
  group.add(top);
  const front = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.1, 0.08),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  front.position.set(0, 0.3, 0.34);
  group.add(front);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.85, 0.96, 36),
    new THREE.MeshBasicMaterial({ color: colorObject, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.025;
  ring.visible = S.showSafety;
  group.userData.ring = ring;
  group.add(ring);
  return group;
}

function buildAGVs() {
  clearGroup(agvGroup);
  agvObjects = new Map();
  if (S.mode === 'single') {
    const start = S.trace && S.trace.start ? S.trace.start : S.start;
    const group = makeAGV(COLORS_AGV[0]);
    group.position.copy(world(start));
    agvGroup.add(group);
    agvObjects.set(0, group);
  } else {
    const agents = multiAgents();
    agents.forEach((agent) => {
      const start = S.trace ? agent.start : (S.agents[agent.id] ? S.agents[agent.id].start : agent.start);
      const group = makeAGV(agent.color || agentColor(agent.id));
      group.position.copy(world(start));
      agvGroup.add(group);
      agvObjects.set(agent.id, group);
    });
  }
}

function updateAGV(id, cell) {
  const object = agvObjects.get(id);
  if (!object) return;
  object.position.copy(world(cell));
}

function makePerson() {
  const mesh = new THREE.Mesh(
    new THREE.CapsuleGeometry(0.13, 0.24, 4, 10),
    new THREE.MeshStandardMaterial({ color: 0xF06292, roughness: 0.5, emissive: 0x5a1a33, emissiveIntensity: 0.3 }),
  );
  mesh.position.y = 0.36;
  mesh.castShadow = true;
  return mesh;
}

function updatePeople(cells) {
  const list = cells || [];
  if (peopleMeshes.length !== list.length) {
    clearGroup(peopleGroup);
    peopleMeshes = list.map(() => {
      const mesh = makePerson();
      peopleGroup.add(mesh);
      return mesh;
    });
  }
  list.forEach((cell, index) => {
    const mesh = peopleMeshes[index];
    if (mesh) mesh.position.copy(world(cell, 0.36));
  });
  peopleGroup.visible = list.length > 0;
}

function makeRibbon(path, color, width = 0.16, opacity = 0.95, height = 0.08) {
  if (!path || path.length < 2) return null;
  const positions = [];
  const indices = [];
  const half = width / 2;
  for (let index = 0; index < path.length; index += 1) {
    const [x, y] = path[index];
    let dx = 0;
    let dy = 0;
    if (index === 0) {
      dx = path[1][0] - x;
      dy = path[1][1] - y;
    } else if (index === path.length - 1) {
      dx = x - path[index - 1][0];
      dy = y - path[index - 1][1];
    } else {
      dx = path[index + 1][0] - path[index - 1][0];
      dy = path[index + 1][1] - path[index - 1][1];
    }
    const length = Math.hypot(dx, dy) || 1;
    const px = -dy / length * half;
    const py = dx / length * half;
    const cx = x - S.cols / 2 + 0.5;
    const cz = y - S.rows / 2 + 0.5;
    positions.push(cx + px, height, cz + py, cx - px, height, cz - py);
    if (index > 0) {
      const a = (index - 1) * 2;
      const b = a + 1;
      const c = index * 2;
      const d = c + 1;
      indices.push(a, b, c, b, d, c);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  const material = new THREE.MeshBasicMaterial({
    color,
    transparent: true,
    opacity,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(geometry, material);
  mesh.renderOrder = 4;
  return mesh;
}

function setPath(path) {
  if (pathMesh) {
    disposeNode(pathMesh);
    pathMesh = null;
  }
  if (!path || path.length < 2) return;
  pathMesh = makeRibbon(path, 0x4ade80, 0.16, 0.95, 0.09);
  if (pathMesh) pathGroup.add(pathMesh);
}

function clearReplanFlash() {
  replanMeshes.forEach((mesh) => disposeNode(mesh));
  replanMeshes = [];
  replanUntil = 0;
}

function setReplanFlash(oldPath, newPath) {
  clearReplanFlash();
  if (oldPath && oldPath.length > 1) {
    const mesh = makeRibbon(oldPath, 0x9ca3af, 0.14, 0.65, 0.1);
    if (mesh) {
      mesh.renderOrder = 5;
      replanMeshes.push(mesh);
      pathGroup.add(mesh);
    }
  }
  if (newPath && newPath.length > 1) {
    const mesh = makeRibbon(newPath, 0xff8c00, 0.2, 1, 0.11);
    if (mesh) {
      mesh.renderOrder = 6;
      replanMeshes.push(mesh);
      pathGroup.add(mesh);
    }
  }
  replanUntil = performance.now() + 1600;
}

function pushTrail(id, cell) {
  if (!S.trailHistory.has(id)) S.trailHistory.set(id, []);
  const trail = S.trailHistory.get(id);
  const last = trail[trail.length - 1];
  if (!last || last[0] !== cell[0] || last[1] !== cell[1]) {
    trail.push([...cell]);
    if (trail.length > 260) trail.shift();
  }
}

function updateTrails() {
  clearGroup(trailGroup);
  if (!S.showTrail) return;
  const agents = S.mode === 'multi'
    ? multiAgents()
    : [{ id: 0, color: COLORS_AGV[0] }];
  for (const agent of agents) {
    const trail = S.trailHistory.get(agent.id) || [];
    if (trail.length < 2) continue;
    const color = new THREE.Color(agent.color || agentColor(agent.id)).getHex();
    const mesh = makeRibbon(trail, color, 0.075, 0.34, 0.07);
    if (mesh) trailGroup.add(mesh);
  }
}

function setConflicts(cells) {
  clearGroup(conflictGroup);
  for (const [x, y] of cells || []) {
    const p = world([x, y], 0.12);
    const ring = new THREE.Mesh(
      new THREE.TorusGeometry(0.5, 0.055, 8, 28),
      new THREE.MeshBasicMaterial({ color: 0xff2d2d }),
    );
    ring.rotation.x = Math.PI / 2;
    ring.position.copy(p);
    conflictGroup.add(ring);
    for (const angle of [Math.PI / 4, -Math.PI / 4]) {
      const bar = new THREE.Mesh(
        new THREE.BoxGeometry(0.85, 0.06, 0.08),
        new THREE.MeshBasicMaterial({ color: 0xff2d2d }),
      );
      bar.position.copy(p);
      bar.position.y = 0.18;
      bar.rotation.y = angle;
      conflictGroup.add(bar);
    }
  }
}

function buildTiles() {
  if (tileMesh) {
    disposeNode(tileMesh);
    tileMesh = null;
  }
  if (currentTile) {
    disposeNode(currentTile);
    currentTile = null;
  }
  tileCount = 0;
  if (S.mode === 'multi') return;
  const expands = S.searchEvents.filter((event) => event.kind === 'expand');
  if (!expands.length) return;
  const geometry = new THREE.BoxGeometry(0.88, 0.05, 0.88);
  const material = new THREE.MeshBasicMaterial({
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const mesh = new THREE.InstancedMesh(geometry, material, expands.length);
  const low = new THREE.Color(0xfff2cc);
  const high = new THREE.Color(0xf6b26b);
  expands.forEach((event, index) => {
    dummy.position.set(event.x - S.cols / 2 + 0.5, 0.045, event.y - S.rows / 2 + 0.5);
    dummy.updateMatrix();
    mesh.setMatrixAt(index, dummy.matrix);
    const color = low.clone().lerp(high, expands.length > 1 ? index / (expands.length - 1) : 0.5);
    mesh.setColorAt(index, color);
  });
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.needsUpdate = true;
  mesh.count = 0;
  mesh.renderOrder = 2;
  mesh.visible = S.showSearch;
  tileMesh = mesh;
  tileCount = expands.length;
  scene.add(mesh);

  const tile = new THREE.Mesh(
    new THREE.BoxGeometry(0.96, 0.08, 0.96),
    new THREE.MeshBasicMaterial({ color: 0xffffff }),
  );
  tile.position.y = 0.09;
  const edges = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(0.96, 0.08, 0.96)),
    new THREE.LineBasicMaterial({ color: 0xdc2626 }),
  );
  edges.position.y = 0.09;
  const group = new THREE.Group();
  group.add(tile, edges);
  group.visible = false;
  scene.add(group);
  currentTile = group;
}

function applyExpand(event) {
  if (tileMesh && tileMesh.count < tileCount) {
    tileMesh.count += 1;
  }
  if (currentTile) {
    currentTile.position.copy(world([event.x, event.y], 0.1));
    currentTile.visible = S.showSearch;
  }
}

function clearDynamic() {
  clearGroup(agvGroup);
  clearGroup(peopleGroup);
  clearGroup(pathGroup);
  clearGroup(trailGroup);
  clearGroup(conflictGroup);
  agvObjects = new Map();
  peopleMeshes = [];
  pathMesh = null;
  replanMeshes = [];
  if (tileMesh) {
    disposeNode(tileMesh);
    tileMesh = null;
  }
  if (currentTile) {
    disposeNode(currentTile);
    currentTile = null;
  }
  tileCount = 0;
  S.trailHistory = new Map();
  S.currentTick = 0;
  S.expanded = 0;
  S.replans = 0;
  S.arrived = 0;
  S.waits = 0;
  clearReplanFlash();
}

// ---------- 播放 ----------
function resetPlayback() {
  clearDynamic();
  S.trace = null;
  S.phase = 'idle';
  S.playing = false;
  S.acc = 0;
  S.searchEvents = [];
  S.searchIndex = 0;
  S.ticks = [];
  S.tickIndex = 0;
  S.trace = null;
  buildAGVs();
  updatePeople([]);
  updateTrails();
  updateStatus();
  renderMetrics();
  updateTimeline();
}

function buildRequest() {
  return {
    mode: S.mode,
    algorithm: S.algorithm,
    cols: S.cols,
    rows: S.rows,
    blocked: [...S.blocked].map(parseKey),
    start: S.start,
    goal: S.goal,
    people: { ...S.people },
    agents: S.agents.map((agent) => ({ start: agent.start, goal: agent.goal })),
    independent: S.independent,
  };
}

async function run() {
  if (S.mode === 'multi' && S.agents.length === 0) {
    toast('请先在 2D 页添加 AGV，或加载一个预设', true);
    return;
  }
  resetPlayback();
  setStatus('计算中…');
  try {
    const response = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildRequest()),
    });
    const data = await response.json();
    if (!data.ok) {
      toast(data.error || '运行失败', true);
      setStatus('待开始');
      return;
    }
    loadTrace(data);
  } catch (error) {
    console.error(error);
    toast('无法连接后端，请确认服务已启动', true);
    setStatus('待开始');
  }
}

function loadTrace(data) {
  clearDynamic();
  S.trace = data;
  S.mode = data.mode;
  S.algorithm = data.mode === 'multi' ? 'whca' : (data.algorithm_key || S.algorithm);
  S.independent = data.algorithm_key === 'independent';
  updateModeButtons();
  updateAlgoTabs();
  $('#independent').checked = S.independent;
  S.searchEvents = data.search ? data.search.events : [];
  S.searchIndex = 0;
  S.ticks = data.mode === 'multi' ? data.multi.ticks : data.execution.ticks;
  S.tickIndex = 0;
  S.expanded = 0;
  S.replans = 0;
  S.currentTick = 0;
  S.arrived = 0;
  S.waits = 0;
  S.trailHistory = new Map();
  if (data.mode === 'single') {
    S.start = data.start;
    S.goal = data.goal;
    markerA.visible = true;
    markerB.visible = true;
    markerA.position.copy(world(data.start));
    markerB.position.copy(world(data.goal));
    buildGoals(false);
  } else {
    buildGoals(true);
    markerA.visible = false;
    markerB.visible = false;
  }
  buildTiles();
  buildAGVs();
  updatePeople(S.ticks[0] ? S.ticks[0].people : []);
  if (data.mode === 'single') {
    setPath(data.search.path || []);
  } else {
    setPath([]);
  }
  S.phase = data.mode === 'multi' ? 'exec' : (S.searchEvents.length ? 'search' : 'exec');
  S.playing = true;
  if (data.mode === 'multi' && data.multi.stopped && !S.ticks.length) {
    S.phase = 'stopped';
    S.playing = false;
    toast(data.multi.message || '运行已停止', true);
  }
  refreshAgentList();
  updateStatus();
  renderMetrics();
  updateTimeline();
}

function applySearchEvent(event) {
  if (event.kind === 'expand') {
    S.expanded += 1;
    applyExpand(event);
  } else if (event.kind === 'path') {
    S.phase = 'exec';
    S.acc = 0;
    S.playing = true;
    setPath(event.path || []);
  } else if (event.kind === 'nopath') {
    S.phase = 'nopath';
    S.playing = false;
    setPath([]);
    toast(event.reason || '未找到路径', true);
  }
}

function applyTick(tick) {
  S.currentTick = tick.t;
  if (S.mode === 'single') {
    updateAGV(0, tick.position);
    pushTrail(0, tick.position);
    updatePeople(tick.people || []);
    setPath(tick.path || []);
    if (tick.replans !== undefined) S.replans = tick.replans;
    if (S.trace.execution && S.trace.execution.replans) {
      const replan = S.trace.execution.replans.find((item) => item.t === tick.t);
      if (replan) {
        setReplanFlash(replan.old_path, replan.new_path);
        toast(`重规划：${replan.reason}`, false);
      }
    }
    updateTrails();
    if (tick.no_path) {
      S.phase = 'nopath';
      S.playing = false;
      toast('动态障碍暂时封闭通道', true);
    }
    if (tick.position[0] === S.goal[0] && tick.position[1] === S.goal[1]) {
      S.phase = 'done';
      S.playing = false;
    }
  } else {
    for (const [idText, position] of Object.entries(tick.positions || {})) {
      const id = Number(idText);
      updateAGV(id, position);
      pushTrail(id, position);
    }
    updatePeople(tick.people || []);
    S.arrived = tick.arrived;
    S.waits = tick.waits;
    updateTrails();
    const conflicts = (S.trace.multi.conflicts || []).filter((conflict) => conflict.t === tick.t);
    setConflicts(conflicts.flatMap((conflict) => conflict.cells));
    if (conflicts.length) {
      S.phase = 'stopped';
      S.playing = false;
      toast('检测到冲突，已暂停', true);
    }
  }
}

function finishRun() {
  if (S.mode === 'multi') {
    const multi = S.trace.multi;
    if (multi.stopped) {
      S.phase = 'stopped';
      toast(multi.message || '运行已停止', true);
    } else {
      S.phase = 'done';
    }
  } else if (S.phase !== 'nopath') {
    S.phase = 'done';
  }
  S.playing = false;
  updateStatus();
}

function update(dt) {
  if (!S.playing || !S.trace) return;
  if (S.phase === 'search') {
    S.acc += dt * Number($('#search-speed').value);
    let guard = 0;
    while (S.acc >= 1 && S.searchIndex < S.searchEvents.length && guard < 5000) {
      applySearchEvent(S.searchEvents[S.searchIndex]);
      S.searchIndex += 1;
      S.acc -= 1;
      guard += 1;
      if (S.phase !== 'search') break;
    }
    if (S.searchIndex >= S.searchEvents.length && S.phase === 'search') {
      S.phase = 'exec';
      S.acc = 0;
    }
  } else if (S.phase === 'exec') {
    S.acc += dt * Number($('#exec-speed').value);
    let guard = 0;
    while (S.acc >= 1 && S.tickIndex < S.ticks.length && guard < 400) {
      applyTick(S.ticks[S.tickIndex]);
      S.tickIndex += 1;
      S.acc -= 1;
      guard += 1;
      if (S.phase !== 'exec') break;
    }
    if (S.tickIndex >= S.ticks.length && S.phase === 'exec') {
      finishRun();
    }
  }
  updateStatus();
  renderMetrics();
  updateTimeline();
}

function step() {
  if (!S.trace) return;
  S.playing = false;
  if (S.phase === 'search' && S.searchIndex < S.searchEvents.length) {
    applySearchEvent(S.searchEvents[S.searchIndex]);
    S.searchIndex += 1;
  } else if (S.phase === 'exec' && S.tickIndex < S.ticks.length) {
    applyTick(S.ticks[S.tickIndex]);
    S.tickIndex += 1;
    if (S.tickIndex >= S.ticks.length) finishRun();
  }
  updateStatus();
  renderMetrics();
  updateTimeline();
}

function togglePause() {
  if (!S.trace) return;
  if (['done', 'nopath', 'stopped'].includes(S.phase)) return;
  S.playing = !S.playing;
  S.acc = 0;
  updateStatus();
}

function updateStatus() {
  const modeText = S.mode === 'single' ? '单 AGV' : '多 AGV';
  const algorithmText = S.mode === 'multi'
    ? (S.independent ? '独立 A*（对照）' : 'WHCA*')
    : ({ dijkstra: 'Dijkstra', astar: 'A*', dstarlite: 'D* Lite' }[S.algorithm] || 'A*');
  const tickText = S.mode === 'multi' || S.phase === 'exec' ? ` · tick ${S.currentTick}` : '';
  setStatus(`${modeText} · ${algorithmText} · ${PHASE_TEXT[S.phase] || S.phase}${tickText}`);
  $('#phase-label').textContent = PHASE_TEXT[S.phase] || S.phase;
  $('#btn-pause').textContent = S.playing ? '⏸ 暂停' : '▶ 继续';
  const finished = ['done', 'nopath', 'stopped'].includes(S.phase);
  $('#btn-pause').disabled = !S.trace || finished;
  $('#btn-step').disabled = !S.trace || finished;
}

function setStatus(text) {
  $('#status-text').textContent = text;
}

function updateTimeline() {
  const total = S.phase === 'search' ? S.searchEvents.length : S.ticks.length;
  const index = S.phase === 'search' ? S.searchIndex : S.tickIndex;
  const timeline = $('#timeline');
  timeline.max = Math.max(0, total);
  timeline.value = Math.min(index, total);
  timeline.disabled = true;
  $('#time-label').textContent = `${index} / ${total}`;
}

function renderMetrics() {
  const box = $('#metrics');
  if (!S.trace) {
    box.innerHTML = '<p class="muted">点击“运行”后显示指标</p>';
    return;
  }
  if (S.mode === 'single') {
    const search = S.trace.search ? S.trace.search.metrics : {};
    const execution = S.trace.execution ? S.trace.execution.metrics : {};
    box.innerHTML = `
      <div class="metric"><span>路径代价</span><strong>${fmt(search.cost)}</strong></div>
      <div class="metric"><span>扩展节点</span><strong>${fmt(S.expanded || search.expanded)}</strong></div>
      <div class="metric"><span>峰值 open</span><strong>${fmt(search.peak_open)}</strong></div>
      <div class="metric"><span>搜索耗时</span><strong>${fmt(search.runtime_ms)}<small>ms</small></strong></div>
      <div class="metric"><span>转弯</span><strong>${fmt(search.turns)}</strong></div>
      <div class="metric"><span>重规划</span><strong>${fmt(S.replans || execution.replans || 0)}</strong></div>`;
  } else {
    const multi = S.trace.multi ? S.trace.multi.metrics : {};
    box.innerHTML = `
      <div class="metric"><span>已到达</span><strong>${fmt(S.arrived ?? multi.arrived)}/${fmt(multi.total)}</strong></div>
      <div class="metric"><span>工期</span><strong>${fmt(multi.makespan)}</strong></div>
      <div class="metric"><span>SOC</span><strong>${fmt(multi.soc)}</strong></div>
      <div class="metric"><span>等待</span><strong>${fmt(S.waits ?? multi.waits)}</strong></div>
      <div class="metric"><span>冲突化解</span><strong>${fmt(multi.conflicts_resolved)}</strong></div>
      <div class="metric"><span>窗口</span><strong>${fmt(multi.windows)}</strong></div>`;
  }
}

// ---------- 界面 ----------
function updateModeButtons() {
  document.querySelectorAll('[data-mode]').forEach((button) => {
    button.classList.toggle('active', button.dataset.mode === S.mode);
  });
  $('#multi-box').hidden = S.mode !== 'multi';
}

function updateAlgoTabs() {
  document.querySelectorAll('#algo-tabs button').forEach((button) => {
    const algo = button.dataset.algo;
    const isMulti = algo === 'whca';
    button.disabled = S.mode === 'multi' ? !isMulti : isMulti;
    button.classList.toggle('active', algo === S.algorithm);
  });
}

function refreshAgentList() {
  const agents = S.trace && S.trace.mode === 'multi' && S.trace.agents
    ? S.trace.agents
    : S.agents.map((agent, index) => ({ id: index, color: agentColor(index), start: agent.start, goal: agent.goal }));
  $('#agent-list').innerHTML = agents.map((agent) => `
    <li><i class="sw" style="background:${agent.color || agentColor(agent.id)}"></i>
      AGV ${agent.id + 1}：${display(agent.start)} → ${display(agent.goal)}</li>`).join('');
}

function updateInputs() {
  $('#start-input').value = display(S.start);
  $('#goal-input').value = display(S.goal);
  $('#people-enabled').checked = S.people.enabled;
  $('#people-count').value = S.people.count;
  $('#people-label').textContent = String(S.people.count);
  $('#people-period').value = String(S.people.period);
  $('#independent').checked = S.independent;
  $('#subtitle').textContent = `${S.cols} × ${S.rows} 栅格`;
  updateModeButtons();
  updateAlgoTabs();
  refreshAgentList();
}

function setMode(mode) {
  S.mode = mode;
  S.algorithm = mode === 'multi' ? 'whca' : 'astar';
  if (mode === 'multi' && !S.agents.length) {
    S.agents = [{ start: [...S.start], goal: [...S.goal] }];
  }
  updateInputs();
  buildMap();
  resetPlayback();
}

function setAlgorithm(algorithm) {
  if (S.mode === 'multi' && algorithm !== 'whca') return;
  if (S.mode === 'single' && algorithm === 'whca') return;
  S.algorithm = algorithm;
  updateAlgoTabs();
  resetPlayback();
}

function applyEndpoint(which, input) {
  try {
    const cell = parseCoord(input.value);
    if (!free(cell)) throw new Error('起点/终点不能位于障碍物上');
    S[which] = cell;
    input.value = display(cell);
    buildMap();
    resetPlayback();
  } catch (error) {
    input.value = display(S[which]);
    toast(error.message, true);
  }
}

function loadScenario(name) {
  const specs = S.scenarios[name];
  if (!specs) return;
  S.agents = specs.map((agent) => ({ start: [...agent.start], goal: [...agent.goal] }));
  refreshAgentList();
  buildMap();
  resetPlayback();
}

function bindEvents() {
  document.querySelectorAll('#algo-tabs button').forEach((button) => {
    button.addEventListener('click', () => setAlgorithm(button.dataset.algo));
  });
  document.querySelectorAll('[data-mode]').forEach((button) => {
    button.addEventListener('click', () => setMode(button.dataset.mode));
  });
  document.querySelectorAll('[data-scenario]').forEach((button) => {
    button.addEventListener('click', () => loadScenario(button.dataset.scenario));
  });

  $('#btn-run').addEventListener('click', run);
  $('#btn-pause').addEventListener('click', togglePause);
  $('#btn-step').addEventListener('click', step);
  $('#btn-reset').addEventListener('click', resetPlayback);
  $('#btn-camera').addEventListener('click', resetCamera);
  $('#btn-fullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen();
    else document.exitFullscreen();
  });

  $('#start-input').addEventListener('change', (event) => applyEndpoint('start', event.target));
  $('#goal-input').addEventListener('change', (event) => applyEndpoint('goal', event.target));

  $('#people-enabled').addEventListener('change', (event) => {
    S.people.enabled = event.target.checked;
    resetPlayback();
  });
  $('#people-count').addEventListener('input', (event) => {
    S.people.count = Number(event.target.value);
    $('#people-label').textContent = String(S.people.count);
    resetPlayback();
  });
  $('#people-period').addEventListener('change', (event) => {
    S.people.period = Number(event.target.value);
    resetPlayback();
  });
  $('#independent').addEventListener('change', (event) => {
    S.independent = event.target.checked;
    resetPlayback();
  });

  $('#search-speed').addEventListener('input', (event) => {
    $('#search-speed-label').textContent = `${event.target.value} /秒`;
  });
  $('#exec-speed').addEventListener('input', (event) => {
    $('#exec-speed-label').textContent = `${event.target.value} /秒`;
  });

  $('#show-safety').addEventListener('change', (event) => {
    S.showSafety = event.target.checked;
    agvObjects.forEach((group) => {
      if (group.userData.ring) group.userData.ring.visible = S.showSafety;
    });
  });
  $('#show-trail').addEventListener('change', (event) => {
    S.showTrail = event.target.checked;
    trailGroup.visible = S.showTrail;
    updateTrails();
  });
  $('#show-search').addEventListener('change', (event) => {
    S.showSearch = event.target.checked;
    if (tileMesh) tileMesh.visible = S.showSearch;
    if (currentTile) currentTile.visible = S.showSearch;
  });

  document.addEventListener('keydown', (event) => {
    const tag = (event.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea') return;
    if (event.code === 'Space') {
      event.preventDefault();
      togglePause();
    } else if (event.key === 'n' || event.key === 'N' || event.key === 'ArrowRight') {
      event.preventDefault();
      step();
    } else if (event.key === 'r' || event.key === 'R') {
      resetPlayback();
    } else if (['1', '2', '3', '4'].includes(event.key)) {
      setAlgorithm(['dijkstra', 'astar', 'dstarlite', 'whca'][Number(event.key) - 1]);
    }
  });
}

async function bootstrap() {
  const boot = await fetch('/api/bootstrap').then((response) => response.json());
  S.presets = boot.presets;
  S.scenarios = boot.scenarios;
  let payload = null;
  try {
    const raw = localStorage.getItem('agv3d');
    if (raw) payload = JSON.parse(raw);
  } catch (error) {
    console.warn('读取 2D 页面传来的地图失败', error);
  }
  if (payload) {
    S.cols = payload.cols || boot.cols;
    S.rows = payload.rows || boot.rows;
    S.blocked = new Set((payload.blocked || []).map(([x, y]) => keyOf(x, y)));
    S.start = payload.start || boot.start;
    S.goal = payload.goal || boot.goal;
    S.people = { enabled: true, count: 5, period: 2, seed: boot.defaults.seed, ...(payload.people || {}) };
    S.agents = (payload.agents || []).map((agent) => ({ start: [...agent.start], goal: [...agent.goal] }));
    S.mode = payload.mode || 'single';
    S.algorithm = payload.algorithm || 'astar';
    S.independent = Boolean(payload.independent);
  } else {
    S.cols = boot.cols;
    S.rows = boot.rows;
    S.blocked = new Set(boot.blocked.map(([x, y]) => keyOf(x, y)));
    S.start = boot.start;
    S.goal = boot.goal;
    S.people = { enabled: true, count: boot.defaults.people, period: boot.defaults.period, seed: boot.defaults.seed };
    S.agents = (boot.scenarios['同区域分流'] || []).map((agent) => ({ start: [...agent.start], goal: [...agent.goal] }));
  }
  if (!S.agents.length) S.agents = [{ start: [...S.start], goal: [...S.goal] }];
  if (S.mode === 'multi') S.algorithm = 'whca';
  if (S.mode === 'single' && S.algorithm === 'whca') S.algorithm = 'astar';
  updateInputs();
  buildMap();
  resetCamera();
  resetPlayback();
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.1, clock.getDelta());
  update(dt);
  controls.update();
  if (replanUntil && performance.now() > replanUntil) clearReplanFlash();
  renderer.render(scene, camera);
}

async function init() {
  initThree();
  bindEvents();
  try {
    await bootstrap();
  } catch (error) {
    console.error(error);
    toast('无法加载后端数据，请确认服务已启动', true);
  }
  animate();
}

document.addEventListener('DOMContentLoaded', init);
window.__agv3d = { S, resetCamera, run };
