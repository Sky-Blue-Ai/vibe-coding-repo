import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { bench, benchSeat, conference, deskSeats, desks, floor, meeting, meetingSeats, meetingWalls, planters, workArea } from './layout.js';
import { makeFinishes } from './finishes.js';

const material = (color, options) => new THREE.MeshStandardMaterial({ color, roughness: .82, ...options });
const surfaces = {
  floor: new THREE.MeshPhysicalMaterial({ color: '#d2cdc3', roughness: .5, clearcoat: .32, clearcoatRoughness: .34, envMapIntensity: .7 }),
  base: material('#343d41', { metalness: .26, roughness: .54 }), trim: material('#9a8064', { metalness: .65, roughness: .35 }),
  meeting: material('#727b68'), carpet: material('#788480'), wall: material('#b3a692', { roughness: .6 }),
  frame: material('#303d40', { metalness: .68, roughness: .34 }),
  glass: new THREE.MeshPhysicalMaterial({
    color: '#b4dadb', transparent: true, opacity: .18, depthWrite: false, side: THREE.DoubleSide,
    metalness: .32, roughness: .12, clearcoat: .8, clearcoatRoughness: .03,
  }),
  wood: material('#d7b49e', { roughness: .5 }), lightWood: material('#fff1df', { roughness: .5 }), navy: material('#263033', { roughness: .55 }),
  chair: material('#9cb0ac'), chrome: material('#9eaaaa', { metalness: .8, roughness: .27 }), seat: material('#b7a289'),
  white: material('#e9e3d5'), screenLight: material('#d4e3fb', { emissive: '#a5cfff', emissiveIntensity: .55, roughness: .32 }),
  led: new THREE.MeshBasicMaterial({ color: '#ffe2a6', toneMapped: false }),
  brick: material('#9a8168', { roughness: .75 }), soil: material('#342b23'),
  green: material('#456f47', { roughness: .52 }), leaf: material('#7f9a4b', { roughness: .58 }),
};
const boxGeometry = new THREE.BoxGeometry();
const roundedGeometry = new RoundedBoxGeometry(1, 1, 1, 2, .10);

function solid(parent, geometry, surface, x, y, z) {
  const mesh = new THREE.Mesh(geometry, surface);
  mesh.position.set(x, y, z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function box(parent, surface, x, y, z, width, height, depth, rounded = false) {
  const mesh = solid(parent, rounded ? roundedGeometry : boxGeometry, surface, x, y, z);
  mesh.scale.set(width, height, depth);
  return mesh;
}

function shape(points) {
  const outline = new THREE.Shape();
  points.forEach(([x, z], index) => index ? outline.lineTo(x, -z) : outline.moveTo(x, -z));
  outline.closePath();
  return outline;
}

function slab(parent, points, surface, y, depth = 0) {
  const boundary = shape(points);
  const mesh = solid(parent, depth ? new THREE.ExtrudeGeometry(boundary, { depth, bevelEnabled: false }) : new THREE.ShapeGeometry(boundary), surface, 0, y, 0);
  mesh.rotation.x = -Math.PI / 2;
  mesh.castShadow = depth > 0;
}

function partition(parent, [[ax, az], [bx, bz]]) {
  const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
  const wall = new THREE.Group();
  wall.position.set((ax + bx) / 2, 0, (az + bz) / 2);
  wall.rotation.y = -Math.atan2(dz, dx);
  parent.add(wall);
  box(wall, surfaces.wall, 0, .31, 0, length + .12, .62, .2, true);
  box(wall, surfaces.frame, 0, .055, 0, length + .13, .06, .218);
  box(wall, surfaces.frame, 0, .66, 0, length + .14, .08, .20);
  box(wall, surfaces.frame, 0, 1.48, 0, length + .13, .07, .15);
  const pane = box(wall, surfaces.glass, 0, 1.06, 0, length, .8, .014);
  pane.castShadow = false;
  const glazingStrip = box(wall, surfaces.frame, 0, .99, 0, length, .025, .025);
  glazingStrip.castShadow = false;
  const sections = Math.ceil(length / 1.45);
  for (let column = 0; column <= sections; column++) {
    box(wall, surfaces.frame, (column / sections - .5) * length, 1.06, 0, .058, .82, .13);
  }
}

function chair(parent, x, z, facing, conferenceSeat = false) {
  const seatColor = conferenceSeat ? surfaces.seat : surfaces.chair;
  box(parent, surfaces.chrome, x, .25, z, .075, .42, .075, true);
  for (let i = 0; i < 5; i++) {
    const angle = i * Math.PI * 2 / 5;
    const dx = Math.sin(angle), dz = Math.cos(angle);
    const foot = box(parent, surfaces.chrome, x + dx * .105, .085, z + dz * .105, .044, .046, .225, true);
    foot.rotation.y = angle;
    const wheel = solid(parent, wheelGeometry, surfaces.navy, x + dx * .22, .041, z + dz * .22);
    wheel.rotation.z = Math.PI / 2;
  }
  box(parent, seatColor, x, .49, z, .51, .12, .49, true);
  const back = box(parent, seatColor, x, .76, z - facing * .22, .50, .43, .083, true);
  back.rotation.x = -.13 * facing;
  box(parent, surfaces.navy, x, .59, z - facing * .245, .28, .13, .053, true);
}

const wheelGeometry = new THREE.CylinderGeometry(.046, .046, .045, 10);
const mugGeometry = new THREE.CylinderGeometry(.048, .039, .095, 14);

function workstation(parent, { x, z, facing }, seat) {
  box(parent, surfaces.lightWood, x, .82, z, 1.72, .095, .76, true);
  for (const offset of [-.73, .73]) {
    for (const side of [-.28, .28]) box(parent, surfaces.frame, x + offset, .39, z + side, .062, .78, .065, true);
    box(parent, surfaces.frame, x + offset, .66, z, .062, .045, .58, true);
  }
  box(parent, surfaces.frame, x, .73, z + facing * .25, 1.54, .07, .05, true);
  box(parent, surfaces.navy, x, .91, z + facing * .09, .32, .04, .22);
  box(parent, surfaces.navy, x, 1.04, z + facing * .13, .08, .24, .07);
  box(parent, surfaces.navy, x, 1.24, z + facing * .15, .67, .37, .054, true);
  box(parent, surfaces.screenLight, x, 1.25, z + facing * .119, .629, .321, .009, true);
  box(parent, surfaces.white, x, .88, z - facing * .19, .36, .025, .12, true);
  for (let row = 0; row < 3; row++) {
    box(parent, surfaces.trim, x, .895, z - facing * (.153 + row * .029), .313, .0035, .011, true);
  }
  box(parent, surfaces.navy, x + .25, .886, z - facing * .19, .057, .035, .084, true);
  solid(parent, mugGeometry, surfaces.white, x - .52, .915, z + facing * .12);
  if (x === 1 || x === 7) {
    const lampX = x + .61, lampZ = z + facing * .17;
    box(parent, surfaces.trim, lampX, .88, lampZ, .13, .025, .13, true);
    box(parent, surfaces.trim, lampX, 1.035, lampZ, .038, .30, .043, true);
    box(parent, surfaces.led, lampX, 1.18, lampZ, .15, .07, .10, true).castShadow = false;
  }
  chair(parent, seat.x, seat.z, seat.facing);
}

const potGeometry = new THREE.CylinderGeometry(.25, .19, .42, 12);
const soilGeometry = new THREE.CylinderGeometry(.215, .215, .025, 16);
const stemGeometry = new THREE.CylinderGeometry(.018, .03, .64, 7);
const leafGeometry = new THREE.SphereGeometry(1, 8, 5);

function plant(parent, x, z) {
  solid(parent, potGeometry, surfaces.brick, x, .21, z);
  solid(parent, soilGeometry, surfaces.soil, x, .423, z);
  solid(parent, stemGeometry, surfaces.wood, x, .72, z).rotation.z = -.13;
  for (let i = 0; i < 19; i++) {
    const angle = i * 2.4, radius = .128 + Math.sin(i * 5.2) * .065;
    const leaf = solid(parent, leafGeometry, i % 3 ? surfaces.green : surfaces.leaf,
      x + .055 + Math.cos(angle) * radius, .63 + i * .023, z + Math.sin(angle) * radius);
    leaf.scale.set(.13, .023, .068);
    leaf.rotation.set(.4, -angle, .2 + Math.sin(i * 2.11) * .5);
  }
}

function floorLabel(parent, title, x, z, width, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 768;
  canvas.height = 128;
  const context = canvas.getContext('2d');
  context.fillStyle = color;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.font = 'bold 70px "PingFang SC", system-ui, sans-serif';
  context.fillText(title, 384, 70, 730);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Mesh(new THREE.PlaneGeometry(width, width / 6), new THREE.MeshBasicMaterial({ map: texture, transparent: true, depthWrite: false }));
  label.position.set(x, .028, z);
  label.rotation.x = -Math.PI / 2;
  parent.add(label);
}

function buildBuilding(scene) {
  const building = new THREE.Group();
  building.name = 'building-interior';
  scene.add(building);

  const height = 3.2;
  const plaster = material('#d5cfbf');
  const concrete = material('#a49c8d');
  const liftSteel = material('#8d959b', { metalness: .65, roughness: .4 });
  const windowGlass = new THREE.MeshPhysicalMaterial({
    color: '#a9cbe4', transparent: true, opacity: .16, depthWrite: false, side: THREE.DoubleSide,
    metalness: 0, roughness: .06, clearcoat: 1, clearcoatRoughness: .06, envMapIntensity: 1.15,
  });
  const ceilingLight = new THREE.MeshBasicMaterial({ color: '#fff0d4', toneMapped: false });
  slab(building, floor, plaster, height, .16);

  floor.forEach(([ax, az], index) => {
    const [bx, bz] = floor[(index + 1) % floor.length];
    const dx = bx - ax, dz = bz - az, length = Math.hypot(dx, dz);
    const wall = new THREE.Group();
    wall.position.set((ax + bx) / 2, 0, (az + bz) / 2);
    wall.rotation.y = -Math.atan2(dz, dx);
    building.add(wall);
    if (index < 5) {
      box(wall, concrete, 0, .29, 0, length + .12, .58, .18);
      box(wall, plaster, 0, 3.02, 0, length + .12, .36, .18);
      box(wall, windowGlass, 0, 1.71, 0, length, 2.26, .028);
      for (const y of [.59, 1.18, 2.84]) box(wall, surfaces.frame, 0, y, 0, length + .12, .045, .19);
      const bays = Math.ceil(length / 1.8);
      for (let i = 0; i <= bays; i++) {
        box(wall, surfaces.frame, (i / bays - .5) * length, 1.71, 0, .075, 2.28, .17);
      }
    } else {
      box(wall, plaster, 0, height / 2, 0, length + .18, height, .18);
      box(wall, concrete, 0, .55, .015, length, 1.1, .18);
    }
    box(wall, surfaces.frame, 0, .065, 0, length + .12, .13, .22);
  });

  for (const x of [5.5, 7.6]) {
    box(building, surfaces.frame, x, 1.12, 5.77, 1.66, 2.25, .15);
    box(building, liftSteel, x, 1.08, 5.68, 1.48, 2.14, .044);
    box(building, surfaces.frame, x, 1.08, 5.65, .023, 2.14, .018);
    box(building, ceilingLight, x, 2.39, 5.76, .27, .055, .07);
    box(building, liftSteel, x + .96, 1.15, 5.77, .10, .23, .07);
  }

  // Recessed strips and the soffit give the low camera a visible ceiling line.
  for (const z of [-3.1, .25, 3.9]) {
    box(building, concrete, .15, 3.125, z + .45, 18.8, .15, .18);
    for (const x of [-6, -1.8, 2.4, 6.6]) {
      box(building, surfaces.frame, x, 3.17, z, 2.65, .06, .27);
      box(building, ceilingLight, x, 3.13, z, 2.5, .025, .17);
    }
  }

  const city = buildCity(building);

  // The existing interior lights model the shadows inside, without a roof shadow over the whole floor.
  building.traverse(object => { object.castShadow = false; });
  building.userData.city = city;
  building.userData.interiorGlow = {
    material: ceilingLight,
    on: new THREE.Color('#fff0d4'),
    off: new THREE.Color('#464b46'),
  };
  return building;
}

// A layered skyline behind the glazed walls. Everything is instanced: one draw
// call for tower bodies, one for the lit window grid, one for the far silhouettes.
function buildCity(parent) {
  let seed = 42893;
  const random = () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
  const specs = [];
  // Near and mid towers on the south and east sides, where the glazed walls face.
  for (let i = 0; i < 15; i++) {
    const width = 2 + random() * 2.4, depth = 2 + random() * 2;
    specs.push({
      x: -30 + i * 4.6 + (random() - .5) * 2, z: -9 - random() * 9.5,
      width, depth, top: -.6 + random() * 7.4, facing: 'z', detail: true,
    });
  }
  for (let i = 0; i < 11; i++) {
    const width = 2 + random() * 2.2, depth = 2 + random() * 2;
    specs.push({
      x: 14.5 + random() * 9, z: -19 + i * 3.7 + (random() - .5) * 1.8,
      width, depth, top: -.8 + random() * 7.6, facing: 'x', detail: true,
    });
  }
  // Far silhouettes: bigger, fainter blocks that give the skyline depth.
  for (let i = 0; i < 14; i++) {
    const angle = -1.35 + i * .2;
    const radius = 32 + random() * 14;
    specs.push({
      x: Math.sin(angle) * radius, z: -Math.cos(angle) * radius,
      width: 4 + random() * 5, depth: 4 + random() * 4,
      top: -1 + random() * 13, facing: 'z', detail: false,
    });
  }

  const bodies = specs.map(() => null);
  const windows = [];
  const beacons = [];
  const palette = [new THREE.Color('#ffd39a'), new THREE.Color('#ffc078'), new THREE.Color('#a9cdf0'), new THREE.Color('#d8e8ff')];
  specs.forEach((spec, index) => {
    bodies[index] = spec;
    if (!spec.detail) return;
    const rows = Math.floor((spec.top + 4.4) / .55);
    const columns = Math.floor((spec.facing === 'z' ? spec.width : spec.depth) / .46) - 1;
    for (let row = 1; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const lit = random();
        const color = lit < .56 ? palette[random() < .72 ? 0 : 1]
          : lit < .78 ? palette[random() < .65 ? 2 : 3]
          : new THREE.Color('#15212b');
        const offset = (column - (columns - 1) / 2) * .46;
        windows.push({
          x: spec.facing === 'z' ? spec.x + offset : spec.x - spec.width / 2 - .02,
          y: -4 + row * .55,
          z: spec.facing === 'z' ? spec.z + spec.depth / 2 + .025 : spec.z + offset,
          facing: spec.facing, color,
        });
      }
    }
    beacons.push({ x: spec.x, y: spec.top + .3, z: spec.z });
  });

  const bodyMaterial = new THREE.MeshStandardMaterial({ color: '#2c3c4a', roughness: .92, metalness: .06 });
  const bodyMesh = new THREE.InstancedMesh(boxGeometry, bodyMaterial, specs.length);
  const dummy = new THREE.Object3D();
  const shade = new THREE.Color();
  specs.forEach((spec, index) => {
    dummy.position.set(spec.x, (spec.top - 9) / 2, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(spec.width, spec.top + 9, spec.depth);
    dummy.updateMatrix();
    bodyMesh.setMatrixAt(index, dummy.matrix);
    const dark = random() * .12;
    bodyMesh.setColorAt(index, shade.setRGB(.9 - dark, .94 - dark, 1 - dark));
  });
  bodyMesh.instanceMatrix.needsUpdate = true;
  if (bodyMesh.instanceColor) bodyMesh.instanceColor.needsUpdate = true;
  parent.add(bodyMesh);

  const windowMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', toneMapped: false, fog: true });
  const windowMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, .035), windowMaterial, windows.length);
  windows.forEach((spec, index) => {
    dummy.position.set(spec.x, spec.y, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(spec.facing === 'z' ? .25 : .035, .13, spec.facing === 'z' ? .035 : .25);
    dummy.updateMatrix();
    windowMesh.setMatrixAt(index, dummy.matrix);
    windowMesh.setColorAt(index, spec.color);
  });
  windowMesh.instanceMatrix.needsUpdate = true;
  if (windowMesh.instanceColor) windowMesh.instanceColor.needsUpdate = true;
  parent.add(windowMesh);

  const beaconMaterial = new THREE.MeshBasicMaterial({ color: '#ff5a4d', toneMapped: false, fog: true });
  const beaconMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), beaconMaterial, beacons.length);
  beacons.forEach((spec, index) => {
    dummy.position.set(spec.x, spec.y, spec.z);
    dummy.rotation.set(0, 0, 0);
    dummy.scale.set(.16, .16, .16);
    dummy.updateMatrix();
    beaconMesh.setMatrixAt(index, dummy.matrix);
  });
  beaconMesh.instanceMatrix.needsUpdate = true;
  parent.add(beaconMesh);

  return { bodies: bodyMesh, windows: windowMesh, windowMaterial, beacons: beaconMesh };
}

export function buildOffice(scene) {
  const { stone, wood, weave, screen } = makeFinishes();
  surfaces.floor.setValues({ map: stone, roughnessMap: stone });
  for (const finish of [surfaces.wood, surfaces.lightWood]) finish.setValues({ map: wood });
  for (const finish of [surfaces.meeting, surfaces.carpet, surfaces.chair, surfaces.seat]) finish.setValues({ map: weave });
  surfaces.screenLight.setValues({ map: screen, emissiveMap: screen });

  const seating = [];
  function seatTarget(seats, build) {
    const group = new THREE.Group();
    scene.add(group);
    build(group);
    for (const mesh of group.children) mesh.userData.seats = seats;
    seating.push(group);
  }
  slab(scene, floor, surfaces.base, -.56, .46);
  slab(scene, floor, surfaces.floor, -.10, .10);
  floor.forEach(([ax, az], index) => {
    const [bx, bz] = floor[(index + 1) % floor.length];
    const dx = bx - ax, dz = bz - az;
    const edgeLight = box(scene, surfaces.led, (ax + bx) / 2, -.22, (az + bz) / 2, Math.hypot(dx, dz) + .025, .021, .029);
    edgeLight.rotation.y = -Math.atan2(dz, dx);
    edgeLight.castShadow = false;
  });
  slab(scene, meeting, surfaces.meeting, .009);
  slab(scene, workArea, surfaces.carpet, .008);
  meetingWalls.forEach(wall => partition(scene, wall));
  box(scene, surfaces.trim, -4.5, .022, 1.2, 1.74, .045, .33);
  seatTarget(meetingSeats, group => {
    box(group, surfaces.wood, conference.x, .85, conference.z, conference.width, .13, conference.depth, true);
    for (const offset of [-1.15, 1.15]) {
      for (const side of [-.44, .44]) box(group, surfaces.frame, conference.x + offset, .41, conference.z + side, .07, .82, .07, true);
      box(group, surfaces.frame, conference.x + offset, .71, conference.z, .07, .06, .94);
    }
    box(group, surfaces.white, -5.25, .92, -2.94, .4, .028, .27, true);
    box(group, surfaces.frame, -6.05, .92, -2.91, .33, .025, .23, true);
    solid(group, mugGeometry, surfaces.white, -6.42, .95, -2.6);
    solid(group, mugGeometry, surfaces.white, -4.7, .95, -3.29);
    box(group, surfaces.trim, -5.6, .917, -2.95, .18, .007, .27, true);
  });
  meetingSeats.forEach(seat => seatTarget([seat], group => chair(group, seat.x, seat.z, seat.facing, true)));
  desks.forEach((desk, index) => seatTarget([deskSeats[index]], group => workstation(group, desk, deskSeats[index])));
  planters.forEach(([x, z]) => plant(scene, x, z));
  seatTarget([benchSeat], group => {
    for (const offset of [-1.07, 1.07]) box(group, surfaces.frame, bench.x + offset, .195, bench.z, .09, .39, bench.depth - .1, true);
    box(group, surfaces.wood, bench.x, .385, bench.z, bench.width - .02, .084, bench.depth, true);
    const cushion = (bench.width - .16) / 3;
    for (const index of [-1, 0, 1]) {
      box(group, surfaces.seat, bench.x + index * (cushion + .045), .466, bench.z, cushion, .128, bench.depth - .065, true);
    }
  });
  floorLabel(scene, '悉尼歌剧院会议室', -5.9, .43, 4.1, '#e7dfc8');
  floorLabel(scene, '开放工位', 4, -.66, 3, '#efe2c9');
  floorLabel(scene, '走廊入口', 8.28, 4.62, 2.4, '#f3e7d2');
  return { seatingTargets: seating, building: buildBuilding(scene) };
}

export function buildAvatar(scene, { color = '#138d77', label } = {}) {
  const root = new THREE.Group();
  const body = new THREE.Group();
  body.position.y = .21;
  root.add(body);
  scene.add(root);
  const jacket = material(color);
  const skin = material('#eac5a3');
  const hair = material('#263934');
  const halo = new THREE.Mesh(new THREE.RingGeometry(.29, .33, 32), new THREE.MeshBasicMaterial({ color, side: THREE.DoubleSide }));
  halo.rotation.x = -Math.PI / 2;
  halo.position.y = .033;
  root.add(halo);
  solid(body, new THREE.CapsuleGeometry(.15, .24, 5, 10), jacket, 0, .68, 0);
  solid(body, new THREE.SphereGeometry(.19, 14, 10), skin, 0, 1.01, 0);
  const hairCap = solid(body, new THREE.SphereGeometry(.193, 14, 10, 0, Math.PI * 2, 0, Math.PI * .57), hair, 0, 1.047, -.018);
  hairCap.rotation.x = -.18;
  for (const x of [-.061, .061]) solid(body, new THREE.SphereGeometry(.018, 6, 5), hair, x, 1.014, .178);
  const legs = [], knees = [], arms = [];
  const limbGeometry = new THREE.CapsuleGeometry(.063, .22, 4, 8);
  const shinGeometry = new THREE.CapsuleGeometry(.055, .18, 4, 8);
  for (const side of [-1, 1]) {
    const leg = new THREE.Group();
    leg.position.set(side * .082, .45, 0);
    solid(leg, limbGeometry, surfaces.navy, 0, -.155, 0);
    const knee = new THREE.Group();
    knee.position.y = -.32;
    solid(knee, shinGeometry, surfaces.navy, 0, -.137, 0);
    box(knee, surfaces.white, 0, -.29, .038, .15, .09, .19);
    leg.add(knee);
    body.add(leg);
    legs.push(leg);
    knees.push(knee);
    const arm = new THREE.Group();
    arm.position.set(side * .197, .78, 0);
    solid(arm, limbGeometry, jacket, 0, -.125, 0).scale.set(.8, .82, .8);
    solid(arm, new THREE.SphereGeometry(.052, 8, 6), skin, 0, -.255, 0);
    body.add(arm);
    arms.push(arm);
  }
  if (label) {
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 160;
    const context = canvas.getContext('2d');
    context.fillStyle = '#f8f6e6';
    context.beginPath();
    context.roundRect(5, 6, 502, 148, 22);
    context.fill();
    context.font = '700 88px system-ui, sans-serif';
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#17372d';
    const width = context.measureText(label).width;
    if (width > 460) context.font = `700 ${Math.floor(88 * 460 / width)}px system-ui, sans-serif`;
    context.fillText(label, 256, 80);
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    const tag = new THREE.Mesh(new THREE.PlaneGeometry(.36, .115),
      new THREE.MeshBasicMaterial({ map: texture, transparent: true, toneMapped: false }));
    tag.position.set(0, .715, -.155);
    tag.rotation.y = Math.PI;
    body.add(tag);
  }

  function dispose() {
    const geometry = new Set(), materials = new Set();
    root.traverse(object => {
      if (object.isMesh && object.geometry !== boxGeometry) geometry.add(object.geometry);
      if (object.material && !Object.values(surfaces).includes(object.material)) materials.add(object.material);
    });
    for (const item of geometry) item.dispose();
    for (const item of materials) {
      item.map?.dispose();
      item.dispose();
    }
    root.removeFromParent();
  }
  function setColor(color) {
    jacket.color.set(color);
    halo.material.color.set(color);
  }

  return { root, body, legs, knees, arms, phase: 0, setColor, dispose };
}

export function poseAvatar(avatar, distance, seat, seconds) {
  avatar.phase += distance * 10;
  const swing = !seat && distance > .0001 ? Math.sin(avatar.phase) * .37 : 0;
  const damp = THREE.MathUtils.damp;
  avatar.body.position.y = damp(avatar.body.position.y, seat ? seat.height - .40 : .21, 16, seconds);
  avatar.legs.forEach((leg, index) => {
    leg.rotation.x = damp(leg.rotation.x, seat ? -Math.PI / 2 : swing * (index ? 1 : -1), 18, seconds);
    const knee = avatar.knees[index];
    knee.rotation.x = damp(knee.rotation.x, seat ? Math.PI / 2 : 0, 18, seconds);
    avatar.arms[index].rotation.x = seat ? -.33 : -leg.rotation.x * .7;
  });
}
