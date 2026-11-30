import * as THREE from 'three';

function material(color, roughness = 0.73) {
  return new THREE.MeshStandardMaterial({ color, roughness });
}

function block(group, appearance, width, height, depth, x, y, z) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(width, height, depth), appearance);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  group.add(mesh);
  return mesh;
}

function floorTexture(cols, rows, standard) {
  const canvas = document.createElement('canvas');
  const pixels = Math.min(24, Math.floor(2048 / Math.max(cols, rows)));
  canvas.width = cols * pixels;
  canvas.height = rows * pixels;
  const ctx = canvas.getContext('2d');
  ctx.scale(pixels, pixels);
  ctx.fillStyle = '#224635';
  ctx.fillRect(0, 0, cols, rows);
  for (let row = 0; row < rows; row += 8) {
    for (let col = 0; col < cols; col += 8) {
      ctx.fillStyle = (Math.floor(col / 8) + Math.floor(row / 8)) % 3 ? '#28513e' : '#264c3a';
      ctx.fillRect(col + 0.026, row + 0.026, 7.948, 7.948);
    }
  }
  if (standard) paintRoutes(ctx);
  let seed = 143;
  const sample = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let index = 0; index < cols * rows * 4; index += 1) {
    ctx.fillStyle = index % 3 ? '#132c1f14' : '#d1e6d219';
    ctx.fillRect(sample() * cols, sample() * rows, 0.04 + sample() * 0.16, 0.035);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function line(ctx, from, to, color, width, dash = []) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(...from);
  ctx.lineTo(...to);
  ctx.stroke();
  ctx.setLineDash([]);
}

function arrow(ctx, x, y, rotation) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(rotation);
  line(ctx, [-0.32, 0], [0.32, 0], '#f4f4f4', 0.06);
  line(ctx, [0.32, 0], [0.13, -0.15], '#f4f4f4', 0.06);
  line(ctx, [0.32, 0], [0.13, 0.15], '#f4f4f4', 0.06);
  ctx.restore();
}

function bay(ctx, label, x, y, width, depth) {
  ctx.fillStyle = '#737373';
  ctx.fillRect(x, y, width, depth);
  ctx.lineWidth = 0.1;
  ctx.strokeStyle = '#efefef';
  ctx.strokeRect(x, y, width, depth);
  ctx.fillStyle = '#f5f5f5';
  ctx.font = 'bold 0.44px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, x + width / 2, y + depth - 0.23);
}

function paintRoutes(ctx) {
  ctx.fillStyle = '#696f70';
  for (const [x, y, width, height] of [[0, 14, 64, 3], [0, 27, 64, 3], [24, 4, 3, 40], [61, 14, 3, 34]]) {
    ctx.fillRect(x, y, width, height);
  }
  const edge = '#dedede';
  for (const y of [14.22, 16.77, 27.22, 29.77]) {
    for (const [from, to] of [[0.5, 23.7], [27.3, 60.7]]) line(ctx, [from, y], [to, y], edge, 0.045);
  }
  for (const [from, to] of [[4.2, 13.8], [17.2, 26.8], [30.2, 42.9]]) {
    line(ctx, [25.5, from], [25.5, to], '#f3f3f3', 0.057, [0.7, 0.62]);
    arrow(ctx, 26.1, (from + to) / 2, Math.PI / 2);
  }
  for (const y of [15.5, 28.5]) {
    for (const [from, to] of [[1, 22.5], [28.5, 59.5]]) line(ctx, [from, y], [to, y], '#f3f3f3', 0.06, [0.74, 0.58]);
    for (const x of [8, 18, 34, 47, 57]) {
      arrow(ctx, x, y + 0.65, 0);
      arrow(ctx, x, y - 0.65, Math.PI);
    }
  }
  ctx.fillStyle = '#f2f2f2';
  for (const x of [23.5, 27.2]) {
    for (let strip = 0; strip < 6; strip += 1) ctx.fillRect(x, 14.35 + strip * 0.37, 0.4, 0.22);
  }
  bay(ctx, 'DISPATCH A', 0.6, 0.55, 3.55, 2.7);
  bay(ctx, 'B', 61.25, 41.1, 2.48, 2.7);
}

function workshopShell(cols, rows) {
  const group = new THREE.Group();
  const halfWidth = cols / 2;
  const halfDepth = rows / 2;
  const plaster = material(0xe1e1e1);
  const joint = material(0xbcbcbc);
  const beam = material(0x3d3d3d);
  const panel = material(0x6c6c6c);
  const base = material(0x999999);
  const windowLight = new THREE.MeshStandardMaterial({
    color: 0xececec, emissive: 0xaaaaaa, emissiveIntensity: 0.28, roughness: 0.32,
  });
  const walls = [
    { group: new THREE.Group(), length: cols + 2.46, x: 0, z: -halfDepth - 1.2, rotation: 0 },
    { group: new THREE.Group(), length: cols + 2.46, x: 0, z: halfDepth + 1.2, rotation: Math.PI },
    { group: new THREE.Group(), length: rows + 2.46, x: -halfWidth - 1.2, z: 0, rotation: Math.PI / 2 },
    { group: new THREE.Group(), length: rows + 2.46, x: halfWidth + 1.2, z: 0, rotation: -Math.PI / 2 },
  ];
  for (const { group: section, length, x, z, rotation } of walls) {
    section.position.set(x, 0, z);
    section.rotation.y = rotation;
    block(section, base, length, 0.94, 0.21, 0, 0.47, 0);
    block(section, plaster, length, 3.08, 0.18, 0, 2.48, 0);
    block(section, beam, length, 0.17, 0.24, 0, 4.04, 0.035);
    block(section, joint, length, 0.11, 0.21, 0, 1.52, 0.026);
    for (let bay = -length / 2 + 4; bay < length / 2 - 3.8; bay += 8) {
      block(section, beam, 0.22, 3.12, 0.18, bay - 3.85, 2.51, 0.16);
      block(section, panel, 5.98, 0.72, 0.07, bay, 3.34, 0.119);
      for (const offset of [-2.1, -0.7, 0.7, 2.1]) {
        block(section, windowLight, 1.3, 0.54, 0.025, bay + offset, 3.35, 0.163);
      }
    }
    section.traverse((mesh) => { mesh.castShadow = false; });
    group.add(section);
  }
  return {
    group,
    orient(camera, target) {
      const deltaX = camera.x - target.x;
      const deltaZ = camera.z - target.z;
      const range = Math.hypot(deltaX, camera.y - target.y, deltaZ);
      const threshold = range * 0.17;
      walls[0].group.visible = deltaZ > threshold;
      walls[1].group.visible = deltaZ < -threshold;
      walls[2].group.visible = deltaX > threshold;
      walls[3].group.visible = deltaX < -threshold;
    },
  };
}

export function makeFacility(cols, rows, standard) {
  const group = new THREE.Group();
  const slab = material(0xbcbcbc);
  const wall = material(0xa0a0a0);
  const post = material(0x404040);
  const trim = material(0x707070);
  const halfWidth = cols / 2;
  const halfDepth = rows / 2;
  const surround = new THREE.Mesh(
    new THREE.PlaneGeometry(cols * 8, rows * 8),
    new THREE.MeshStandardMaterial({ color: 0xe4e4e4, roughness: 1 }),
  );
  surround.rotation.x = -Math.PI / 2;
  surround.position.y = -0.35;
  surround.receiveShadow = true;
  group.add(surround);
  block(group, slab, cols + 3.2, 0.3, rows + 3.2, 0, -0.19, 0);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(cols, rows),
    new THREE.MeshStandardMaterial({ map: floorTexture(cols, rows, standard), roughness: 0.94 }),
  );
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);

  const rear = -halfDepth - 1;
  const side = -halfWidth - 1;
  block(group, wall, cols + 1.9, 0.91, 0.19, 0, 0.45, rear);
  block(group, wall, 0.19, 0.91, rows + 1.6, side, 0.45, -0.14);
  block(group, post, cols + 1.9, 0.09, 0.23, 0, 0.93, rear);
  block(group, post, 0.23, 0.09, rows + 1.6, side, 0.93, -0.14);
  for (let x = -halfWidth + 1; x < halfWidth; x += 8) {
    block(group, post, 0.26, 2.65, 0.26, x, 1.3, rear);
    block(group, trim, 0.31, 0.35, 0.31, x, 0.25, rear);
  }
  for (let z = -halfDepth + 5; z < halfDepth; z += 8) {
    block(group, post, 0.26, 2.65, 0.26, side, 1.3, z);
    block(group, trim, 0.31, 0.35, 0.31, side, 0.25, z);
  }
  if (standard) {
    const shell = workshopShell(cols, rows);
    group.add(shell.group);
    group.userData.orientShell = shell.orient;
    const door = material(0x868686, 0.64);
    const seam = material(0x686868);
    for (const x of [-halfWidth + 4.6, -halfWidth + 12.6]) {
      block(group, post, 3.4, 2.75, 0.26, x, 1.375, rear);
      block(group, door, 3.04, 2.45, 0.075, x, 1.225, rear + 0.15);
      for (let y = 0.25; y < 2.45; y += 0.28) {
        block(group, seam, 3.04, 0.024, 0.024, x, y, rear + 0.195);
      }
      for (const guard of [-1, 1]) {
        block(group, trim, 0.13, 0.66, 0.16, x + guard * 1.74, 0.33, rear + 0.4);
      }
    }
  }
  for (const x of [-halfWidth - 0.63, halfWidth + 0.63]) {
    block(group, trim, 0.055, 0.013, rows, x, -0.022, 0);
  }
  block(group, trim, cols, 0.013, 0.055, 0, -0.022, halfDepth + 0.63);
  return group;
}
