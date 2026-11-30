import * as THREE from 'three';
import { areaLabel } from './equipment.js';

const upright = 0x435665;
const beam = 0xb66c38;
const steel = 0x7c858a;
const guard = 0xc2993f;
const wood = 0x916c4a;
const tape = 0xe5cca0;
const boxes = [0xc39564, 0xcfaa78, 0xa8835c];
const reservedColor = 0x828282;
const plannedStores = [
  { id: 'raw-stock', name: '原料库', code: 'R', col: 49, row: 0, width: 15, depth: 14, rows: 4, bays: 4 },
  { id: 'finished-stock', name: '成品库', code: 'F', col: 40, row: 30, width: 9, depth: 11, rows: 2, bays: 3 },
];

function storageRectangles(cols, rows, blocked) {
  const rectangles = [];
  let active = new Map();
  for (let row = 0; row <= rows; row += 1) {
    const next = new Map();
    let col = 0;
    while (row < rows && col < cols) {
      if (!blocked.has(col + ',' + row)) {
        col += 1;
        continue;
      }
      const left = col;
      while (col < cols && blocked.has(col + ',' + row)) col += 1;
      const key = left + ':' + col;
      const region = active.get(key) || { col: left, row, width: col - left, depth: 0 };
      region.depth += 1;
      next.set(key, region);
    }
    for (const [key, region] of active) {
      if (!next.has(key)) rectangles.push(region);
    }
    active = next;
  }
  return rectangles;
}

function pallet(part, along, level, across, width, style) {
  const depth = 0.87;
  for (const runner of [-0.29, 0.29]) part(wood, along, level + 0.055, across + runner, width, 0.09, 0.1);
  for (const slat of [-0.31, 0, 0.31]) part(wood, along + width * slat, level + 0.117, across, width * 0.29, 0.038, depth);
  const base = level + 0.136;
  const height = 0.32 + (style % 4) * 0.1;
  if (style % 7 < 2) {
    part(0x556c72, along, base + height / 2, across, width * 0.85, height, 0.72);
    part(0x758891, along, base + height, across, width * 0.9, 0.04, 0.75);
  } else if (style % 7 === 2) {
    part(0xa3aba8, along, base + height / 2, across, width * 0.9, height, 0.71);
    for (const band of [0.34, 0.72]) part(0xccccc3, along, base + height * band, across, width * 0.91, 0.024, 0.72);
  } else {
    const boxWidth = width * 0.42;
    for (const shift of [-1, 1]) {
      const center = along + shift * width * 0.228;
      part(boxes[(style + shift + 1) % boxes.length], center, base + height / 2, across, boxWidth, height, 0.72);
      part(tape, center, base + height + 0.005, across, 0.055, 0.012, 0.72);
    }
  }
}

function rackRun(part, center, across, length, rowSeed, bays = Math.max(1, Math.round(length / 2.45)), stock = '') {
  const span = length / bays;
  const levels = [0.22, 1.08, 1.94];
  const left = center - length / 2;
  const right = center + length / 2;
  for (let support = 0; support <= bays; support += 1) {
    const along = left + support * span;
    for (const side of [-1, 1]) {
      part(upright, along, 1.33, across + side * 0.49, 0.095, 2.6, 0.095);
      part(steel, along, 0.042, across + side * 0.49, 0.17, 0.03, 0.15);
    }
    for (const [index, height] of [0.52, 1.25, 2].entries()) {
      part(upright, along, height, across, 0.045, 0.042, 1.19, (index % 2 ? 1 : -1) * 0.63);
    }
  }
  for (const [tier, height] of levels.entries()) {
    for (const side of [-1, 1]) part(beam, center, height - 0.049, across + side * 0.46, length, 0.105, 0.075);
    for (let bay = 0; bay < bays; bay += 1) {
      const along = left + (bay + 0.5) * span;
      for (const railOffset of [-0.31, 0, 0.31]) {
        part(steel, along + span * railOffset, height - 0.016, across, 0.043, 0.032, 0.94);
      }
      for (const slot of [-1, 1]) {
        const style = (rowSeed * 11 + bay * 19 + tier * 17 + (slot + 1) * 23) % 97;
        if (style % 10 >= 4) {
          let load = style;
          if (stock === 'raw-stock') load = style - style % 7 + style % 3;
          if (stock === 'finished-stock' && style % 7 < 3) load = style + 3;
          pallet(part, along + slot * span * 0.225, height, across, Math.min(1.03, span * 0.42), load);
        }
      }
    }
  }
  for (const along of [left, right]) {
    for (const side of [-1, 1]) part(guard, along, 0.18, across + side * 0.56, 0.18, 0.32, 0.14);
  }
}

function rackArea(part, center, width, depth, seed, plan) {
  const vertical = depth > width;
  const length = vertical ? depth : width;
  const cross = vertical ? width : depth;
  const yaw = vertical ? -Math.PI / 2 : 0;
  const local = (color, along, height, across, sizeX, sizeY, sizeZ, tilt = 0) => {
    const x = center.x + (vertical ? -across : along);
    const z = center.z + (vertical ? along : across);
    part(color, x, height, z, sizeX, sizeY, sizeZ, yaw, tilt);
  };
  if (length < 3.25 || cross < 2.7) {
    const loadWidth = Math.min(1.32, width * 0.68);
    const loadDepth = Math.min(0.97, depth * 0.72);
    part(wood, center.x, 0.078, center.z, loadWidth, 0.12, loadDepth);
    part(boxes[seed % boxes.length], center.x, 0.4, center.z, loadWidth * 0.88, 0.52, loadDepth * 0.9);
    return;
  }
  const pairDepth = 2.25;
  const aisle = 1.8;
  const singleRow = cross < 3.65;
  const pairs = plan ? plan.rows / 2 : (singleRow ? 1 : Math.max(1, Math.floor((cross - 1.2 + aisle) / (pairDepth + aisle))));
  const usable = plan ? plan.bays * 2.4 : length - 1.3;
  const crossAisle = 1.85;
  const runs = plan ? 1 : Math.ceil(usable / 11.3);
  const span = (usable - (runs - 1) * crossAisle) / runs;
  for (let row = 0; row < pairs; row += 1) {
    const middle = (row - (pairs - 1) / 2) * (pairDepth + aisle);
    for (const offset of singleRow ? [0] : [-0.59, 0.59]) {
      for (let run = 0; run < runs; run += 1) {
        const along = (run - (runs - 1) / 2) * (span + crossAisle);
        rackRun(local, along, middle + offset, span, seed + row * 17 + run * 29 + (offset > 0 ? 5 : 0), plan?.bays, plan?.id);
      }
    }
  }
  for (const edge of [-1, 1]) {
    local(guard, 0, 0.016, edge * (cross / 2 - 0.15), usable, 0.009, 0.037);
  }
}

export function makeWarehouseRacks(cols, rows, blocked) {
  const racks = new THREE.Group();
  const footprint = new THREE.Group();
  const batches = new Map();
  const storageStations = new Map();
  let storageView = null;
  function part(color, ...pose) {
    if (!batches.has(color)) batches.set(color, []);
    batches.get(color).push(pose);
  }
  for (const region of storageRectangles(cols, rows, blocked)) {
    const { col, row, width, depth } = region;
    const center = { x: col + width / 2 - cols / 2, z: row + depth / 2 - rows / 2 };
    part(reservedColor, center.x, 0.013, center.z, width, 0.026, depth);
    const plan = cols === 64 && rows === 48 && plannedStores.find((item) =>
      item.col === col && item.row === row && item.width === width && item.depth === depth);
    rackArea(part, center, width, depth, col * 13 + row * 19, plan);
    if (plan) {
      areaLabel(racks, plan, center.x, center.z + depth / 2 - 0.68);
      storageStations.set(plan.id, { ...center, width, depth, name: plan.name + ' · ' + plan.rows + ' 排', rows: plan.rows, bays: plan.bays * plan.rows });
    }
    if (Math.min(width, depth) >= 6 && (!storageView || width * depth > storageView.width * storageView.depth)) {
      storageView = { ...center, width, depth, name: '托盘货架区' };
    }
  }
  const transform = new THREE.Object3D();
  for (const [color, parts] of batches) {
    const material = new THREE.MeshStandardMaterial({ color, roughness: 0.69, metalness: color === upright || color === beam ? 0.28 : 0.08 });
    const mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(), material, parts.length);
    const padding = color === reservedColor;
    parts.forEach(([x, y, z, width, height, depth, yaw = 0, tilt = 0], index) => {
      transform.position.set(x, y, z);
      transform.rotation.set(tilt, yaw, 0, 'YXZ');
      transform.scale.set(width, height, depth);
      transform.updateMatrix();
      mesh.setMatrixAt(index, transform.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = !padding;
    mesh.receiveShadow = true;
    (padding ? footprint : racks).add(mesh);
  }
  return { footprint, racks, storageView, storageStations };
}
