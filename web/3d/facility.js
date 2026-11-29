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
}

function floorTexture(cols, rows, teacher) {
  const canvas = document.createElement('canvas');
  const pixels = Math.min(24, Math.floor(2048 / Math.max(cols, rows)));
  canvas.width = cols * pixels;
  canvas.height = rows * pixels;
  const ctx = canvas.getContext('2d');
  ctx.scale(pixels, pixels);
  ctx.fillStyle = '#626d70';
  ctx.fillRect(0, 0, cols, rows);
  for (let row = 0; row < rows; row += 4) {
    for (let col = 0; col < cols; col += 8) {
      ctx.fillStyle = (Math.floor(col / 8) + Math.floor(row / 4)) % 3 ? '#677174' : '#606c71';
      ctx.fillRect(col + 0.025, row + 0.025, 7.95, 3.95);
    }
  }
  if (teacher) paintRoutes(ctx);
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
  line(ctx, [-0.32, 0], [0.32, 0], '#d3e0df', 0.06);
  line(ctx, [0.32, 0], [0.13, -0.15], '#d3e0df', 0.06);
  line(ctx, [0.32, 0], [0.13, 0.15], '#d3e0df', 0.06);
  ctx.restore();
}

function bay(ctx, label, x, y, width, depth) {
  ctx.fillStyle = '#385d62';
  ctx.fillRect(x, y, width, depth);
  ctx.lineWidth = 0.1;
  ctx.strokeStyle = '#e7c77d';
  ctx.strokeRect(x, y, width, depth);
  ctx.fillStyle = '#e1c37c';
  ctx.font = 'bold 0.44px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(label, x + width / 2, y + depth - 0.23);
}

function paintRoutes(ctx) {
  ctx.fillStyle = '#526f79';
  for (const [x, y, width, height] of [[0, 14, 64, 3], [0, 27, 64, 3], [24, 4, 3, 40], [61, 14, 3, 34]]) {
    ctx.fillRect(x, y, width, height);
  }
  const edge = '#b9c9c8';
  for (const y of [14.22, 16.77, 27.22, 29.77]) {
    for (const [from, to] of [[0.5, 23.7], [27.3, 60.7]]) line(ctx, [from, y], [to, y], edge, 0.045);
  }
  for (const [from, to] of [[4.2, 13.8], [17.2, 26.8], [30.2, 42.9]]) {
    line(ctx, [25.5, from], [25.5, to], '#eee0af', 0.057, [0.7, 0.62]);
    arrow(ctx, 26.1, (from + to) / 2, Math.PI / 2);
  }
  for (const y of [15.5, 28.5]) {
    for (const [from, to] of [[1, 22.5], [28.5, 59.5]]) line(ctx, [from, y], [to, y], '#eee0af', 0.06, [0.74, 0.58]);
    for (const x of [8, 18, 34, 47, 57]) {
      arrow(ctx, x, y + 0.65, 0);
      arrow(ctx, x, y - 0.65, Math.PI);
    }
  }
  ctx.fillStyle = '#d7ded5';
  for (const x of [23.5, 27.2]) {
    for (let strip = 0; strip < 6; strip += 1) ctx.fillRect(x, 14.35 + strip * 0.37, 0.4, 0.22);
  }
  bay(ctx, 'DISPATCH A', 0.6, 0.55, 3.55, 2.7);
  bay(ctx, 'B', 61.25, 41.1, 2.48, 2.7);
}

export function makeFacility(cols, rows, teacher) {
  const group = new THREE.Group();
  const slab = material(0x394754);
  const wall = material(0x74838b);
  const post = material(0x354959);
  const trim = material(0xb7843f);
  const halfWidth = cols / 2;
  const halfDepth = rows / 2;
  block(group, slab, cols + 3.2, 0.3, rows + 3.2, 0, -0.19, 0);
  const floor = new THREE.Mesh(
    new THREE.PlaneGeometry(cols, rows),
    new THREE.MeshStandardMaterial({ map: floorTexture(cols, rows, teacher), roughness: 0.94 }),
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
  if (teacher) {
    const door = material(0x6d8392, 0.64);
    const seam = material(0x526979);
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
