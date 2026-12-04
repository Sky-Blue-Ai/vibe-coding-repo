import * as THREE from 'three';

function seeded(seed = 83731) {
  return () => ((seed = (1664525 * seed + 1013904223) >>> 0) / 4294967296);
}

function texture(size, paint, repeat = 1) {
  return plate(size, size, (ink, width, height, random) => paint(ink, size, random), repeat);
}

function plate(width, height, paint, repeat = 1) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  paint(canvas.getContext('2d'), width, height, seeded());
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

  function rug(base, border, accent) {
    return plate(512, 512, (ink, width, height, random) => {
      ink.fillStyle = base;
      ink.fillRect(0, 0, width, height);
      ink.strokeStyle = border;
      ink.lineWidth = 26;
      ink.strokeRect(16, 16, width - 32, height - 32);
      ink.lineWidth = 4;
      ink.strokeStyle = accent;
      ink.strokeRect(44, 44, width - 88, height - 88);
      ink.globalAlpha = .22;
      ink.lineWidth = 3;
      for (let i = -height; i < width + height; i += 54) {
        ink.beginPath();
        ink.moveTo(i, 48);
        ink.lineTo(i + height - 96, height - 48);
        ink.moveTo(i + height - 96, 48);
        ink.lineTo(i, height - 48);
        ink.stroke();
      }
      ink.globalAlpha = .3;
      ink.fillStyle = accent;
      for (let row = 0; row < 7; row++) {
        for (let column = 0; column < 7; column++) {
          if ((row + column) % 2) continue;
          ink.beginPath();
          ink.arc(92 + column * 55, 92 + row * 55, 3.4, 0, Math.PI * 2);
          ink.fill();
        }
      }
      ink.globalAlpha = 1;
      ink.fillStyle = '#ffffff14';
      for (let i = 0; i < 1600; i++) ink.fillRect(random() * width, random() * height, 1.4, 1);
    });
  }

  function painting(index) {
    return plate(512, 384, (ink, width, height, random) => {
      if (index === 0) {
        const sky = ink.createLinearGradient(0, 0, 0, height);
        sky.addColorStop(0, '#33465c');
        sky.addColorStop(.55, '#b8735a');
        sky.addColorStop(1, '#efc38c');
        ink.fillStyle = sky;
        ink.fillRect(0, 0, width, height);
        ink.fillStyle = '#ffe2ae';
        ink.beginPath();
        ink.arc(356, 148, 44, 0, Math.PI * 2);
        ink.fill();
        ink.fillStyle = '#3d5147';
        for (let layer = 0; layer < 3; layer++) {
          ink.beginPath();
          ink.moveTo(0, height);
          ink.lineTo(0, 250 + layer * 34);
          for (let x = 0; x <= width; x += 32) {
            ink.lineTo(x, 250 + layer * 34 + Math.sin(x * .012 + layer * 2.2) * 24);
          }
          ink.lineTo(width, height);
          ink.closePath();
          ink.globalAlpha = .42 + layer * .2;
          ink.fill();
        }
        ink.globalAlpha = 1;
      } else if (index === 1) {
        ink.fillStyle = '#e8dfcc';
        ink.fillRect(0, 0, width, height);
        ink.fillStyle = '#b45f45';
        ink.fillRect(58, 64, 148, 206);
        ink.fillStyle = '#3a5c6b';
        ink.beginPath();
        ink.arc(300, 170, 96, 0, Math.PI * 2);
        ink.fill();
        ink.fillStyle = '#d8ab6d';
        ink.beginPath();
        ink.arc(406, 274, 58, 0, Math.PI * 2);
        ink.fill();
        ink.strokeStyle = '#42574f';
        ink.lineWidth = 7;
        ink.beginPath();
        ink.moveTo(78, 312);
        ink.lineTo(438, 312);
        ink.stroke();
      } else if (index === 2) {
        ink.fillStyle = '#dfe3d5';
        ink.fillRect(0, 0, width, height);
        ink.strokeStyle = '#42654d';
        ink.fillStyle = '#78977a';
        for (let stem = 0; stem < 5; stem++) {
          const x = 86 + stem * 84;
          ink.lineWidth = 3;
          ink.beginPath();
          ink.moveTo(x, 330);
          ink.bezierCurveTo(x + 6, 250, x - 12, 170, x + 18, 74);
          ink.stroke();
          for (let leaf = 0; leaf < 5; leaf++) {
            const y = 300 - leaf * 46;
            ink.beginPath();
            ink.ellipse(x + (leaf % 2 ? 22 : -18), y, 22, 8, leaf % 2 ? .5 : -.5, 0, Math.PI * 2);
            ink.fill();
          }
        }
      } else {
        ink.fillStyle = '#efe6d6';
        ink.fillRect(0, 0, width, height);
        const bands = [['#c7855f', 0, 96], ['#315b5c', 96, 220], ['#d9bd8a', 220, 330]];
        for (const [color, top, bottom] of bands) {
          ink.fillStyle = color;
          ink.fillRect(0, top, width, bottom - top);
        }
        ink.globalAlpha = .16;
        ink.fillStyle = '#ffffff';
        for (let i = 0; i < 900; i++) ink.fillRect(random() * width, random() * height, 2, 1);
        ink.globalAlpha = 1;
      }
      ink.strokeStyle = '#00000018';
      ink.lineWidth = 12;
      ink.strokeRect(0, 0, width, height);
    });
  }

  const rugMeeting = rug('#4a625c', '#283d39', '#b9c7aa');
  const rugLounge = rug('#b08b63', '#6f5339', '#e6d2b0');
  const rugEntry = rug('#5d6472', '#363c47', '#c7c2b3');

  const paintings = [painting(0), painting(1), painting(2), painting(3)];

  const cork = plate(512, 384, (ink, width, height, random) => {
    ink.fillStyle = '#a97c4f';
    ink.fillRect(0, 0, width, height);
    for (let i = 0; i < 4200; i++) {
      ink.fillStyle = random() < .5 ? '#7d57351c' : '#d8ae7b20';
      ink.fillRect(random() * width, random() * height, 1 + random() * 3, 1 + random() * 2);
    }
    const notes = [['#f4e6bb', 54, 52, .05], ['#d9e4cf', 226, 74, -.04], ['#e9c9b4', 358, 44, .03], ['#c9d8e6', 120, 214, -.05], ['#f2dfae', 304, 222, .04]];
    for (const [color, x, y, angle] of notes) {
      ink.save();
      ink.translate(x, y);
      ink.rotate(angle);
      ink.fillStyle = '#00000022';
      ink.fillRect(6, 8, 116, 94);
      ink.fillStyle = color;
      ink.fillRect(0, 0, 116, 94);
      ink.fillStyle = '#5a5145aa';
      for (let line = 0; line < 4; line++) ink.fillRect(14, 22 + line * 15, 88 - (line % 3) * 18, 4);
      ink.fillStyle = '#c94a3e';
      ink.beginPath();
      ink.arc(58, 8, 5, 0, Math.PI * 2);
      ink.fill();
      ink.restore();
    }
  });

  const clock = plate(256, 256, (ink, width, height) => {
    ink.fillStyle = '#f3ead8';
    ink.beginPath();
    ink.arc(128, 128, 124, 0, Math.PI * 2);
    ink.fill();
    ink.strokeStyle = '#5c4a36';
    ink.lineWidth = 8;
    ink.stroke();
    ink.fillStyle = '#3c3126';
    for (let tick = 0; tick < 12; tick++) {
      const angle = tick / 12 * Math.PI * 2;
      ink.save();
      ink.translate(128, 128);
      ink.rotate(angle);
      ink.fillRect(-2, -106, 4, tick % 3 ? 10 : 18);
      ink.restore();
    }
    ink.strokeStyle = '#2f2923';
    ink.lineWidth = 6;
    ink.lineCap = 'round';
    ink.beginPath();
    ink.moveTo(128, 128);
    ink.lineTo(128, 66);
    ink.moveTo(128, 128);
    ink.lineTo(172, 146);
    ink.stroke();
    ink.fillStyle = '#b04c3e';
    ink.beginPath();
    ink.arc(128, 128, 7, 0, Math.PI * 2);
    ink.fill();
  });

  return { stone, wood, weave, screen, rugMeeting, rugLounge, rugEntry, paintings, cork, clock };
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
  const pendingSkyTint = new THREE.Color('#dfe9ff');
  const nightBody = new THREE.Color('#2c3c4a'), dayBody = new THREE.Color('#93a3ae');
  let backdropMaterial = null, city = null;
  let interiorScale = 1, cityScale = 1, currentHour = 18;

  // A second, transparent sky dome carries daylight; the dusk photo underneath
  // stays visible at night, and stars fade in after dark.
  const daySkyMap = plate(1024, 512, (ink, width, height) => {
    const gradient = ink.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, '#4d82bb');
    gradient.addColorStop(.42, '#8fbfe5');
    gradient.addColorStop(.58, '#eed9b9');
    gradient.addColorStop(.68, '#c7d3d2');
    gradient.addColorStop(1, '#8d9a9a');
    ink.fillStyle = gradient;
    ink.fillRect(0, 0, width, height);
    const sun = ink.createRadialGradient(760, 190, 4, 760, 190, 170);
    sun.addColorStop(0, '#fffdf2');
    sun.addColorStop(.12, '#fff5d4');
    sun.addColorStop(.48, '#ffe1a644');
    sun.addColorStop(1, '#ffe1a600');
    ink.fillStyle = sun;
    ink.fillRect(560, 0, 440, 440);
    ink.globalAlpha = .12;
    ink.fillStyle = '#ffffff';
    for (let i = 0; i < 24; i++) {
      ink.beginPath();
      ink.ellipse(80 + i * 43, 300 + Math.sin(i * 1.7) * 42, 70 + i % 4 * 16, 13 + i % 3 * 4, 0, 0, Math.PI * 2);
      ink.fill();
    }
    ink.globalAlpha = 1;
  });
  const dayMaterial = new THREE.MeshBasicMaterial({
    map: daySkyMap, color: '#ffffff', transparent: true, opacity: 0, side: THREE.BackSide,
    depthWrite: false, toneMapped: false, fog: false,
  });
  const daySky = new THREE.Mesh(new THREE.SphereGeometry(59, 48, 24), dayMaterial);
  daySky.name = 'sky-day';
  daySky.rotation.y = 1.1;
  daySky.renderOrder = -9;
  scene.add(daySky);

  const starPositions = new Float32Array(560 * 3);
  let starSeed = 90211;
  const starRandom = () => ((starSeed = (1664525 * starSeed + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 560; i++) {
    const angle = starRandom() * Math.PI * 2;
    const y = .06 + starRandom() * .94;
    const radius = Math.sqrt(1 - y * y) * 57;
    starPositions[i * 3] = Math.cos(angle) * radius;
    starPositions[i * 3 + 1] = y * 57;
    starPositions[i * 3 + 2] = Math.sin(angle) * radius;
  }
  const starGeometry = new THREE.BufferGeometry();
  starGeometry.setAttribute('position', new THREE.BufferAttribute(starPositions, 3));
  const starMaterial = new THREE.PointsMaterial({
    color: '#dbe8ff', size: .24, sizeAttenuation: true, transparent: true, opacity: 0,
    depthWrite: false, toneMapped: false, fog: false, blending: THREE.AdditiveBlending,
  });
  const stars = new THREE.Points(starGeometry, starMaterial);
  stars.renderOrder = -8;
  scene.add(stars);

  new THREE.TextureLoader().load(import.meta.env.BASE_URL + 'office-sky.jpg', sky => {
    sky.colorSpace = THREE.SRGBColorSpace;
    sky.mapping = THREE.EquirectangularReflectionMapping;
    scene.environment = sky;
    scene.environmentIntensity = .42;
    backdropMaterial = new THREE.MeshBasicMaterial({ map: sky, color: pendingSkyTint.clone(), side: THREE.BackSide, depthWrite: false, toneMapped: false, fog: false });
    const backdrop = new THREE.Mesh(new THREE.SphereGeometry(60, 48, 24), backdropMaterial);
    backdrop.name = 'sky-backdrop';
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

  const tone = (hour, values) => ({
    ...values,
    hour,
    key: new THREE.Color(values.key), position: new THREE.Vector3(...values.position),
    hemiSky: new THREE.Color(values.hemiSky), hemiGround: new THREE.Color(values.hemiGround),
    fog: new THREE.Color(values.fog), skyTint: new THREE.Color(values.skyTint), dayTint: new THREE.Color(values.dayTint),
  });
  const stops = [
    tone(0, {
      key: '#7fa8e0', keyIntensity: .82, position: [-6, 16, -4], hemiSky: '#54749d', hemiGround: '#382b23', hemiIntensity: .4,
      fog: '#08111d', skyTint: '#6b88ad', daySky: 0, dayTint: '#8aa0ba', stars: .85, environment: .18, city: 1.18, interior: .95,
    }),
    tone(7, {
      key: '#ffd2a6', keyIntensity: 1.75, position: [13, 10, -13], hemiSky: '#ffd9be', hemiGround: '#715743', hemiIntensity: .95,
      fog: '#6b5e63', skyTint: '#ffd3b9', daySky: .55, dayTint: '#ffd9bb', stars: 0, environment: .48, city: .55, interior: .8,
    }),
    tone(12, {
      key: '#fff6e6', keyIntensity: 2.15, position: [2, 21, -6], hemiSky: '#dcecff', hemiGround: '#8a7358', hemiIntensity: 1.15,
      fog: '#9dabb8', skyTint: '#f2f8ff', daySky: 1, dayTint: '#ffffff', stars: 0, environment: .72, city: .3, interior: .55,
    }),
    tone(18, {
      key: '#c2d9f5', keyIntensity: 1.42, position: [-8, 15, -9], hemiSky: '#a8c8e6', hemiGround: '#7a5638', hemiIntensity: 1,
      fog: '#1e2c3a', skyTint: '#dfe9ff', daySky: 0, dayTint: '#ffffff', stars: 0, environment: .42, city: 1, interior: 1,
    }),
    tone(22, {
      key: '#8fb4e8', keyIntensity: .88, position: [-4, 17, -2], hemiSky: '#4f7098', hemiGround: '#352821', hemiIntensity: .38,
      fog: '#0a1420', skyTint: '#5f7ea4', daySky: 0, dayTint: '#ffffff', stars: .9, environment: .2, city: 1.18, interior: 1,
    }),
    tone(24, {
      key: '#7fa8e0', keyIntensity: .82, position: [-6, 16, -4], hemiSky: '#54749d', hemiGround: '#382b23', hemiIntensity: .4,
      fog: '#08111d', skyTint: '#6b88ad', daySky: 0, dayTint: '#8aa0ba', stars: .85, environment: .18, city: 1.18, interior: .95,
    }),
  ];

  function sample(hour) {
    let a = stops[0], b = stops[stops.length - 1];
    for (let i = 0; i < stops.length - 1; i++) {
      if (hour >= stops[i].hour && hour <= stops[i + 1].hour) { a = stops[i]; b = stops[i + 1]; break; }
    }
    const t = b.hour === a.hour ? 0 : (hour - a.hour) / (b.hour - a.hour);
    const lerp = (x, y) => x + (y - x) * t;
    return {
      key: a.key.clone().lerp(b.key, t),
      position: a.position.clone().lerp(b.position, t),
      hemiSky: a.hemiSky.clone().lerp(b.hemiSky, t),
      hemiGround: a.hemiGround.clone().lerp(b.hemiGround, t),
      fog: a.fog.clone().lerp(b.fog, t),
      skyTint: a.skyTint.clone().lerp(b.skyTint, t),
      dayTint: a.dayTint.clone().lerp(b.dayTint, t),
      keyIntensity: lerp(a.keyIntensity, b.keyIntensity),
      hemiIntensity: lerp(a.hemiIntensity, b.hemiIntensity),
      daySky: lerp(a.daySky, b.daySky),
      stars: lerp(a.stars, b.stars),
      environment: lerp(a.environment, b.environment),
      city: lerp(a.city, b.city),
      interior: lerp(a.interior, b.interior),
    };
  }

  function applyTime(hour) {
    currentHour = ((hour % 24) + 24) % 24;
    const value = sample(currentHour);
    key.color.copy(value.key);
    key.intensity = value.keyIntensity;
    key.position.copy(value.position);
    hemi.color.copy(value.hemiSky);
    hemi.groundColor.copy(value.hemiGround);
    hemi.intensity = value.hemiIntensity;
    scene.background.copy(value.fog);
    scene.fog.color.copy(value.fog);
    scene.environmentIntensity = value.environment;
    pendingSkyTint.copy(value.skyTint);
    if (backdropMaterial) backdropMaterial.color.copy(value.skyTint);
    dayMaterial.color.copy(value.dayTint);
    dayMaterial.opacity = value.daySky;
    starMaterial.opacity = value.stars;
    interiorScale = value.interior;
    cityScale = value.city;
    if (city) {
      city.windowMaterial.color.setScalar(cityScale);
      city.bodyMaterial.color.copy(nightBody).lerp(dayBody, value.daySky);
    }
  }

  applyTime(18);

  return {
    key, hemi, lamps, accents, glows,
    sky: { dayMaterial, daySky, starMaterial, get backdropMaterial() { return backdropMaterial; } },
    setInterior(on) { interiorTarget = on ? 1 : 0; },
    registerInteriorGlow(entry) { registered.push(entry); },
    setCity(value) {
      city = value;
      city.windowMaterial.color.setScalar(cityScale);
      city.bodyMaterial.color.copy(nightBody).lerp(dayBody, dayMaterial.opacity);
    },
    applyTime,
    get hour() { return currentHour; },
    get lightsOn() { return interiorTarget > .5; },
    // Smoothly fades the local lighting, so the switch and time of day share one path.
    update(seconds) {
      interiorLevel = THREE.MathUtils.damp(interiorLevel, interiorTarget, 9, seconds);
      for (const { object, base } of interior) object.intensity = base * interiorLevel * interiorScale;
      for (const { sprite, base } of glows) sprite.material.opacity = base * interiorLevel * interiorScale;
      for (const { material, on, off } of registered) {
        material.color.copy(off).lerp(on, interiorLevel);
      }
    },
  };
}
