import * as THREE from 'three';

const steel = (color, metalness = 0.24) => new THREE.MeshStandardMaterial({
  color, metalness, roughness: 0.62,
});
const lamp = (color) => new THREE.MeshBasicMaterial({ color, toneMapped: false });

function put(parent, geometry, material, x, y, z) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function box(parent, material, x, y, z, width, height, depth) {
  return put(parent, new THREE.BoxGeometry(width, height, depth), material, x, y, z);
}

function roundedDeck(parent, material, y, width, depth, height, radius) {
  const halfWidth = width / 2;
  const halfDepth = depth / 2;
  const shape = new THREE.Shape();
  shape.moveTo(-halfWidth + radius, -halfDepth);
  shape.lineTo(halfWidth - radius, -halfDepth);
  shape.quadraticCurveTo(halfWidth, -halfDepth, halfWidth, -halfDepth + radius);
  shape.lineTo(halfWidth, halfDepth - radius);
  shape.quadraticCurveTo(halfWidth, halfDepth, halfWidth - radius, halfDepth);
  shape.lineTo(-halfWidth + radius, halfDepth);
  shape.quadraticCurveTo(-halfWidth, halfDepth, -halfWidth, halfDepth - radius);
  shape.lineTo(-halfWidth, -halfDepth + radius);
  shape.quadraticCurveTo(-halfWidth, -halfDepth, -halfWidth + radius, -halfDepth);
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth: height, curveSegments: 4, bevelThickness: 0.016, bevelSize: 0.017, bevelSegments: 2,
  });
  geometry.rotateX(-Math.PI / 2);
  put(parent, geometry, material, 0, y, 0);
}

export function makeVehicle(color) {
  const vehicle = new THREE.Group();
  const wheels = [];
  const rubber = steel(0x151c25, 0);
  const chassis = steel(0x263846);
  const shell = steel(color, 0.15);
  const silver = steel(0x99acba, 0.55);
  const plate = steel(0x42515b, 0.46);
  const yellow = steel(0xffbc36, 0.12);
  const whiteLight = lamp(0xd9f8ff);
  const tailLight = lamp(0xff6244);

  roundedDeck(vehicle, rubber, 0.095, 0.80, 0.88, 0.068, 0.12);
  roundedDeck(vehicle, shell, 0.183, 0.72, 0.84, 0.16, 0.11);
  roundedDeck(vehicle, chassis, 0.365, 0.65, 0.74, 0.055, 0.10);
  const lift = new THREE.CylinderGeometry(0.206, 0.223, 0.048, 24);
  put(vehicle, lift, silver, 0, 0.447, -0.05);
  put(vehicle, new THREE.CylinderGeometry(0.16, 0.16, 0.022, 24), plate, 0, 0.478, -0.05);
  for (const x of [-0.218, 0.218]) {
    box(vehicle, silver, x, 0.438, -0.08, 0.047, 0.023, 0.42);
    box(vehicle, whiteLight, x, 0.245, 0.421, 0.122, 0.041, 0.017);
    box(vehicle, tailLight, x, 0.242, -0.421, 0.105, 0.033, 0.017);
  }
  box(vehicle, chassis, 0, 0.263, 0.422, 0.24, 0.062, 0.026);
  box(vehicle, lamp(0x28cede), 0, 0.265, 0.437, 0.188, 0.014, 0.008);
  put(vehicle, new THREE.CylinderGeometry(0.065, 0.07, 0.06, 16), chassis, 0, 0.447, 0.275);
  put(vehicle, new THREE.CylinderGeometry(0.048, 0.048, 0.018, 16), lamp(0x44e2ec), 0, 0.486, 0.275);
  put(vehicle, new THREE.CylinderGeometry(0.042, 0.048, 0.026, 12), yellow, 0.235, 0.434, -0.267);
  put(vehicle, new THREE.CylinderGeometry(0.028, 0.034, 0.027, 12), lamp(0xff4833), 0.235, 0.459, -0.267);

  const tire = new THREE.CylinderGeometry(0.101, 0.101, 0.07, 14).rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.058, 0.058, 0.021, 12).rotateZ(Math.PI / 2);
  for (const side of [-1, 1]) {
    for (const z of [-0.264, 0.249]) {
      const wheel = new THREE.Group();
      wheel.position.set(side * 0.345, 0.107, z);
      put(wheel, tire, rubber, 0, 0, 0);
      put(wheel, hub, silver, side * 0.036, 0, 0);
      box(wheel, chassis, side * 0.05, 0, 0, 0.01, 0.012, 0.078);
      vehicle.add(wheel);
      wheels.push(wheel);
    }
  }
  vehicle.userData.animate = (progress) => {
    for (const wheel of wheels) wheel.rotation.x = progress * Math.PI * 4;
  };
  return vehicle;
}

export function makeWorker(index, vestColor = 0xffa833, helmetColor = 0xffdf64) {
  const worker = new THREE.Group();
  worker.scale.setScalar(1.38);
  const skin = steel([0xc99068, 0xab755a, 0xe3af83][index % 3], 0);
  const vest = steel(vestColor, 0);
  const clothing = steel(0x364f66, 0);
  const boots = steel(0x202b36, 0);
  const stripe = steel(0xe1edf0, 0.1);
  const helmet = steel(helmetColor, 0.06);

  put(worker, new THREE.CapsuleGeometry(0.116, 0.19, 4, 10), vest, 0, 0.72, 0);
  box(worker, clothing, 0, 0.523, 0, 0.199, 0.085, 0.151);
  for (const side of [-1, 1]) {
    for (const z of [-0.107, 0.107]) {
      box(worker, stripe, side * 0.059, 0.755, z, 0.027, 0.2, 0.017);
    }
  }
  box(worker, stripe, 0, 0.643, 0, 0.219, 0.035, 0.206);
  put(worker, new THREE.SphereGeometry(0.089, 12, 10), skin, 0, 0.993, 0.013);
  put(worker, new THREE.SphereGeometry(0.025, 8, 6), skin, 0, 0.983, 0.092);
  put(worker, new THREE.SphereGeometry(0.108, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), helmet, 0, 1.02, 0.009);
  put(worker, new THREE.CylinderGeometry(0.12, 0.12, 0.019, 16), helmet, 0, 1.02, 0.019);
  box(worker, helmet, 0, 1.022, 0.113, 0.161, 0.014, 0.077);

  const legs = [];
  const arms = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * 0.063, 0.53, 0);
    put(leg, new THREE.CapsuleGeometry(0.047, 0.322, 4, 8), clothing, 0, -0.211, 0);
    box(leg, boots, 0, -0.477, 0.032, 0.096, 0.088, 0.165);
    worker.add(leg);
    legs.push(leg);

    const arm = new THREE.Group();
    arm.position.set(side * 0.133, 0.815, 0);
    arm.rotation.z = side * 0.12;
    put(arm, new THREE.CapsuleGeometry(0.041, 0.185, 4, 8), clothing, 0, -0.106, 0);
    put(arm, new THREE.SphereGeometry(0.039, 8, 6), skin, 0, -0.24, 0.006);
    worker.add(arm);
    arms.push(arm);
  }
  worker.userData.animate = (progress, moving) => {
    const stride = moving ? Math.sin(progress * Math.PI * 2) * 0.51 : 0;
    legs[0].rotation.x = stride;
    legs[1].rotation.x = -stride;
    arms[0].rotation.x = -stride * 0.72;
    arms[1].rotation.x = stride * 0.72;
  };
  worker.userData.standAtBench = () => {
    arms[0].rotation.x = -0.58;
    arms[1].rotation.x = -0.29;
  };
  return worker;
}
