import * as THREE from 'three';
import { makeWorker } from './models.js';

const areas = [
  { id: 'receiving', name: '收货输送线', code: '01', bounds: [4, 4, 24, 14] },
  { id: 'machining', name: '数控加工区', code: '02', bounds: [27, 4, 46, 14] },
  { id: 'assembly', name: '装配工位', code: '03', bounds: [27, 17, 37, 27] },
  { id: 'palletizing', name: '机器人码垛', code: '04', bounds: [4, 17, 24, 27] },
  { id: 'inspection', name: '质检与包装', code: '05', bounds: [52, 30, 61, 41] },
  { id: 'inProcess', name: '在制品缓冲', code: '06', bounds: [39, 17, 49, 27], lanes: 3, filled: [0, 1] },
  { id: 'supplies', name: '工具与辅料', code: '07', bounds: [52, 17, 61, 27] },
  { id: 'dispatch', name: '集货补给区', code: '08', bounds: [0, 30, 24, 44], lanes: 7, filled: [0, 2, 3, 5] },
  { id: 'returnables', name: '空托盘回收', code: '09', bounds: [27, 30, 37, 41], lanes: 3, filled: [1, 2], emptyPallets: true },
  { id: 'maintenance', name: '设备维护带', code: '10', bounds: [0, 44, 61, 48], inspect: false },
];

function metal(color, metalness = 0.2) {
  return new THREE.MeshStandardMaterial({ color, metalness, roughness: 0.58 });
}

function primitives() {
  const cube = new THREE.BoxGeometry();
  const round = new THREE.CylinderGeometry(0.5, 0.5, 1, 16);

  function solid(parent, geometry, surface, position, scale) {
    const object = new THREE.Mesh(geometry, surface);
    object.position.set(...position);
    object.scale.set(...scale);
    object.castShadow = object.receiveShadow = true;
    parent.add(object);
    return object;
  }

  function batch(root) {
    root.updateWorldMatrix(true, true);
    const inverse = root.matrixWorld.clone().invert();
    const groups = new Map([[cube, new Map()], [round, new Map()]]);
    root.traverse((child) => {
      if (!groups.has(child.geometry)) return;
      const surfaces = groups.get(child.geometry);
      if (!surfaces.has(child.material)) surfaces.set(child.material, []);
      surfaces.get(child.material).push(child);
    });
    const matrix = new THREE.Matrix4();
    for (const [geometry, surfaces] of groups) {
      for (const [surface, objects] of surfaces) {
        const mesh = new THREE.InstancedMesh(geometry, surface, objects.length);
        objects.forEach((object, index) => {
          mesh.setMatrixAt(index, matrix.multiplyMatrices(inverse, object.matrixWorld));
          object.removeFromParent();
        });
        mesh.instanceMatrix.needsUpdate = true;
        mesh.castShadow = mesh.receiveShadow = true;
        root.add(mesh);
      }
    }
  }

  return {
    batch,
    box: (parent, surface, x, y, z, width, height, depth) =>
      solid(parent, cube, surface, [x, y, z], [width, height, depth]),
    cylinder: (parent, surface, x, y, z, diameter, height) =>
      solid(parent, round, surface, [x, y, z], [diameter, height, diameter]),
  };
}

function groupAt(parent, x, z, rotation = 0) {
  const group = new THREE.Group();
  group.position.set(x, 0, z);
  group.rotation.y = rotation;
  parent.add(group);
  return group;
}

function crate(primitives, parts, parent, x, base, z, width = 0.9, depth = 0.85, height = 0.55) {
  const { box } = primitives;
  box(parent, parts.carton, x, base + height / 2, z, width, height, depth);
  box(parent, parts.tape, x, base + height + 0.007, z, 0.08, 0.015, depth);
  box(parent, parts.white, x + width * 0.23, base + height * 0.68, z + depth / 2, 0.18, 0.10, 0.015);
}

function pallet(primitives, parts, parent, x, z, full) {
  const { box } = primitives;
  for (const depth of [-0.38, 0, 0.38]) {
    box(parent, parts.wood, x, 0.045, z + depth, 1.52, 0.09, 0.135);
  }
  for (let offset = -0.63; offset <= 0.64; offset += 0.252) {
    box(parent, parts.wood, x + offset, 0.13, z, 0.19, 0.08, 1.04);
  }
  if (full) {
    for (const offset of [-0.36, 0.36]) crate(primitives, parts, parent, x + offset, 0.17, z, 0.66, 0.85, 0.52);
  }
}

function conveyor(primitives, parts, parent, length, x, z, rotation = 0) {
  const { box, cylinder } = primitives;
  const line = groupAt(parent, x, z, rotation);
  box(line, parts.navy, 0, 1.02, 0, length, 0.17, 1.14);
  for (const side of [-0.64, 0.64]) {
    box(line, parts.teal, 0, 1.13, side, length, 0.19, 0.12);
    box(line, parts.silver, 0, 1.24, side, length, 0.035, 0.09);
    for (let along = -length / 2 + 0.35; along < length / 2; along += 2.25) {
      box(line, parts.navy, along, 0.52, side * 0.86, 0.115, 0.98, 0.115);
      box(line, parts.silver, along, 0.06, side * 0.86, 0.25, 0.075, 0.24);
    }
  }
  for (let along = -length / 2 + 0.11; along < length / 2; along += 0.23) {
    cylinder(line, parts.silver, along, 1.17, 0, 0.145, 1.13).rotation.x = Math.PI / 2;
  }
  box(line, parts.navy, length / 2 - 0.43, 0.83, 0.73, 0.45, 0.36, 0.29);
  cylinder(line, parts.amber, length / 2 - 0.43, 1.032, 0.77, 0.16, 0.036);
  cylinder(line, parts.emergency, length / 2 - 0.43, 1.07, 0.77, 0.13, 0.06);
  return line;
}

function terminal(primitives, parts, group, x, z, height) {
  const { box } = primitives;
  box(group, parts.navy, x, height - 0.31, z, 0.12, 0.66, 0.17);
  box(group, parts.navy, x, height, z, 0.47, 0.36, 0.13);
  box(group, parts.screen, x, height + 0.027, z + 0.073, 0.36, 0.22, 0.014);
  for (const offset of [-0.12, 0, 0.12]) box(group, parts.silver, x + offset, height - 0.121, z + 0.072, 0.055, 0.043, 0.016);
}

function cart(primitives, parts, parent, x, z, rotation) {
  const { box, cylinder } = primitives;
  const trolley = groupAt(parent, x, z, rotation);
  for (const y of [0.27, 0.83]) box(trolley, parts.silver, 0, y, 0, 1.26, 0.07, 0.76);
  for (const x of [-0.54, 0.54]) {
    for (const z of [-0.32, 0.32]) {
      box(trolley, parts.navy, x, 0.52, z, 0.075, 0.72, 0.07);
      cylinder(trolley, parts.navy, x, 0.11, z, 0.2, 0.065).rotation.z = Math.PI / 2;
    }
  }
  box(trolley, parts.teal, 0.05, 0.98, 0, 0.54, 0.23, 0.51);
  box(trolley, parts.silver, 0.05, 1.1, 0, 0.58, 0.035, 0.53);
}

function operator(group, x, z, index, rotation) {
  const mount = groupAt(group, x, z, rotation);
  const worker = makeWorker(index, 0x627e89, 0xefeee5);
  worker.userData.standAtBench();
  mount.add(worker);
}

function receiving(primitives, parts, group) {
  const { box, cylinder } = primitives;
  const infeed = conveyor(primitives, parts, group, 14.6, -0.9, 1.45);
  const returnLine = conveyor(primitives, parts, group, 12.25, -0.15, -1.54);
  conveyor(primitives, parts, group, 2.9, 6.6, -0.04, -Math.PI / 2);
  for (const x of [-5.8, -2.8, 2.0, 5.7]) crate(primitives, parts, infeed, x, 1.25, 0);
  for (const x of [-3.8, 1.1, 3.65]) crate(primitives, parts, returnLine, x, 1.25, 0, 0.72, 0.69, 0.43);
  for (const side of [-0.83, 0.83]) box(infeed, parts.navy, -1.1, 1.68, side, 0.15, 1.12, 0.14);
  box(infeed, parts.navy, -1.1, 2.2, 0, 0.22, 0.19, 1.8);
  box(infeed, parts.screen, -1.1, 2.07, 0, 0.15, 0.10, 0.72);
  cylinder(infeed, parts.amber, -1.1, 2.37, 0.74, 0.11, 0.14);
  terminal(primitives, parts, group, -6.25, 2.91, 1.44);
  pallet(primitives, parts, group, -7.86, -2.98, true);
  pallet(primitives, parts, group, 6.6, 3.3, false);
  pallet(primitives, parts, group, -5.95, -3.2, true);
  cart(primitives, parts, group, 3.0, 2.94, 0.2);
}

function machining(primitives, parts, group) {
  const { box, cylinder } = primitives;
  for (const [index, x] of [-5.7, -0.18].entries()) {
    const open = index === 1;
    const machine = groupAt(group, x, open ? -0.46 : -1);
    if (open) machine.scale.set(1.08, 1, 1.05);
    box(machine, parts.navy, 0, 0.21, 0, 4.62, 0.38, 2.64);
    box(machine, parts.white, 0, 1.53, 0, 4.43, 2.44, 2.37);
    box(machine, open ? parts.silver : parts.teal, 0, 2.69, 0, 4.47, 0.25, 2.4);
    box(machine, parts.navy, -0.37, 1.54, 1.22, 2.83, 1.64, 0.08);
    for (const shift of open ? [-0.98] : [-1.0, 0.27]) {
      box(machine, parts.silver, shift, 1.53, 1.265, 1.23, 1.51, 0.04);
      box(machine, parts.glass, shift, 1.7, 1.292, 1.04, 0.93, 0.02);
      box(machine, parts.pearl, shift - 0.12, 1.7, 1.308, 0.032, 0.78, 0.01);
    }
    if (open) {
      box(machine, parts.pearl, 0.25, 2.16, 1.3, 1.14, 0.035, 0.07);
      box(machine, parts.silver, 0.29, 1.17, 1.37, 1.05, 0.09, 0.29);
      box(machine, parts.carton, 0.34, 1.28, 1.404, 0.42, 0.15, 0.155);
      cylinder(machine, parts.silver, 0.34, 1.78, 1.4, 0.22, 0.57);
      cylinder(machine, parts.navy, 0.34, 1.43, 1.4, 0.055, 0.17);
    }
    box(machine, parts.navy, -0.47, 1.23, 1.32, 0.047, 0.4, 0.07);
    box(machine, parts.navy, -0.27, 1.23, 1.32, 0.047, 0.4, 0.07);
    terminal(primitives, parts, machine, 1.65, 1.29, 1.68);
    for (let vent = -0.95; vent < 0.94; vent += 0.23) {
      box(machine, parts.navy, 2.223, 2.12, vent, 0.036, 0.085, 0.12);
    }
    cylinder(machine, parts.navy, 1.63, 2.91, -0.79, 0.13, 0.24);
    cylinder(machine, open ? parts.amber : parts.green, 1.63, 3.03, -0.79, 0.13, 0.17);
    box(machine, parts.navy, 0, 0.07, 1.99, 2.65, 0.12, 0.82);
  }
  cabinet(primitives, parts, group, -7.7, 2.94);
  const bench = groupAt(group, 5.45, -0.52);
  box(bench, parts.silver, 0, 0.94, 0, 4.3, 0.12, 1.22);
  box(bench, parts.teal, -1.58, 0.49, 0, 0.83, 0.79, 0.94);
  for (const z of [-0.5, 0.5]) box(bench, parts.navy, 1.83, 0.47, z, 0.12, 0.86, 0.12);
  box(bench, parts.navy, 0, 1.34, -0.52, 4.15, 0.74, 0.095);
  for (const x of [-0.63, -0.02, 0.57, 1.12]) box(bench, parts.silver, x, 1.38, -0.45, 0.055, 0.32, 0.055);
  crate(primitives, parts, bench, 1.51, 1.0, 0.03, 0.62, 0.57, 0.29);
  cart(primitives, parts, group, 2.8, 1.93, -0.2);
  pallet(primitives, parts, group, 6.65, -2.65, true);
  operator(group, 5.52, 0.74, 1, Math.PI);
}

function cabinet(primitives, parts, parent, x, z) {
  const { box } = primitives;
  const cabinet = groupAt(parent, x, z);
  box(cabinet, parts.teal, 0, 0.52, 0, 1.22, 0.96, 0.61);
  box(cabinet, parts.navy, 0, 1.01, 0, 1.32, 0.09, 0.69);
  for (let height = 0.3; height < 0.9; height += 0.21) {
    box(cabinet, parts.navy, 0, height, 0.311, 1.08, 0.027, 0.02);
    box(cabinet, parts.silver, 0, height + 0.06, 0.333, 0.32, 0.038, 0.035);
  }
}

function arm(primitives, parts, parent) {
  const { box, cylinder } = primitives;
  box(parent, parts.navy, 0, 0.12, 0, 1.7, 0.23, 1.62);
  cylinder(parent, parts.navy, 0, 0.35, 0, 1.07, 0.3);
  cylinder(parent, parts.orange, 0, 0.64, 0, 0.92, 0.39);
  const points = [[0, 0.77, 0], [-0.34, 1.96, -0.15], [0.47, 2.67, 0.08], [1.94, 2.26, 0.38], [2.13, 1.58, 0.45]];
  const vectors = points.map((point) => new THREE.Vector3(...point));
  for (let index = 1; index < vectors.length; index += 1) {
    const from = vectors[index - 1], to = vectors[index];
    const mid = from.clone().lerp(to, 0.5);
    const direction = to.clone().sub(from);
    const width = [0.54, 0.43, 0.31, 0.18][index - 1];
    const link = box(parent, parts.orange, mid.x, mid.y, mid.z, width, direction.length(), width * 0.81);
    link.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
    const bearing = cylinder(parent, parts.navy, from.x, from.y, from.z, width * 1.3, width * 0.96);
    bearing.rotation.x = Math.PI / 2;
    cylinder(parent, parts.silver, from.x, from.y, from.z + width * 0.5, width * 0.48, 0.045).rotation.x = Math.PI / 2;
  }
  const cablePath = new THREE.CatmullRomCurve3(vectors.slice(0, 4).map((point) =>
    point.clone().add(new THREE.Vector3(0.08, 0.19, -0.29))));
  parent.add(new THREE.Mesh(new THREE.TubeGeometry(cablePath, 16, 0.042, 6, false), parts.navy));
  box(parent, parts.navy, 2.13, 1.5, 0.45, 0.59, 0.14, 0.4);
  for (const finger of [1.91, 2.35]) {
    box(parent, parts.silver, finger, 1.41, 0.45, 0.065, 0.17, 0.24);
  }
}

function fence(primitives, parts, parent, from, to) {
  const { box } = primitives;
  const direction = new THREE.Vector2(to[0] - from[0], to[1] - from[1]);
  const length = direction.length();
  const panel = groupAt(parent, (from[0] + to[0]) / 2, (from[1] + to[1]) / 2, -Math.atan2(direction.y, direction.x));
  for (const x of [-length / 2, length / 2]) box(panel, parts.amber, x, 0.89, 0, 0.1, 1.75, 0.12);
  for (const y of [0.33, 1.62]) box(panel, parts.amber, 0, y, 0, length, 0.058, 0.055);
  const mesh = [];
  for (let x = -length / 2 + 0.17; x < length / 2; x += 0.19) mesh.push(x, 0.34, 0, x, 1.61, 0);
  for (let y = 0.46; y < 1.62; y += 0.16) mesh.push(-length / 2, y, 0, length / 2, y, 0);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(mesh, 3));
  panel.add(new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: 0x757575, transparent: true, opacity: 0.63 })));
}

function palletizing(primitives, parts, group) {
  for (const x of [-4.55, 4.55]) {
    const cell = groupAt(group, x, -0.5);
    arm(primitives, parts, cell);
    pallet(primitives, parts, cell, 1.95, 0.59, true);
    pallet(primitives, parts, cell, 2.05, -1.56, false);
    const station = conveyor(primitives, parts, cell, 3.9, -1.98, 0.3, -Math.PI / 2);
    crate(primitives, parts, station, -0.82, 1.25, 0, 0.68, 0.66, 0.46);
    fence(primitives, parts, cell, [-3.65, 2.83], [-3.65, -2.9]);
    fence(primitives, parts, cell, [-3.65, -2.9], [3.65, -2.9]);
    fence(primitives, parts, cell, [3.65, -2.9], [3.65, 2.83]);
    fence(primitives, parts, cell, [-0.65, 2.83], [3.65, 2.83]);
    terminal(primitives, parts, cell, 0.28, 3.61, 1.66);
  }
}

function inspection(primitives, parts, group) {
  const { box } = primitives;
  for (const z of [-2.63, 2.04]) {
    const bench = groupAt(group, -0.9, z);
    box(bench, parts.navy, 0, 0.87, 0, 4.13, 0.14, 1.38);
    box(bench, parts.white, 0, 0.99, 0, 4.19, 0.09, 1.45);
    for (const x of [-1.89, 1.89]) {
      for (const depth of [-0.55, 0.55]) box(bench, parts.teal, x, 0.42, depth, 0.13, 0.84, 0.13);
      box(bench, parts.navy, x, 1.43, -0.57, 0.09, 0.92, 0.1);
    }
    box(bench, parts.navy, 0, 1.92, -0.48, 3.93, 0.09, 0.25);
    box(bench, parts.pearl, 0, 1.86, -0.42, 3.55, 0.045, 0.12);
    terminal(primitives, parts, bench, -1.34, -0.34, 1.56);
    box(bench, parts.silver, -0.08, 1.077, 0.06, 0.75, 0.08, 0.55);
    box(bench, parts.navy, -0.08, 1.14, 0.36, 0.37, 0.07, 0.12);
    box(bench, parts.screen, -0.08, 1.18, 0.36, 0.24, 0.01, 0.08);
    crate(primitives, parts, bench, 1.27, 1.04, 0.14, 0.71, 0.62, 0.41);
  }
  const packing = conveyor(primitives, parts, group, 5.6, 2.42, -0.09, -Math.PI / 2);
  for (const x of [-1.78, 1.1]) crate(primitives, parts, packing, x, 1.25, 0, 0.72, 0.67, 0.52);
  for (const z of [-0.62, 0.62]) box(packing, parts.teal, 0, 1.66, z, 0.38, 0.98, 0.13);
  box(packing, parts.teal, 0, 2.18, 0, 0.41, 0.22, 1.42);
  box(packing, parts.orange, 0, 1.97, 0, 0.17, 0.21, 0.27);
  cart(primitives, parts, group, -3.2, 0.7, Math.PI / 2);
  operator(group, -1.2, -1.5, 2, Math.PI);
}

function assembly(primitives, parts, group) {
  const { box } = primitives;
  for (const z of [-2.28, 1.47]) {
    const bench = groupAt(group, 0.3, z);
    box(bench, parts.white, 0, 0.96, 0, 4.17, 0.13, 1.45);
    for (const x of [-1.86, 1.86]) {
      for (const side of [-0.55, 0.55]) box(bench, parts.navy, x, 0.46, side, 0.12, 0.88, 0.12);
      box(bench, parts.silver, x, 1.35, -0.61, 0.1, 0.8, 0.1);
    }
    box(bench, parts.navy, 0, 1.48, -0.6, 3.65, 0.5, 0.065);
    for (const x of [-0.46, 0.03, 0.5]) box(bench, parts.silver, x, 1.5, -0.55, 0.055, 0.28, 0.055);
    box(bench, parts.teal, -0.65, 1.063, 0.22, 0.92, 0.075, 0.61);
    box(bench, parts.navy, -0.53, 1.222, 0.14, 0.3, 0.28, 0.24);
    crate(primitives, parts, bench, 1.34, 1.028, 0.12, 0.76, 0.59, 0.37);
  }
  operator(group, -0.4, -1.14, 0, Math.PI);
  cart(primitives, parts, group, -3.18, 1.5, 0.1);
}

function staging(primitives, parts, group, area) {
  const { box } = primitives;
  const spacing = area.lanes > 3 ? 3.04 : 2.48;
  const depth = area.lanes > 3 ? 4.6 : 3.55;
  for (let lane = 0; lane < area.lanes; lane += 1) {
    const x = (lane - (area.lanes - 1) / 2) * spacing;
    for (const edge of [-0.92, 0.92]) box(group, parts.stripe, x + edge, 0.016, -0.58, 0.038, 0.012, depth);
    box(group, parts.stripe, x, 0.016, -0.58 - depth / 2, 1.84, 0.012, 0.038);
    if (!area.filled.includes(lane)) continue;
    pallet(primitives, parts, group, x, -1.6, !area.emptyPallets);
    if (lane % 2 === 0 || area.emptyPallets) pallet(primitives, parts, group, x, 0.43, false);
  }
  cart(primitives, parts, group, -spacing, 2.74, Math.PI / 2);
}

function supplies(primitives, parts, group) {
  const { box } = primitives;
  for (const x of [-2.42, -0.3, 1.83]) {
    cabinet(primitives, parts, group, x, -2.4);
    box(group, parts.silver, x, 1.75, -2.4, 1.22, 1.36, 0.61);
    box(group, parts.navy, x, 1.74, -2.084, 0.035, 1.12, 0.032);
  }
  cart(primitives, parts, group, -1.92, 0.83, -0.23);
  pallet(primitives, parts, group, 1.45, 0.74, true);
}

function maintenance(primitives, parts, group) {
  const { box } = primitives;
  for (let x = -28; x <= 28; x += 4) {
    box(group, parts.teal, x, 0.45, 0.8, 0.095, 0.88, 0.095);
  }
  for (const y of [0.28, 0.74]) box(group, parts.teal, 0, y, 0.8, 56, 0.065, 0.09);
  for (const x of [-25, -16, 7.5, 22]) cabinet(primitives, parts, group, x, -0.35);
}

export function areaLabel(group, area, x, z) {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 104;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#424242';
  ctx.fillRect(0, 0, 512, 104);
  ctx.fillStyle = '#d8d8d8';
  ctx.fillRect(0, 0, 93, 104);
  ctx.fillStyle = '#292929';
  ctx.textBaseline = 'middle';
  ctx.font = 'bold 44px sans-serif';
  ctx.fillText(area.code, 18, 55);
  ctx.fillStyle = '#f4f4f4';
  ctx.font = 'bold 46px "Microsoft YaHei", sans-serif';
  ctx.fillText(area.name, 114, 55);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Mesh(new THREE.PlaneGeometry(4.3, 0.87), new THREE.MeshBasicMaterial({ map, toneMapped: false }));
  label.rotation.x = -Math.PI / 2;
  label.position.set(x, 0.069, z);
  group.add(label);
}

export function makeWorkshopEquipment(cols, rows, blocked) {
  const equipment = new THREE.Group();
  const pads = new THREE.Group();
  const excluded = new Set();
  const stations = new Map();
  if (cols !== 64 || rows !== 48) return { equipment, pads, excluded, stations };

  const shapes = primitives();
  const parts = {
    white: metal(0xe0e2dd), navy: metal(0x29333a), silver: metal(0xaab3b9, 0.48),
    teal: metal(0x35687b), glass: metal(0x31444a, 0.42), orange: metal(0xd77a2e),
    amber: metal(0xd4a638), emergency: metal(0xb93431, 0.08), wood: metal(0x916740, 0),
    carton: metal(0xb8905e, 0), tape: metal(0xdfc69c, 0), screen: new THREE.MeshBasicMaterial({ color: 0x8fcbca }),
    pearl: new THREE.MeshBasicMaterial({ color: 0xf1f1ed }), green: new THREE.MeshBasicMaterial({ color: 0x79c78c }),
    stripe: metal(0x9ba897, 0.04),
  };
  const builders = { receiving, machining, palletizing, inspection, assembly, supplies, maintenance,
    inProcess: staging, dispatch: staging, returnables: staging };
  const padShapes = primitives();
  const pad = metal(0x6a6a6a, 0.04);
  const stripe = metal(0x868686);
  for (const area of areas) {
    const [left, top, right, bottom] = area.bounds;
    const cells = [];
    for (let row = top; row < bottom; row += 1) {
      for (let col = left; col < right; col += 1) cells.push(col + ',' + row);
    }
    if (!cells.every((cell) => blocked.has(cell))) continue;
    cells.forEach((cell) => excluded.add(cell));
    const x = (left + right - cols) / 2;
    const z = (top + bottom - rows) / 2;
    const station = groupAt(equipment, x, z);
    station.name = area.name;
    const width = right - left;
    const depth = bottom - top;
    padShapes.box(pads, pad, x, 0.02, z, width, 0.04, depth);
    for (const edge of [-1, 1]) {
      for (const offset of [-1, 1]) {
        shapes.box(station, stripe, offset * (width / 2 - 0.83), 0.045, edge * (depth / 2 - 0.19), 1.2, 0.008, 0.055);
        shapes.box(station, stripe, offset * (width / 2 - 0.19), 0.045, edge * (depth / 2 - 0.83), 0.055, 0.008, 1.2);
      }
    }
    areaLabel(equipment, area, x, z + depth / 2 - 0.67);
    builders[area.id](shapes, parts, station, area);
    shapes.batch(station);
    if (area.inspect !== false) stations.set(area.id, { name: area.name, x, z, width, depth });
  }
  return { equipment, pads, excluded, stations };
}
