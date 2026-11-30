import * as THREE from 'three';
import { OrbitControls } from './vendor/OrbitControls.js';
import { makeVehicle, makeWorker } from './models.js';
import { makeWarehouseRacks } from './racking.js';
import { makeFacility } from './facility.js';
import { makeWorkshopEquipment } from './equipment.js';

const COLORS_AGV = ['#E41A1C', '#377EB8', '#4DAF4A', '#984EA3', '#FF7F00'];
const PHASE_TEXT = {
  idle: '待开始', search: '搜索中', exec: '执行中', done: '已完成', nopath: '无可行路径', stopped: '已停止',
};

const S = {
  cols: 64,
  rows: 48,
  blocked: new Set(),
  start: [1, 1],
  goal: [62, 42],
  mode: 'single',
  algorithm: 'astar',
  people: { enabled: true, count: 5, period: 2, seed: 4 },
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
let facility;
let obstacleModels, obstacleFootprints, sun;
let equipmentCells = new Set();
let facilityStations = new Map();
let inspectedStation = '';
let cameraMode = 'overview';
let mapViewAdjusted = false;
let followedActor = '';
const followPosition = new THREE.Vector3();
const cameraOffset = new THREE.Vector3();
let markerA = null;
let markerB = null;
let tileMesh = null;
let frontierMesh = null;
const frontier = new Map();
let frontierDirty = false;
let tileCount = 0;
let currentTile = null;
let agvGroup, peopleGroup, pathGroup, trailGroup, conflictGroup;
let agvObjects = new Map();
let peopleMeshes = [];
let pathMesh = null;
let replanMeshes = [];
let replanUntil = 0;
let runRequest = null;
let picking = null;
let endpointAgent = 0;
let demoHighlight = null;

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
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.065;
  sceneHost.appendChild(renderer.domElement);

  scene = new THREE.Scene();
  scene.background = new THREE.Color(0xececec);
  scene.fog = new THREE.Fog(0xececec, 110, 215);

  camera = new THREE.PerspectiveCamera(45, sceneHost.clientWidth / sceneHost.clientHeight, 0.1, 1300);

  controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  controls.dampingFactor = 0.08;
  controls.minDistance = 2.1;
  controls.maxPolarAngle = Math.PI * 0.49;
  controls.target.set(0, 0, 0);
  controls.addEventListener('start', () => { mapViewAdjusted = cameraMode !== 'follow'; });
  controls.addEventListener('change', updateZoomButtons);
  renderer.domElement.addEventListener('wheel', (event) => {
    if (!(event.ctrlKey || event.metaKey)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    const delta = THREE.MathUtils.clamp(event.deltaY, -160, 160);
    if (delta) zoomScene(Math.exp(delta * 0.002));
  }, { capture: true, passive: false });

  scene.add(new THREE.HemisphereLight(0xffffff, 0x7c7c7c, 1.28));
  sun = new THREE.DirectionalLight(0xffffff, 1.45);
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
  const fill = new THREE.DirectionalLight(0xf5f5f5, 0.35);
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
  new ResizeObserver(resize).observe(sceneHost);
  window.addEventListener('resize', resize);
  resize();
}

function setMapView(mode = 'overview') {
  cameraMode = mode;
  mapViewAdjusted = false;
  followedActor = '';
  inspectedStation = '';
  controls.enablePan = true;
  const damping = controls.enableDamping;
  controls.enableDamping = false;
  controls.update();
  controls.target.set(0, 0, 0);
  const direction = (mode === 'top' ? new THREE.Vector3(0, 1, 0.001) : new THREE.Vector3(0.38, 0.65, 0.66)).normalize();
  const right = new THREE.Vector3(0, 1, 0).cross(direction).normalize();
  const up = direction.clone().cross(right);
  const vertical = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 0.85;
  const horizontal = vertical * camera.aspect;
  let distance = 10;
  for (const x of [-S.cols / 2 - 1.6, S.cols / 2 + 1.6]) {
    for (const z of [-S.rows / 2 - 1.6, S.rows / 2 + 1.6]) {
      const corner = new THREE.Vector3(x, 0, z);
      distance = Math.max(distance, direction.dot(corner) + Math.max(
        Math.abs(right.dot(corner)) / horizontal,
        Math.abs(up.dot(corner)) / vertical,
      ));
    }
  }
  if (mode === 'overview') controls.target.copy(up).multiplyScalar(-distance * 0.045);
  camera.position.copy(direction).multiplyScalar(distance).add(controls.target);
  const span = Math.max(S.cols, S.rows, 20);
  controls.maxDistance = Math.max(span * 5, distance * 1.5);
  camera.far = controls.maxDistance + span * 2;
  camera.updateProjectionMatrix();
  scene.fog.near = Math.max(110, distance + span * 0.8);
  scene.fog.far = Math.max(215, scene.fog.near + span * 1.6);
  controls.update();
  camera.updateMatrixWorld();
  controls.enableDamping = damping;
  syncCameraControls();
}

function resetCamera() {
  setMapView();
}

function zoomScene(factor) {
  const offset = camera.position.clone().sub(controls.target);
  const distance = THREE.MathUtils.clamp(offset.length() * factor, controls.minDistance, controls.maxDistance);
  camera.position.copy(controls.target).add(offset.setLength(distance));
  if (cameraMode !== 'follow') mapViewAdjusted = true;
  controls.update();
  keepActorInView();
  camera.updateMatrixWorld();
  updateZoomButtons();
}

function updateZoomButtons() {
  const distance = camera.position.distanceTo(controls.target);
  $('#btn-map-zoom-in').disabled = distance <= controls.minDistance + 0.001;
  $('#btn-map-zoom-out').disabled = distance >= controls.maxDistance - 0.001;
}

function setDetailView(target, offset, stationId = '') {
  cameraMode = 'detail';
  mapViewAdjusted = true;
  followedActor = '';
  inspectedStation = stationId;
  controls.enablePan = true;
  const damping = controls.enableDamping;
  controls.enableDamping = false;
  controls.update();
  controls.target.copy(target);
  camera.position.copy(target).add(offset);
  controls.update();
  camera.updateMatrixWorld();
  controls.enableDamping = damping;
  syncCameraControls();
}

function inspectStation(id) {
  const station = facilityStations.get(id);
  if (!station) return resetCamera();
  if (!obstacleModels.visible) {
    $('#show-racks').checked = true;
    obstacleModels.visible = true;
    obstacleFootprints.visible = false;
  }
  const scale = Math.max(station.width, station.depth, 13) / 20 * Math.max(1, 1 / camera.aspect);
  const target = new THREE.Vector3(station.x, 0.7, station.z);
  setDetailView(target, new THREE.Vector3(5.8, 14.8, 14).multiplyScalar(scale), id);
}

function focusDemoCell(cell) {
  setDetailView(world(cell, 0.35), new THREE.Vector3(3.3, 9.8, 4.8));
  markDemoCell(cell);
}

function markDemoCell(cell) {
  if (demoHighlight) return;
  demoHighlight = new THREE.Mesh(
    new THREE.RingGeometry(0.54, 0.64, 32),
    new THREE.MeshBasicMaterial({ color: 0xffec9c, side: THREE.DoubleSide, toneMapped: false }),
  );
  demoHighlight.rotation.x = -Math.PI / 2;
  demoHighlight.position.copy(world(cell, 0.18));
  scene.add(demoHighlight);
}

function actorForFocus(value) {
  const [type, id] = value.split(':');
  return type === 'agv' ? agvObjects.get(Number(id)) : peopleMeshes[Number(id)];
}

function obstaclesBlockView(offset) {
  if (!obstacleModels?.visible) return false;
  const distance = Math.hypot(offset.x, offset.z);
  for (let sample = 0.18; sample < distance; sample += 0.16) {
    const ratio = sample / distance;
    const height = controls.target.y + offset.y * ratio;
    if (height >= 3.17) break;
    const col = Math.floor(controls.target.x + offset.x * ratio + S.cols / 2);
    const row = Math.floor(controls.target.z + offset.z * ratio + S.rows / 2);
    const key = keyOf(col, row);
    if (S.blocked.has(key) && height < (equipmentCells.has(key) ? 3.17 : 2.76)) return true;
  }
  return false;
}

function focusActor(value) {
  const actor = actorForFocus(value);
  if (!actor) return resetCamera();
  followedActor = value;
  inspectedStation = '';
  cameraMode = 'follow';
  controls.enablePan = false;
  followPosition.copy(actor.position);
  controls.target.copy(followPosition).y += 0.52;
  const offset = new THREE.Vector3();
  const preferredAngle = Math.PI / 5;
  for (const turn of [0, 1, -1, 2, -2, 3, -3, 4]) {
    const angle = preferredAngle + turn * Math.PI / 4;
    offset.set(3.7 * Math.sin(angle), 2.45, 3.7 * Math.cos(angle));
    if (!obstaclesBlockView(offset)) break;
  }
  camera.position.copy(controls.target).add(offset);
  keepActorInView();
  controls.update();
  syncCameraControls();
}

function followActor() {
  if (!followedActor) return;
  const actor = actorForFocus(followedActor);
  if (!actor) return;
  camera.position.sub(followPosition).add(actor.position);
  controls.target.sub(followPosition).add(actor.position);
  followPosition.copy(actor.position);
}

function keepActorInView() {
  if (!followedActor) return;
  const offset = cameraOffset.copy(camera.position).sub(controls.target);
  if (!obstaclesBlockView(offset)) return;
  const distance = offset.length();
  const yaw = Math.atan2(offset.x, offset.z);
  const pitch = Math.atan2(offset.y, Math.hypot(offset.x, offset.z));
  const limit = Math.PI * 0.496;
  for (let angle = Math.min(pitch + 0.12, limit); ; angle = Math.min(angle + 0.12, limit)) {
    const run = distance * Math.cos(angle);
    offset.set(Math.sin(yaw) * run, distance * Math.sin(angle), Math.cos(yaw) * run);
    if (!obstaclesBlockView(offset) || angle === limit) break;
  }
  camera.position.copy(controls.target).add(offset);
  camera.lookAt(controls.target);
}

function syncCameraControls() {
  $('#btn-camera').setAttribute('aria-pressed', String(cameraMode === 'overview'));
  $('#btn-top').setAttribute('aria-pressed', String(cameraMode === 'top'));
  $('#focus-actor').value = followedActor;
  $('#inspect-station').value = inspectedStation;
  updateZoomButtons();
  markerGroup.visible = goalGroup.visible = cameraMode !== 'follow';
}

function refreshFocusOptions() {
  const picker = $('#focus-actor');
  const options = [new Option('跟拍对象', '')];
  for (const id of agvObjects.keys()) options.push(new Option('AGV ' + (id + 1), 'agv:' + id));
  peopleMeshes.forEach((_, index) => options.push(new Option('行人 ' + (index + 1), 'person:' + index)));
  picker.replaceChildren(...options);
  if (followedActor && !options.some((option) => option.value === followedActor)) resetCamera();
  else syncCameraControls();
}

function resize() {
  if (!renderer || !camera) return;
  const width = sceneHost.clientWidth;
  const height = sceneHost.clientHeight;
  if (!width || !height) return;
  const aspect = width / height;
  const ratio = Math.min(window.devicePixelRatio || 1, 2, 4096 / Math.max(width, height));
  if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
  renderer.setSize(width, height, false);
  if (camera.aspect === aspect && camera.position.lengthSq()) return;
  camera.aspect = aspect;
  if (cameraMode !== 'follow' && !mapViewAdjusted) setMapView(cameraMode);
  else camera.updateProjectionMatrix();
}

function disposeNode(node) {
  if (!node) return;
  const geometries = new Set();
  const materials = new Set();
  node.traverse((child) => {
    if (child.isInstancedMesh) child.dispose();
    if (child.geometry) geometries.add(child.geometry);
    if (child.material) {
      const childMaterials = Array.isArray(child.material) ? child.material : [child.material];
      childMaterials.forEach((material) => materials.add(material));
    }
  });
  geometries.forEach((geometry) => geometry.dispose());
  materials.forEach((material) => {
    if (material.map) material.map.dispose();
    material.dispose();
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
  const span = Math.max(S.cols, S.rows, 20);
  sun.position.set(span * 0.39, span * 1.25, span * 0.35);
  const shadowCamera = sun.shadow.camera;
  shadowCamera.left = shadowCamera.bottom = -span * 0.83;
  shadowCamera.right = shadowCamera.top = span * 0.83;
  shadowCamera.far = span * 3;
  shadowCamera.updateProjectionMatrix();

  const standard = S.presets.standard;
  const isStandard = standard && S.cols === standard.cols && S.rows === standard.rows &&
    S.blocked.size === standard.blocked.length && standard.blocked.every(([x, y]) => S.blocked.has(keyOf(x, y)));
  facility = makeFacility(S.cols, S.rows, isStandard);
  mapGroup.add(facility);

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
    new THREE.LineBasicMaterial({ color: 0xeeeeee, transparent: true, opacity: 0.075 }),
  ));

  const borderPoints = [
    -S.cols / 2, 0.03, -S.rows / 2, S.cols / 2, 0.03, -S.rows / 2,
    S.cols / 2, 0.03, S.rows / 2, -S.cols / 2, 0.03, S.rows / 2, -S.cols / 2, 0.03, -S.rows / 2,
  ];
  const borderGeometry = new THREE.BufferGeometry();
  borderGeometry.setAttribute('position', new THREE.Float32BufferAttribute(borderPoints, 3));
  mapGroup.add(new THREE.Line(
    borderGeometry,
    new THREE.LineBasicMaterial({ color: 0x7a7a7a, transparent: true, opacity: 0.55 }),
  ));

  const { equipment, pads, excluded, stations } = makeWorkshopEquipment(S.cols, S.rows, S.blocked);
  equipmentCells = excluded;
  const rackCells = new Set([...S.blocked].filter((cell) => !equipmentCells.has(cell)));
  const { footprint, racks, storageView, storageStations } = makeWarehouseRacks(S.cols, S.rows, rackCells);
  facilityStations = new Map([...storageStations, ...stations]);
  if (!storageStations.size && storageView) facilityStations.set('storage', storageView);
  obstacleModels = new THREE.Group();
  obstacleModels.add(racks, equipment);
  obstacleModels.visible = $('#show-racks').checked;
  obstacleFootprints = new THREE.Group();
  obstacleFootprints.add(footprint, pads);
  obstacleFootprints.visible = !obstacleModels.visible;
  mapGroup.add(obstacleFootprints, obstacleModels);
  const stationPicker = $('#inspect-station');
  const options = [...facilityStations].map(([id, station]) => new Option(station.name, id));
  stationPicker.replaceChildren(new Option('设备近看', ''), ...options);
  stationPicker.hidden = !options.length;
  stationPicker.value = inspectedStation;
  buildMarkers();
}

function buildMarkers() {
  clearGroup(markerGroup);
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
  const model = makeVehicle(colorObject);
  const ring = new THREE.Mesh(
    new THREE.RingGeometry(0.85, 0.96, 36),
    new THREE.MeshBasicMaterial({ color: colorObject, transparent: true, opacity: 0.32, side: THREE.DoubleSide, depthWrite: false }),
  );
  ring.rotation.x = -Math.PI / 2;
  ring.position.y = 0.025;
  ring.visible = S.showSafety;
  group.userData.ring = ring;
  group.userData.model = model;
  group.add(model, ring);
  return group;
}

function placeActor(actor, cell, duration = 0) {
  settleActor(actor);
  const target = world(cell);
  const dx = target.x - actor.position.x;
  const dz = target.z - actor.position.z;
  const model = actor.userData.model;
  if (!dx && !dz) return;
  const heading = Math.atan2(dx, dz);
  if (!duration) {
    actor.position.copy(target);
    model.rotation.y = heading;
    return;
  }
  const difference = heading - model.rotation.y;
  actor.userData.motion = {
    from: actor.position.clone(), target, duration, elapsed: 0,
    heading: model.rotation.y, turn: Math.atan2(Math.sin(difference), Math.cos(difference)),
  };
}

function settleActor(actor) {
  const motion = actor.userData.motion;
  if (!motion) return;
  const model = actor.userData.model;
  actor.position.copy(motion.target);
  model.rotation.y = motion.heading + motion.turn;
  model.userData.animate(0, false);
  actor.userData.motion = null;
}

function animateActors(dt) {
  for (const actor of [...agvObjects.values(), ...peopleMeshes]) {
    const motion = actor.userData.motion;
    if (!motion) continue;
    motion.elapsed += dt;
    const progress = motion.elapsed / motion.duration;
    if (progress >= 1 || !S.playing) {
      settleActor(actor);
      continue;
    }
    actor.position.lerpVectors(motion.from, motion.target, progress);
    actor.userData.model.rotation.y = motion.heading + motion.turn * Math.min(1, progress * 2.5);
    actor.userData.model.userData.animate(progress, true);
  }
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

function updateAGV(id, cell, duration) {
  const object = agvObjects.get(id);
  if (!object) return;
  placeActor(object, cell, duration);
}

function updatePeople(cells, duration = 0) {
  const list = cells || [];
  if (peopleMeshes.length !== list.length) {
    clearGroup(peopleGroup);
    peopleMeshes = list.map((cell, index) => {
      const actor = new THREE.Group();
      actor.userData.model = makeWorker(index);
      actor.add(actor.userData.model);
      actor.position.copy(world(cell));
      peopleGroup.add(actor);
      return actor;
    });
    refreshFocusOptions();
  }
  list.forEach((cell, index) => {
    placeActor(peopleMeshes[index], cell, duration);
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
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.visible = S.showSearch;
  tileMesh = mesh;
  tileCount = expands.length;
  scene.add(mesh);
  if (S.algorithm !== 'dstarlite') {
    frontierMesh = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.76, 0.025, 0.76),
      new THREE.MeshBasicMaterial({ color: 0x75dfdb, opacity: 0.82, transparent: true, depthWrite: false }),
      S.cols * S.rows,
    );
    frontierMesh.count = 0;
    frontierMesh.frustumCulled = false;
    frontierMesh.visible = S.showSearch;
    scene.add(frontierMesh);
  }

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

function updateFrontier() {
  if (!frontierMesh || !frontierDirty) return;
  let index = 0;
  for (const event of frontier.values()) {
    dummy.position.copy(world([event.x, event.y], 0.035));
    dummy.updateMatrix();
    frontierMesh.setMatrixAt(index++, dummy.matrix);
  }
  frontierMesh.count = index;
  frontierMesh.instanceMatrix.needsUpdate = true;
  frontierDirty = false;
}

function clearDynamic() {
  disposeNode(demoHighlight);
  demoHighlight = null;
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
  disposeNode(frontierMesh);
  frontierMesh = null;
  frontier.clear();
  frontierDirty = false;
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
  runRequest?.abort();
  setPicking(null);
  S.timelineHold = false;
  S.demo = null;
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
  refreshFocusOptions();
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

function playDemo(key) {
  if (!window.algorithmLens.configureDemo(S, key)) return;
  resetPlayback();
  endpointAgent = 0;
  updateInputs();
  buildMap();
  setMapView('top');
  run(key);
}

async function run(demoKey) {
  if (S.mode === 'multi' && S.agents.length === 0) {
    toast('请先在 2D 页添加 AGV，或加载一个预设', true);
    return;
  }
  resetPlayback();
  const request = new AbortController();
  runRequest = request;
  setStatus('计算中…');
  try {
    const response = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(buildRequest()),
      signal: request.signal,
    });
    const data = await response.json();
    if (!data.ok) {
      toast(data.error || '运行失败', true);
      setStatus('待开始');
      return;
    }
    if (request.signal.aborted) return;
    const demo = demoKey ? window.algorithmLens.demoMoment(data, demoKey) : null;
    loadTrace(data, demo);
    if (demoKey && !demo) toast('这个轨迹没有出现可暂停的演示关键帧', true);
  } catch (error) {
    if (request.signal.aborted) return;
    console.error(error);
    toast('无法连接后端，请确认服务已启动', true);
    setStatus('待开始');
  } finally {
    if (runRequest === request) runRequest = null;
  }
}

function loadTrace(data, demo) {
  clearDynamic();
  S.timelineHold = false;
  S.trace = data;
  S.demo = demo;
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
  refreshFocusOptions();
  setPath([]);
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

function applySearchEvent(event, silent = false) {
  if (event.kind === 'expand') {
    S.expanded += 1;
    applyExpand(event);
    frontierDirty = frontier.delete(keyOf(event.x, event.y)) || frontierDirty;
  } else if (event.kind === 'open') {
    frontier.set(keyOf(event.x, event.y), event);
    frontierDirty = true;
  } else if (event.kind === 'path') {
    S.phase = 'exec';
    S.acc = 0;
    if (currentTile) currentTile.visible = false;
    setPath(event.path || []);
  } else if (event.kind === 'nopath') {
    S.phase = 'nopath';
    S.playing = false;
    setPath([]);
    if (!silent) toast(event.reason || '未找到路径', true);
  }
}

function applyTick(tick, duration = 0, seeking = false) {
  if (!seeking && S.timelineHold) {
    S.timelineHold = false;
    clearReplanFlash();
  }
  S.currentTick = tick.t;
  if (S.mode === 'single') {
    updateAGV(0, tick.position, duration);
    pushTrail(0, tick.position);
    updatePeople(tick.people || [], duration);
    setPath(tick.path || []);
    if (tick.replans !== undefined) S.replans = tick.replans;
    if (S.trace.execution && S.trace.execution.replans) {
      const replan = S.trace.execution.replans.find((item) => item.t === tick.t);
      if (replan) {
        setReplanFlash(replan.old_path, replan.new_path);
        if (!seeking) toast(`重规划：${replan.reason}`, false);
      }
    }
    updateTrails();
    if (tick.no_path) {
      S.phase = 'nopath';
      S.playing = false;
      if (!seeking) toast('动态障碍暂时封闭通道', true);
    }
    if (tick.position[0] === S.goal[0] && tick.position[1] === S.goal[1]) {
      S.phase = 'done';
      S.playing = false;
    }
  } else {
    for (const [idText, position] of Object.entries(tick.positions || {})) {
      const id = Number(idText);
      updateAGV(id, position, duration);
      pushTrail(id, position);
    }
    updatePeople(tick.people || [], duration);
    S.arrived = tick.arrived;
    S.waits = tick.waits;
    updateTrails();
    const conflicts = (S.trace.multi.conflicts || []).filter((conflict) => conflict.t === tick.t);
    setConflicts(conflicts.flatMap((conflict) => conflict.cells));
    if (conflicts.length) {
      S.phase = 'stopped';
      S.playing = false;
      if (!seeking) toast('检测到冲突，已暂停', true);
    }
  }
  if (!seeking && window.algorithmLens.pauseAtDemo(S)) focusDemoCell(S.demo.focus);
}

function finishRun(silent = false) {
  if (S.mode === 'multi') {
    const multi = S.trace.multi;
    if (multi.stopped) {
      S.phase = 'stopped';
      if (!silent) toast(multi.message || '运行已停止', true);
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
      S.acc -= 1;
      applySearchEvent(S.searchEvents[S.searchIndex]);
      S.searchIndex += 1;
      guard += 1;
      if (S.phase !== 'search') break;
    }
    if (S.searchIndex >= S.searchEvents.length && S.phase === 'search') {
      S.phase = 'exec';
      S.acc = 0;
    }
  } else if (S.phase === 'exec') {
    const speed = Number($('#exec-speed').value);
    S.acc += dt * speed;
    let guard = 0;
    while (S.acc >= 1 && S.tickIndex < S.ticks.length && guard < 400) {
      applyTick(S.ticks[S.tickIndex], 0.85 / speed);
      S.tickIndex += 1;
      S.acc -= 1;
      guard += 1;
      if (!S.playing || S.phase !== 'exec') break;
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
  updateTimeline();
}

function updateStatus() {
  const modeText = S.mode === 'single' ? '单 AGV' : '多 AGV';
  const algorithmText = S.mode === 'multi'
    ? (S.independent ? '独立 A*（对照）' : 'WHCA*')
    : ({ dijkstra: 'Dijkstra', astar: 'A*', dstarlite: 'D* Lite' }[S.algorithm] || 'A*');
  const tickText = S.mode === 'multi' || S.phase === 'exec' ? ` · tick ${S.currentTick}` : '';
  setStatus(`${modeText} · ${algorithmText} · ${PHASE_TEXT[S.phase] || S.phase}${tickText}`);
  $('#btn-pause').textContent = S.playing ? '⏸ 暂停' : '▶ 继续';
  const finished = ['done', 'nopath', 'stopped'].includes(S.phase);
  $('#btn-pause').disabled = !S.trace || finished;
  $('#btn-step').disabled = !S.trace || finished;
}

function setStatus(text) {
  $('#status-text').textContent = text;
}

function updateTimeline() {
  window.algorithmLens.update(S);
  window.replayTimeline.render(S);
}

function restoreActor(actor, cell, previous) {
  if (!actor || !cell) return;
  settleActor(actor);
  actor.position.copy(world(cell));
  actor.userData.model.rotation.y = previous
    ? Math.atan2(cell[0] - previous[0], cell[1] - previous[1]) : 0;
}

function seekTimeline({ search, ticks }) {
  S.playing = false;
  S.acc = 0;
  S.timelineHold = true;
  $('#toast').classList.remove('show');
  clearReplanFlash();
  window.algorithmLens.followTimeline();
  if (search !== S.searchIndex) {
    S.expanded = 0;
    if (tileMesh) tileMesh.count = 0;
    if (currentTile) currentTile.visible = false;
    frontier.clear();
    frontierDirty = true;
    for (let index = 0; index < search; index += 1) applySearchEvent(S.searchEvents[index], true);
  }
  S.searchIndex = search;
  S.tickIndex = ticks;
  S.phase = search < S.searchEvents.length ? 'search' : (S.searchEvents.at(-1)?.kind === 'nopath' ? 'nopath' : 'exec');
  if (currentTile && S.phase !== 'search') currentTile.visible = false;
  setPath(S.phase === 'exec' ? S.trace.search?.path : []);
  S.currentTick = S.replans = S.arrived = S.waits = 0;
  S.trailHistory = window.replayTimeline.trails(S.ticks, ticks, 260);
  const selected = S.ticks[Math.max(0, ticks - 1)];
  if (ticks) {
    applyTick(selected, 0, true);
  } else {
    updatePeople(selected?.people || []);
    setConflicts([]);
    updateTrails();
  }
  const positions = S.mode === 'multi' ? selected?.positions : { 0: selected?.position || S.start };
  for (const [id, actor] of agvObjects) restoreActor(actor, positions?.[id], S.trailHistory.get(id)?.at(-2));
  peopleMeshes.forEach((actor, index) => {
    const cell = selected?.people?.[index];
    if (!cell) return;
    let previous = null;
    for (let frame = ticks - 2; frame >= 0; frame -= 1) {
      const candidate = S.ticks[frame].people?.[index];
      if (candidate && (candidate[0] !== cell[0] || candidate[1] !== cell[1])) {
        previous = candidate;
        break;
      }
    }
    restoreActor(actor, cell, previous);
  });
  if (S.demo) {
    S.demo.held = ticks > 0 && S.currentTick >= S.demo.tick;
    if (window.algorithmLens.holdingDemo(S)) markDemoCell(S.demo.focus);
  }
  if (S.phase === 'exec' && ticks >= S.ticks.length) finishRun(true);
  updateStatus();
  renderMetrics();
  updateTimeline();
}

function renderMetrics() {
  const box = $('#metrics');
  if (!S.trace) {
    box.innerHTML = '<p class="muted">点击“运行”后显示指标</p>';
    return;
  }
  if (S.mode === 'single') {
    const search = S.trace.search ? S.trace.search.metrics : {};
    box.innerHTML = `
      <div class="metric"><span>路径代价</span><strong>${fmt(search.cost)}</strong></div>
      <div class="metric"><span>扩展节点</span><strong>${fmt(S.expanded)}</strong></div>
      <div class="metric"><span>峰值 open</span><strong>${fmt(search.peak_open)}</strong></div>
      <div class="metric"><span>搜索耗时</span><strong>${fmt(search.runtime_ms)}<small>ms</small></strong></div>
      <div class="metric"><span>转弯</span><strong>${fmt(search.turns)}</strong></div>
      <div class="metric"><span>重规划</span><strong>${fmt(S.replans)}</strong></div>`;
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
  refreshEndpointAgents();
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
  buildMarkers();
  resetPlayback();
  refreshAgentList();
}

function setAlgorithm(algorithm) {
  if (S.mode === 'multi' && algorithm !== 'whca') return;
  if (S.mode === 'single' && algorithm === 'whca') return;
  S.algorithm = algorithm;
  updateAlgoTabs();
  resetPlayback();
}

function endpointSpec() {
  return S.mode === 'multi' ? S.agents[endpointAgent] : S;
}

function refreshEndpointInputs() {
  const spec = endpointSpec();
  $('#start-input').value = display(spec.start);
  $('#goal-input').value = display(spec.goal);
}

function refreshEndpointAgents() {
  const picker = $('#endpoint-agent');
  $('#endpoint-agent-row').hidden = S.mode !== 'multi';
  if (endpointAgent >= S.agents.length) endpointAgent = 0;
  picker.replaceChildren(...S.agents.map((_, index) => new Option('AGV ' + (index + 1), index)));
  picker.value = endpointAgent;
  refreshEndpointInputs();
}

function setEndpoint(which, cell) {
  if (!free(cell)) throw new Error('请选择地图内的可通行道路格');
  if (S.mode === 'multi' && S.agents.some((agent, index) => index !== endpointAgent && keyOf(...agent[which]) === keyOf(...cell))) {
    throw new Error(which === 'start' ? '多台 AGV 的起点不能重复' : '多台 AGV 的终点不能重复');
  }
  endpointSpec()[which] = cell;
  refreshEndpointInputs();
  buildMarkers();
  resetPlayback();
  refreshAgentList();
}

function applyEndpoint(which, input) {
  try {
    setEndpoint(which, parseCoord(input.value));
  } catch (error) {
    refreshEndpointInputs();
    toast(error.message, true);
  }
}

function setPicking(which) {
  picking = which;
  sceneHost.classList.toggle('picking', Boolean(which));
  const hint = $('#pick-hint');
  hint.hidden = !which;
  hint.textContent = which ? '点击道路格设为' + (which === 'start' ? '起点' : '终点') + ' · Esc 取消' : '';
  document.querySelectorAll('[data-pick]').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.pick === which));
  });
}

function bindMapPicking() {
  const canvas = renderer.domElement;
  const raycaster = new THREE.Raycaster();
  const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const mouse = new THREE.Vector2();
  const point = new THREE.Vector3();
  let press = null;
  canvas.addEventListener('pointerdown', (event) => {
    if (!picking) return;
    press = event.isPrimary && event.button === 0 ? { id: event.pointerId, x: event.clientX, y: event.clientY } : null;
  });
  const moved = (event) => Math.hypot(event.clientX - press.x, event.clientY - press.y) > 6;
  canvas.addEventListener('pointermove', (event) => {
    if (press?.id === event.pointerId && moved(event)) press = null;
  });
  canvas.addEventListener('pointercancel', () => { press = null; });
  canvas.addEventListener('pointerup', (event) => {
    const click = press?.id === event.pointerId && !moved(event);
    press = null;
    if (!picking || !click) return;
    const rect = canvas.getBoundingClientRect();
    mouse.set(2 * (event.clientX - rect.left) / rect.width - 1, 1 - 2 * (event.clientY - rect.top) / rect.height);
    camera.updateMatrixWorld();
    raycaster.setFromCamera(mouse, camera);
    const hit = raycaster.ray.intersectPlane(floor, point);
    if (!hit) return toast('请选择地图内的道路格', true);
    const cell = [Math.floor(hit.x + S.cols / 2), Math.floor(hit.z + S.rows / 2)];
    if (!free(cell)) return toast('请选择地图内的可通行道路格', true);
    raycaster.far = raycaster.ray.origin.distanceTo(hit);
    if (obstacleModels?.visible && raycaster.intersectObject(obstacleModels, true).length) {
      return toast('设备或货架挡住了这个位置，可切换俯视后点选', true);
    }
    try {
      setEndpoint(picking, cell);
    } catch (error) {
      toast(error.message, true);
    }
  });
}

function loadScenario(name) {
  const specs = S.scenarios[name];
  if (!specs) return;
  S.agents = specs.map((agent) => ({ start: [...agent.start], goal: [...agent.goal] }));
  endpointAgent = 0;
  refreshEndpointAgents();
  buildMarkers();
  resetPlayback();
  refreshAgentList();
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

  $('#btn-run').addEventListener('click', () => run());
  document.querySelectorAll('[data-demo]').forEach((button) => {
    button.addEventListener('click', () => playDemo(button.dataset.demo));
  });
  $('#btn-pause').addEventListener('click', togglePause);
  $('#btn-step').addEventListener('click', step);
  $('#btn-reset').addEventListener('click', resetPlayback);
  $('#btn-camera').addEventListener('click', resetCamera);
  $('#btn-top').addEventListener('click', () => setMapView('top'));
  $('#btn-map-zoom-out').addEventListener('click', () => zoomScene(1.23));
  $('#btn-map-zoom-in').addEventListener('click', () => zoomScene(1 / 1.23));
  $('#focus-actor').addEventListener('change', (event) => focusActor(event.target.value));
  $('#inspect-station').addEventListener('change', (event) => inspectStation(event.target.value));
  $('#btn-fullscreen').addEventListener('click', () => {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen();
    else document.exitFullscreen();
  });

  $('#start-input').addEventListener('change', (event) => applyEndpoint('start', event.target));
  $('#goal-input').addEventListener('change', (event) => applyEndpoint('goal', event.target));
  $('#endpoint-agent').addEventListener('change', (event) => {
    endpointAgent = Number(event.target.value);
    setPicking(null);
    refreshEndpointInputs();
  });
  document.querySelectorAll('[data-pick]').forEach((button) => {
    button.addEventListener('click', () => {
      const which = picking === button.dataset.pick ? null : button.dataset.pick;
      if (which && cameraMode === 'follow') setMapView('top');
      setPicking(which);
    });
  });
  bindMapPicking();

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
    if (frontierMesh) frontierMesh.visible = S.showSearch;
    if (currentTile) currentTile.visible = S.showSearch && S.phase === 'search' && S.expanded > 0;
  });
  $('#show-racks').addEventListener('change', (event) => {
    if (!obstacleModels) return;
    obstacleModels.visible = event.target.checked;
    obstacleFootprints.visible = !obstacleModels.visible;
    if (!event.target.checked && inspectedStation) resetCamera();
  });
  window.replayTimeline.bind(S, seekTimeline);

  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && picking) return setPicking(null);
    const tag = (event.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'select' || tag === 'textarea' || event.target.closest('.algorithm-lens') ||
        (event.code === 'Space' && event.target.closest('button, a, summary'))) return;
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
  const response = await fetch('/api/bootstrap', { cache: 'no-store', signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error('地图接口返回 HTTP ' + response.status);
  const boot = await response.json();
  S.presets = boot.presets;
  S.scenarios = boot.scenarios;
  S.defaultEndpoints = { start: boot.start, goal: boot.goal };
  S.demoPeople = { enabled: true, count: boot.defaults.people, period: boot.defaults.period, seed: boot.defaults.seed };
  let payload = null;
  try {
    const fromEditor = new URLSearchParams(window.location.search).get('from') === '2d';
    const raw = fromEditor ? sessionStorage.getItem('agv3d') : null;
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
  $('#map-source').textContent = (payload ? '2D 页面地图' : '参考示意图')
    + ' · ' + S.blocked.size + ' 个障碍格 · ' + (S.cols * S.rows - S.blocked.size) + ' 个可通行格';
  buildMap();
  resetCamera();
  resetPlayback();
}

function animate() {
  requestAnimationFrame(animate);
  const dt = Math.min(0.1, clock.getDelta());
  animateActors(dt);
  update(dt);
  updateFrontier();
  followActor();
  controls.update();
  keepActorInView();
  facility?.userData.orientShell?.(camera.position, controls.target);
  const holding = window.algorithmLens.holdingDemo(S);
  if (replanUntil && performance.now() > replanUntil && !holding && !S.timelineHold) clearReplanFlash();
  if (demoHighlight) demoHighlight.visible = holding;
  if (tileMesh) tileMesh.visible = S.showSearch && !holding;
  renderer.render(scene, camera);
}

export async function init() {
  initThree();
  await bootstrap();
  bindEvents();
  animate();
}

window.__agv3d = { S, resetCamera, run };
