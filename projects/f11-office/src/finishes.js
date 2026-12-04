import * as THREE from 'three';

function texture(size, paint, repeat = 1) {
  let seed = 83731;
  function random() {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  }
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  paint(canvas.getContext('2d'), size, random);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.setScalar(repeat);
  map.anisotropy = 8;
  return map;
}

export function makeFinishes() {
  const stone = texture(512, (ink, size, random) => {
    const tile = size / 2;
    for (let row = 0; row < 2; row++) {
      for (let column = 0; column < 2; column++) {
        const x = column * tile, y = row * tile;
        const stain = ink.createLinearGradient(x, y, x + tile, y + tile);
        const base = 63 + random() * 7;
        stain.addColorStop(0, `hsl(34 10% ${base - 5}%)`);
        stain.addColorStop(.52, `hsl(36 13% ${base + 3}%)`);
        stain.addColorStop(1, `hsl(31 8% ${base - 1}%)`);
        ink.fillStyle = stain;
        ink.fillRect(x, y, tile, tile);
      }
    }
    for (let i = 0; i < 4400; i++) {
      const x = random() * size, y = random() * size;
      ink.fillStyle = random() < .54 ? '#4b463f18' : '#fcf2db18';
      ink.fillRect(x, y, .6 + random() * 5, .5 + random() * 2);
    }
    ink.strokeStyle = '#544e47';
    ink.lineWidth = 2;
    for (const edge of [0, tile, size]) {
      ink.beginPath();
      ink.moveTo(edge, 0);
      ink.lineTo(edge, size);
      ink.moveTo(0, edge);
      ink.lineTo(size, edge);
      ink.stroke();
    }
  }, .46);

  const wood = texture(512, (ink, size, random) => {
    const base = ink.createLinearGradient(0, 0, 0, size);
    base.addColorStop(0, '#b18459');
    base.addColorStop(.35, '#caa379');
    base.addColorStop(.68, '#ac8055');
    base.addColorStop(1, '#b18459');
    ink.fillStyle = base;
    ink.fillRect(0, 0, size, size);
    for (let i = 0; i < 720; i++) {
      const y = random() * size, warp = 1 + random() * 8, phase = random() * Math.PI * 2;
      ink.strokeStyle = random() > .48 ? '#f6d0a126' : '#57361d28';
      ink.lineWidth = .3 + random() * 1.1;
      ink.beginPath();
      for (let x = 0; x <= size; x += 16) {
        const yy = y + Math.sin(x * .0123 + phase) * warp + Math.sin(x * .035 + phase) * warp * .22;
        ink.lineTo(x, yy);
      }
      ink.stroke();
    }
  });

  const weave = texture(128, (ink, size, random) => {
    ink.fillStyle = '#6d7470';
    ink.fillRect(0, 0, size, size);
    for (let y = 0; y < size; y += 2) {
      for (let x = 0; x < size; x += 3) {
        ink.fillStyle = random() < .48 ? '#b3af9b45' : '#262a2a60';
        ink.fillRect(x + (y % 4 ? 1 : 0), y, 2, 1);
      }
    }
  }, 2.2);

  const screen = texture(256, (ink, size) => {
    const base = ink.createLinearGradient(0, 0, size, size);
    base.addColorStop(0, '#193b56');
    base.addColorStop(1, '#0a1729');
    ink.fillStyle = base;
    ink.fillRect(0, 0, size, size);
    ink.fillStyle = '#407995';
    ink.fillRect(14, 19, 228, 25);
    ink.fillStyle = '#a5c8cf';
    ink.fillRect(24, 28, 38, 6);
    ink.fillStyle = '#294d64';
    ink.fillRect(14, 51, 59, 177);
    for (let i = 0; i < 6; i++) {
      ink.fillStyle = i % 2 ? '#579aa9' : '#9dcbcb';
      ink.fillRect(89, 70 + i * 23, 45 + (i * 37) % 100, 5);
    }
  });

  return { stone, wood, weave, screen };
}

export function addEveningLight(scene) {
  scene.background = new THREE.Color('#233747');
  new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'office-sky.jpg', sky => {
    sky.colorSpace = THREE.SRGBColorSpace;
    sky.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = sky;
    scene.environmentIntensity = .35;
    const backdrop = new THREE.Mesh(new THREE.SphereGeometry(53, 48, 24),
      new THREE.MeshBasicMaterial({ map: sky, color: '#eff2ff', side: THREE.BackSide, depthWrite: false, toneMapped: false }));
    backdrop.rotation.y = 1.1;
    backdrop.renderOrder = -10;
    scene.add(backdrop);
  });

  const moon = new THREE.DirectionalLight('#d8ebff', 1.48);
  moon.position.set(-9, 17, -3);
  moon.castShadow = true;
  moon.shadow.mapSize.set(2048, 2048);
  Object.assign(moon.shadow.camera, { left: -16, right: 16, top: 13, bottom: -13, near: .1, far: 45 });
  moon.shadow.normalBias = .026;
  moon.shadow.bias = -.00018;
  moon.shadow.radius = 2;
  scene.add(moon, new THREE.HemisphereLight('#c0dbe9', '#a37757', 1.13));

  for (const [x, y, z, power] of [[-5.6, 2.1, -3, 30], [1.5, 2.45, -3, 24], [6.7, 2.45, -3.2, 24], [1, 2.7, 3, 14]]) {
    const lamp = new THREE.PointLight('#ffbf77', power, 9);
    lamp.position.set(x, y, z);
    scene.add(lamp);
  }
}
