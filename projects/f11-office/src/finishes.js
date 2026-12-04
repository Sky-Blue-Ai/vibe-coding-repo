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

function glowTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const ink = canvas.getContext('2d');
  const gradient = ink.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(.28, 'rgba(255,246,224,.62)');
  gradient.addColorStop(.62, 'rgba(255,226,178,.16)');
  gradient.addColorStop(1, 'rgba(255,220,170,0)');
  ink.fillStyle = gradient;
  ink.fillRect(0, 0, 128, 128);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

// One lighting rig for the whole scene: a cool exterior key, a warm interior
// fill made of ceiling pools and strips, plus additive glow cards that fake bloom.
export function addEveningLight(scene, { mobile = false } = {}) {
  scene.background = new THREE.Color('#1b2836');
  scene.fog = new THREE.Fog('#1e2c3a', 25, 84);
  const shadowSize = mobile ? 1024 : 2048;

  new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'office-sky.jpg', sky => {
    sky.colorSpace = THREE.SRGBColorSpace;
    sky.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = sky;
    scene.environmentIntensity = .42;
    const backdrop = new THREE.Mesh(new THREE.SphereGeometry(60, 48, 24),
      new THREE.MeshBasicMaterial({ map: sky, color: '#dfe9ff', side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false }));
    backdrop.rotation.y = 1.1;
    backdrop.renderOrder = -10;
    scene.add(backdrop);
  });

  // Key: cold dusk light coming through the glazed walls, cold rim on furniture.
  const key = new THREE.DirectionalLight('#c2d9f5', 1.42);
  key.position.set(-8, 15, -9);
  key.castShadow = true;
  key.shadow.mapSize.set(shadowSize, shadowSize);
  Object.assign(key.shadow.camera, { left: -17, right: 17, top: 14, bottom: -14, near: .1, far: 48 });
  key.shadow.normalBias = .026;
  key.shadow.bias = -.00018;
  key.shadow.radius = mobile ? 1.5 : 2.5;
  // Fill: sky bounce cools the ceiling, warm floor bounce lifts the undersides.
  const hemi = new THREE.HemisphereLight('#a8c8e6', '#7a5638', 1);
  scene.add(key, hemi);

  // Warm interior pools. Intensities are candela; kept low enough to avoid clipping the stone floor.
  const lampSpecs = [
    [-5.6, 2.12, -2.7, 14], [1.4, 2.5, -2.9, 12], [6.8, 2.5, -3.1, 12],
    [1, 2.72, 3.1, 8], [8.5, 2.63, 4.35, 8],
  ];
  const lamps = lampSpecs.map(([x, y, z, power]) => {
    const lamp = new THREE.PointLight('#ffc47d', power, 8.5, 2);
    lamp.position.set(x, y, z);
    lamp.userData.base = power;
    scene.add(lamp);
    return lamp;
  });

  // Focused accents over the meeting table and the open desks (no extra shadow maps).
  const accentSpecs = [[-5.6, 3.02, -2.9, 34, .62], [4.4, 3.02, -3.3, 30, .58]];
  const accents = accentSpecs.map(([x, y, z, power, angle]) => {
    const spot = new THREE.SpotLight('#ffd2a1', power, 11, angle, .86, 1.5);
    spot.position.set(x, y, z);
    spot.target.position.set(x, 0, z);
    spot.userData.base = power;
    scene.add(spot, spot.target);
    return spot;
  });

  const glowMap = glowTexture();
  const glows = [];
  function addGlow(x, y, z, width, height, opacity = .42) {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
      map: glowMap, color: '#ffd9a6', transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
    }));
    sprite.position.set(x, y, z);
    sprite.scale.set(width, height, 1);
    scene.add(sprite);
    glows.push({ sprite, base: opacity });
  }
  // Ceiling strip halos, matching the recessed fixtures in office.js.
  for (const z of [-3.1, .25, 3.9]) {
    for (const x of [-6, -1.8, 2.4, 6.6]) addGlow(x, 3.055, z, 2.6, .44, .27);
  }
  for (const [x, z] of [[1.61, -4.13], [7.61, -4.13], [1.61, -1.88], [7.61, -1.88]]) addGlow(x, 1.2, z, .2, .16, .18);

  const interior = [
    ...lamps.map(lamp => ({ object: lamp, base: lamp.userData.base })),
    ...accents.map(spot => ({ object: spot, base: spot.userData.base })),
  ];
  const registered = [];
  let interiorTarget = 1, interiorLevel = 1;

  return {
    key, hemi, lamps, accents, glows,
    setInterior(on) { interiorTarget = on ? 1 : 0; },
    registerInteriorGlow(entry) { registered.push(entry); },
    get lightsOn() { return interiorTarget > .5; },
    // Smoothly fades the local lighting, so the switch and any future time-of-day fade share one path.
    update(seconds) {
      interiorLevel = THREE.MathUtils.damp(interiorLevel, interiorTarget, 9, seconds);
      for (const { object, base } of interior) object.intensity = base * interiorLevel;
      for (const { sprite, base } of glows) sprite.material.opacity = base * interiorLevel;
      for (const { material, on, off } of registered) {
        material.color.copy(off).lerp(on, interiorLevel);
      }
    },
  };
}
