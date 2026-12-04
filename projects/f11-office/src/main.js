import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { destinations, elevators, sceneOrder, scenes, seatApproaches, seatsIn, zoneLabelAtFor } from './layout.js';
import { sceneNavigations } from './navigation.js';
import { buildAvatar, buildOffice, officeShared, poseAvatar } from './office.js';
import { buildZones } from './zones.js';
import { buildFloor2, floor2Shared } from './floor2.js';
import { buildRoof, roofShared } from './roof.js';
import { disposeScene } from './dispose.js';
import { connectOffice } from './multiplayer.js';
import { localInputBlocked, sceneSwitchIntent } from './sceneTransition.js';
import { cleanVisitorName, visitorNameLimit } from './visitor.js';
import {
  defaultInteractState, interactAction, interactObjectsFor, interactionRadius, nextInteractState,
} from './interact.js';
import {
  applyInteractState as applyInteractView, localInteractResponse, syncSceneInteractState,
} from './interactView.js';
import { periodName } from './props.js';
import { addEveningLight } from './finishes.js';
import './style.css';

const viewport = document.querySelector('#scene');
const status = document.querySelector('#location');
const roomStatus = document.querySelector('#room-status');
const reset = document.querySelector('#reset-camera');
const viewMode = document.querySelector('#view-mode');
// 区域快捷入口复用现有 A*：只把目的地中心点交给 goTo。
const zoneJumps = [
  [document.querySelector('#go-reception'), destinations.reception],
  [document.querySelector('#go-pantry'), destinations.pantry],
];
// 按钮仍由 index.html 提供静态标记（无 JS 时可见），引用按 sceneOrder 生成；
// 新增场景只要在 index.html 补一个 id="scene-<id>" 的按钮，无需改这里。
const sceneButtons = Object.fromEntries(
  sceneOrder.map(id => [id, document.querySelector(`#scene-${id}`)]),
);
const sceneNotice = document.querySelector('#scene-notice');
const mapTitle = document.querySelector('#map-title');
const floorBadge = document.querySelector('#floor-badge');
const elevatorHint = document.querySelector('#elevator-hint');
const form = document.querySelector('#visitor-form');
const nameInput = document.querySelector('#visitor-name');
const nameError = document.querySelector('#name-error');

nameInput.addEventListener('input', () => {
  nameInput.removeAttribute('aria-invalid');
  nameError.hidden = true;
});

form.addEventListener('submit', event => {
  event.preventDefault();
  const name = cleanVisitorName(nameInput.value);
  if (!name || Array.from(name).length > visitorNameLimit) {
    nameError.textContent = name ? `姓名最多 ${visitorNameLimit} 个字符。` : '请填写访客姓名。';
    nameError.hidden = false;
    nameInput.setAttribute('aria-invalid', 'true');
    nameInput.focus();
    return;
  }

  document.querySelector('#entry').hidden = true;
  document.querySelector('#office').hidden = false;
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  } catch {
    document.querySelector('#error').hidden = false;
    roomStatus.textContent = '3D 视图不可用';
    for (const button of [reset, viewMode]) button.disabled = true;
    return;
  }
  start(renderer, name);
});

// DEV-only：统计当前存活的 WebGL buffer。three 的 renderer.info 只暴露
// geometry/texture 数量，InstancedMesh 的 instance buffer 需要另外观察。
// 通过包装 context 原型的 createBuffer/deleteBuffer 实现，测试脚本即可用
// window.__f11buffers() 验证切换场景后没有泄漏。
function installBufferCounter(renderer) {
  const gl = renderer.getContext();
  const proto = Object.getPrototypeOf(gl);
  if (!proto.__f11LiveBuffers) {
    const live = new Set();
    const create = proto.createBuffer;
    const remove = proto.deleteBuffer;
    proto.createBuffer = function (...args) {
      const buffer = create.apply(this, args);
      live.add(buffer);
      return buffer;
    };
    proto.deleteBuffer = function (buffer) {
      live.delete(buffer);
      return remove.call(this, buffer);
    };
    Object.defineProperty(proto, '__f11LiveBuffers', { value: live, configurable: true });
  }
  return proto.__f11LiveBuffers;
}

function start(renderer, name) {
  const mobile = window.matchMedia('(pointer: coarse)').matches || window.innerWidth < 720;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, mobile ? 1.5 : 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = mobile ? THREE.PCFShadowMap : THREE.PCFSoftShadowMap;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.domElement.setAttribute('aria-label', '三维办公室');
  renderer.domElement.tabIndex = 0;
  viewport.append(renderer.domElement);
  // Cheap cinematic vignette; keeps the eye on the room without a post-processing pass.
  const vignette = document.createElement('div');
  vignette.setAttribute('aria-hidden', 'true');
  vignette.style.cssText = 'position:absolute;inset:0;pointer-events:none;background:radial-gradient(ellipse at 50% 46%,transparent 40%,rgba(7,14,20,.2) 78%,rgba(5,10,15,.4) 100%)';
  document.querySelector('#scene').append(vignette);
  renderer.domElement.focus({ preventScroll: true });

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, .1, 110);
  const followCamera = new THREE.PerspectiveCamera(78, 1, .06, 90);
  const orbit = new OrbitControls(camera, renderer.domElement);
  orbit.enableRotate = false;
  orbit.enablePan = false;
  orbit.minZoom = .72;
  orbit.maxZoom = 1.55;
  const defaultYaw = -1.95, fixedPitch = -.25, eyeHeight = 1.65, followDistance = 2.5;
  let following = true, yaw = defaultYaw;

  // ── 场景状态 ────────────────────────────────────────────
  // 切换场景时重建 world 里的全部内容：几何体 / 碰撞网格 / 座位 / 小地图 / 角色；
  // 天空与灯光装置常驻。办公室与天台的数据、寻路实例互不共享。
  const noopFeatures = { update() {}, setLights() {}, setLowered() {} };
  const colors = ['#138d77', '#bc6a43', '#545ea7', '#97618e', '#376c98', '#a1702d'];
  const visitorColor = number => colors[(number - 1) % colors.length];
  let ownColor = colors[0];
  let sceneId = 'office';
  // 常驻的 scene + 天空/灯光装置只创建一次；切换场景只重建 world 里的内容，
  // 避免每次切换都重新生成天空、环境贴图与阴影贴图。
  const scene = new THREE.Scene();
  const world = new THREE.Group();
  world.name = 'scene-world';
  scene.add(world);
  const lighting = addEveningLight(scene, { mobile });
  let sceneDef = null, nav = null;
  let building = null, decor = null, seatingTargets = [], interactables = [], features = noopFeatures;
  let currentSeatsById = seatsIn(scenes.office.zones);
  let cameraBounds = [];
  let allWalls = [], interactableSet = new Set(), occluders = [];
  let map = () => {};
  let avatar = null, trail = null, marker = null, destinationRing = null;
  let currentHour = 18, interiorGlowLevel = 1;
  // 每个场景独立保存灯 / 投影幕状态：联机时以服务端该场景的状态为准，
  // 单机时切换场景也不会把办公室的灯带到天台。interactState 指向当前场景。
  const sceneInteractStates = Object.fromEntries(
    sceneOrder.map(id => [id, { ...defaultInteractState }]),
  );
  let interactState = sceneInteractStates.office;
  let route = [], pendingSeat = null, seated = null, awaitingSeat = null;
  let markerUntil = 0, seatRequest = 0, noticeUntil = 0;
  // 在线场景切换：等待服务端 ack 期间禁用按钮；失败保持原场景并提示。
  let sceneSwitching = false, pendingSceneSwitch = null, sceneRequest = 0;
  let sceneNoticeState = { text: '', until: 0 };
  // DEV 调试：最近一次 interact-result，供双客户端脚本断言限流 / 距离拒绝。
  let lastInteractResult = null;
  // DEV 调试：最近收到的 interact 广播，供脚本核对发起者 / 同场景播放。
  const remoteInteracts = [];
  let interactionNotice = { text: '', until: 0 };
  let network = null;
  const position = new THREE.Vector3();
  const pressed = new Set();
  const peers = new Map();
  const maxInteractDistance = interactionRadius;
  const interactionCenters = new WeakMap();
  const debug = import.meta.env.DEV;

  function updateFollowCamera() {
    if (!avatar) return;
    const backX = -Math.sin(yaw), backZ = -Math.cos(yaw);
    let distance = followDistance;
    // The floor outline is convex, so each wall bounds the backward ray independently.
    for (const { inward, limit } of cameraBounds) {
      const towardWall = -(inward.x * backX + inward.y * backZ);
      if (towardWall <= 0) continue;
      const clearance = inward.x * position.x + inward.y * position.z - limit;
      distance = Math.min(distance, clearance / towardWall);
    }
    followCamera.position.set(
      position.x + backX * distance,
      eyeHeight,
      position.z + backZ * distance,
    );
    avatar.root.visible = distance >= .47;
    followCamera.rotation.set(fixedPitch, yaw + Math.PI, 0, 'YXZ');
    followCamera.updateMatrixWorld();
  }

  function resetView() {
    if (!sceneDef) return;
    orbit.enabled = !following;
    building.visible = following;
    if (following) {
      yaw = seated ? avatar.body.rotation.y : sceneDef.spawnYaw;
      updateFollowCamera();
      return;
    }
    avatar.root.visible = true;
    const { target, position: eye } = sceneDef.overview;
    orbit.target.set(target[0], target[1], target[2]);
    camera.position.set(eye[0], eye[1], eye[2]);
    camera.zoom = 1;
    camera.updateProjectionMatrix();
    orbit.update();
  }

  function interactRoot(object) {
    let root = object;
    while (root.parent && interactableSet.has(root.parent)) root = root.parent;
    return interactableSet.has(root) ? root : object;
  }

  function centerOf(object) {
    let center = interactionCenters.get(object);
    if (!center) {
      center = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3());
      interactionCenters.set(object, center);
    }
    return center;
  }

  // 2D wall crossing: the projector screen sits above the partition, so a
  // camera ray can clear the wall while the player is still on the wrong side.
  function crossesWall([ax, az], [bx, bz]) {
    const cross = (ox, oz, px, pz, qx, qz) => (px - ox) * (qz - oz) - (pz - oz) * (qx - ox);
    return allWalls.some(([[cx, cz], [dx, dz]]) => {
      const d1 = cross(cx, cz, dx, dz, ax, az), d2 = cross(cx, cz, dx, dz, bx, bz);
      const d3 = cross(ax, az, bx, bz, cx, cz), d4 = cross(ax, az, bx, bz, dx, dz);
      return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
    });
  }

  // 当前 world 对应的长期资源清单；切换时用它告诉 disposeScene 哪些
  // 模块级/缓存对象不能释放。必须在换掉 sceneId 之前保存上一份。
  let worldShared = null;

  const interactionHint = document.createElement('p');
  interactionHint.textContent = '物件互动仅本地';
  interactionHint.style.cssText = 'margin:1px 0 0;font-size:10px;line-height:1.4;color:#7b6a4c';
  document.querySelector('.scene-status').append(interactionHint);

  function updateSceneControls() {
    const online = Boolean(network?.online);
    for (const id of sceneOrder) {
      const button = sceneButtons[id];
      if (!button) continue;
      const active = id === sceneId;
      const loading = sceneSwitching && pendingSceneSwitch?.sceneId === id;
      // 联机时按钮可用；等待服务端 ack 期间全部禁用，并给目标按钮标记 loading。
      button.disabled = sceneSwitching;
      button.classList.toggle('is-on', active);
      button.classList.toggle('is-loading', loading);
      button.setAttribute('aria-pressed', String(active));
      button.setAttribute('aria-busy', String(loading));
    }
    const now = performance.now();
    if (sceneSwitching) {
      const target = pendingSceneSwitch?.sceneId;
      sceneNotice.hidden = false;
      sceneNotice.textContent = `正在切换到${scenes[target]?.label ?? '目标场景'}…`;
    } else if (now < sceneNoticeState.until) {
      sceneNotice.hidden = false;
      sceneNotice.textContent = sceneNoticeState.text;
    } else {
      sceneNotice.hidden = true;
    }
    for (const [button] of zoneJumps) {
      // 区域快捷入口是办公室的本地寻路，联机时也照常可用；
      // 只有切到天台后（那里没有这些区域）或切换场景的 loading 期间才禁用，
      // 避免在旧场景里走两步又被服务端快照重置。
      if (button) button.disabled = sceneId !== 'office' || sceneSwitching;
    }
    if (mapTitle) mapTitle.textContent = sceneDef?.mapTitle ?? '楼层小地图';
    if (floorBadge) floorBadge.textContent = sceneDef?.floorLabel ?? '';
    // 有可互动物件的场景才显示互动提示（1F / 2F）；天台不显示。
    const hasInteractables = interactables.length > 0;
    interactionHint.hidden = !hasInteractables;
    interactionHint.textContent = online ? '物件互动已同步 · 同场景可见' : '物件互动仅本地';
    if (!hasInteractables && elevatorHint) elevatorHint.hidden = true;
  }

  function notifyScene(text, duration = 2600) {
    sceneNoticeState = { text, until: performance.now() + duration };
    updateSceneControls();
    setTimeout(updateSceneControls, duration + 40);
  }

  function sceneErrorMessage(reason) {
    switch (reason) {
      case 'unknown-scene': return '切换失败 · 未知场景';
      case 'same-scene': return '已经在该场景';
      case 'too-frequent': return '切换太频繁 · 请稍后再试';
      case 'scene-unwalkable': return '切换失败 · 目标场景出生点不可用';
      case 'disconnected': return '连接已断开 · 已保留当前场景';
      default: return '切换场景失败';
    }
  }

  // 场景按钮与电梯共用的切换入口：单机本地 loadScene，联机走 switch-scene
  // 并等待 ack；loading 期间的输入门控与 C3 完全一致。
  function requestSceneSwitch(target) {
    const intent = sceneSwitchIntent({
      online: Boolean(network?.online),
      currentSceneId: sceneId,
      targetSceneId: target,
      switching: sceneSwitching,
    });
    if (intent === 'busy' || intent === 'none') return;
    if (intent === 'local') {
      // 单机模式：保持原有的本地切换，不经过服务端。
      loadScene(target);
      return;
    }
    sceneSwitching = true;
    pendingSceneSwitch = { sceneId: target, request: ++sceneRequest };
    // 切换窗口内冻结本地运动 / 寻路：服务端 ack 会按目标场景出生点重置，
    // 旧场景里的乐观移动只会被快照覆盖。
    pressed.clear();
    route = [];
    pendingSeat = null;
    awaitingSeat = null;
    // seated 有意不在请求发出时清除：切换失败时玩家仍坐在原座位，服务端也还没
    // 释放；由 ack 后的 loadScene / onSceneChange 统一重置，避免本地与权威状态
    // 不一致（在请求窗口内站起来还会多出一次未确认的 stand）。
    marker.visible = false;
    markerUntil = 0;
    if (elevatorHint) elevatorHint.hidden = true;
    updateRoute();
    updateSceneControls();
    if (!network.switchScene(target, pendingSceneSwitch.request)) {
      // 连接状态刚变化：不要卡在 loading；离线时改为本地切换。
      sceneSwitching = false;
      pendingSceneSwitch = null;
      if (network?.online) notifyScene('切换场景失败');
      else loadScene(target);
    }
  }

  // 电梯：走与场景按钮相同的切换路径，但必须先靠近电梯（约 2m）。
  // 距离仍用几何中心，与 aim() 的点击判定保持一致。
  function rideElevator() {
    if (localInputBlocked({ switching: sceneSwitching })) return;
    const trip = elevators[sceneId];
    const feature = features.elevator;
    if (!trip || !feature) return;
    const center = centerOf(feature.group);
    if (Math.hypot(position.x - center.x, position.z - center.z) > maxInteractDistance) {
      notify('电梯 · 请走近一些');
      return;
    }
    requestSceneSwitch(trip.target);
  }

  function loadScene(id) {
    const previousShared = worldShared;
    sceneId = id;
    sceneDef = scenes[id];
    nav = sceneNavigations[id];
    // 切到目标场景自己的互动状态，而不是沿用办公室的灯 / 投影幕。
    interactState = sceneInteractStates[id]
      ?? (sceneInteractStates[id] = { ...defaultInteractState });
    if (world.children.length) {
      // 只释放上一个场景的世界对象；天空/灯光装置常驻，不随切换重建。
      // worldShared 是上一个场景的长期资源清单，缓存纹理/模块级材质会被跳过。
      const disposed = disposeScene(world, previousShared);
      if (debug) window.__f11lastDispose = disposed;
      world.clear();
      peers.clear();
    }
    worldShared = id === 'office' ? officeShared : id === 'office-2f' ? floor2Shared : roofShared;

    route = [];
    pendingSeat = seated = awaitingSeat = null;
    markerUntil = 0; seatRequest = 0; noticeUntil = 0;
    interactionNotice = { text: '', until: 0 };
    pressed.clear();
    if (elevatorHint) elevatorHint.hidden = true;

    if (id === 'office') {
      const office = buildOffice(world);
      building = office.building;
      decor = office.decor;
      seatingTargets = office.seatingTargets;
      interactables = office.interactables;
      features = office.features;
      const zoneLayer = buildZones(world);
      seatingTargets.push(...zoneLayer.seatingTargets);
      // 新增区域的隔断随主建筑一起在远景模式隐藏，家具和地签保留。
      building.add(zoneLayer.building);
      lighting.setCity(building.userData.city);
    } else if (id === 'office-2f') {
      const floor2 = buildFloor2(world);
      building = floor2.building;
      decor = floor2.decor;
      seatingTargets = floor2.seatingTargets;
      interactables = floor2.interactables;
      features = floor2.features;
      lighting.setCity(floor2.city);
    } else {
      const roof = buildRoof(world);
      building = roof.building;
      decor = roof.decor;
      seatingTargets = roof.seatingTargets;
      interactables = roof.interactables;
      features = roof.features;
      lighting.setCity(roof.city);
    }

    // 有灯 / 投影幕的场景（1F / 2F）在重建后无条件恢复本地缓存状态：
    // 单机切走再切回时视觉已随场景销毁，不能靠 toggle 推断旧状态。
    // 联机时这是有意顺序：先用本地缓存立即恢复，随后 multiplayer 的
    // scene-changed -> sync 会用服务端快照覆盖，避免切换窗口内闪回默认状态。
    if (id === 'office' || id === 'office-2f') {
      syncSceneInteractState(interactState, { lighting, features });
      interiorGlowLevel = interactState.lightsOn ? 1 : 0;
    }

    // 1F 专用的吊灯/射灯/光晕只属于 1F；2F 与天台用自己的点光源。
    const officeLighting = id === 'office';
    for (const lamp of lighting.lamps) lamp.visible = officeLighting;
    for (const spot of lighting.accents) spot.visible = officeLighting;
    for (const glow of lighting.glows) glow.sprite.visible = officeLighting;

    // 建筑与静态家具参与射线遮挡，避免隔着隔断点到另一侧的可互动物件。
    occluders = [building, decor];
    allWalls = sceneDef.zones.flatMap(zone => zone.walls ?? []);
    interactableSet = new Set(interactables);
    currentSeatsById = seatsIn(sceneDef.zones);
    cameraBounds = sceneDef.cameraFloor.map(([x, z], index) => {
      const [nextX, nextZ] = sceneDef.cameraFloor[(index + 1) % sceneDef.cameraFloor.length];
      const inward = new THREE.Vector2(z - nextZ, nextX - x).normalize();
      return { inward, limit: inward.x * x + inward.y * z + .19 };
    });

    avatar = buildAvatar(world, { color: ownColor, label: name });
    position.set(sceneDef.spawn[0], 0, sceneDef.spawn[1]);
    avatar.root.position.copy(position);
    yaw = sceneDef.spawnYaw;
    avatar.body.rotation.y = yaw;

    trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: '#43d4ad', dashSize: .18, gapSize: .15 }));
    trail.visible = false;
    trail.frustumCulled = false;
    world.add(trail);
    marker = new THREE.Group();
    destinationRing = new THREE.Mesh(new THREE.RingGeometry(.35, .44, 40),
      new THREE.MeshBasicMaterial({ color: '#43d4ad', side: THREE.DoubleSide }));
    const markerCenter = new THREE.Mesh(new THREE.CircleGeometry(.10, 20),
      new THREE.MeshBasicMaterial({ color: '#43d4ad', side: THREE.DoubleSide }));
    marker.add(destinationRing, markerCenter);
    marker.rotation.x = -Math.PI / 2;
    marker.visible = false;
    world.add(marker);

    map = createMap(sceneDef);
    if (debug) {
      window.__f11scene = scene;
      window.__f11sky = lighting.sky;
      window.__f11features = features;
      window.__f11sceneId = () => sceneId;
      window.__f11switchScene = loadScene;
    }
    resetView();
    updateRoute();
    updateSceneControls();
  }

  // Time-of-day panel: slider, quick presets and a slow auto cycle.
  const timePanel = document.createElement('div');
  timePanel.className = 'time-panel';
  timePanel.setAttribute('aria-label', '时间控制');
  const timeHead = document.createElement('div');
  timeHead.className = 'time-head';
  const timeLabel = document.createElement('span');
  timeLabel.className = 'time-label';
  const autoButton = document.createElement('button');
  autoButton.type = 'button';
  autoButton.textContent = '自动';
  autoButton.className = 'time-auto';
  autoButton.setAttribute('aria-pressed', 'false');
  timeHead.append(timeLabel, autoButton);
  const timeSlider = document.createElement('input');
  timeSlider.type = 'range';
  timeSlider.min = '0';
  timeSlider.max = '24';
  timeSlider.step = '.25';
  timeSlider.className = 'time-slider';
  timeSlider.setAttribute('aria-label', '一天中的时间');
  const presets = document.createElement('div');
  presets.className = 'time-presets';
  let autoTime = false;
  let shownMinutes = -1, shownStep = -1;

  // Manual input always wins over the auto cycle: stop it and sync the button.
  function setAuto(on) {
    autoTime = on;
    autoButton.setAttribute('aria-pressed', String(on));
    autoButton.classList.toggle('is-on', on);
  }

  // Only touch the DOM when the visible minute or slider step actually changes.
  function setTime(hour) {
    const value = ((hour % 24) + 24) % 24;
    const minutes = Math.round(value * 60) % 1440;
    const hh = String(Math.floor(minutes / 60)).padStart(2, '0');
    const mm = String(minutes % 60).padStart(2, '0');
    const step = Math.round(value * 4) / 4;
    if (step !== shownStep) {
      timeSlider.value = String(step);
      shownStep = step;
    }
    if (minutes !== shownMinutes) {
      shownMinutes = minutes;
      timeLabel.textContent = `${hh}:${mm} · ${periodName(value)}`;
    }
    currentHour = value;
    if (lighting) lighting.applyTime(currentHour);
  }
  for (const [label, hour] of [['早晨', 7], ['正午', 12], ['傍晚', 18], ['夜晚', 22]]) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = label;
    button.addEventListener('click', () => {
      setAuto(false);
      setTime(hour);
    });
    presets.append(button);
  }
  autoButton.addEventListener('click', () => setAuto(!autoTime));
  timeSlider.addEventListener('input', () => {
    setAuto(false);
    setTime(Number(timeSlider.value));
  });
  timePanel.append(timeHead, timeSlider, presets);
  viewport.append(timePanel);
  setTime(18);
  loadScene('office');

  function notify(text) {
    interactionNotice = { text, until: performance.now() + 1900 };
  }

  // 把灯 / 投影幕状态写到当前场景的视觉对象上；状态相同则不重复触发动画。
  // state 属于 scene（默认当前场景）：非当前场景只更新缓存，不影响当前画面。
  // 纯逻辑与环境无关，见 interactView.js 的单测。
  function applyInteractState(state, scene = sceneId) {
    if (!state) return;
    const previous = sceneInteractStates[scene] ?? { ...defaultInteractState };
    const merged = {
      lightsOn: typeof state.lightsOn === 'boolean' ? state.lightsOn : previous.lightsOn,
      screenLowered: typeof state.screenLowered === 'boolean' ? state.screenLowered : previous.screenLowered,
    };
    sceneInteractStates[scene] = merged;
    if (scene !== sceneId) return;
    interactState = applyInteractView(interactState, merged, { lighting, features });
    sceneInteractStates[sceneId] = interactState;
  }

  function interactNotice(id) {
    if (id === 'coffee') return '咖啡机 · 正在出咖啡';
    if (id === 'water') return '饮水机 · 接水中';
    if (id === 'screen') return interactState.screenLowered ? '投影幕 · 已降下' : '投影幕 · 已升起';
    return interactState.lightsOn ? '灯光 · 已打开' : '灯光 · 已关闭';
  }

  // 点击后的本地表现：灯 / 投影幕乐观应用（服务端拒绝时回滚），
  // 咖啡机 / 饮水机在联机时不本地播放，等服务端广播（含发给发起者）；
  // 单机模式 network.interact 返回 false，表现与以前一致。
  function playPulse(id) {
    if (id === 'coffee') features.coffee?.start();
    else if (id === 'water') features.water?.start();
  }

  function activate(id) {
    // 在线切换的 loading 窗口内不响应互动：服务端快照马上覆盖场景与状态，
    // 本地乐观切换只会闪一下再被校正。
    if (localInputBlocked({ switching: sceneSwitching })) return;
    if (id === 'elevator') {
      rideElevator();
      return;
    }
    const action = interactAction(id, sceneId);
    if (!action) return;
    const online = Boolean(network?.online);
    const response = localInteractResponse(id, { online });
    if (response.playPulse) playPulse(id);
    if (response.applyState) applyInteractState(nextInteractState(interactState, id));
    // 在线 pulse 的提示也等服务端广播，被限流拒绝时不会出现假提示。
    if (response.playPulse || response.applyState) notify(interactNotice(id));
    if (online) {
      // 先强制上报一次坐标：服务端按自己已知的 pose 判距离，
      // 避免 15Hz 位置同步的滞后把真实的 2m 内操作误判成过远。
      network.pose(position.x, position.z, avatar.body.rotation.y, true);
      network.interact(id, action);
    }
  }

  // 其他玩家（以及联机时自己）触发的互动：短时动画直接播放，
  // 灯 / 投影幕应用服务端状态。
  function onRemoteInteract(message) {
    if (!message || typeof message !== 'object') return;
    // 只处理当前场景的互动；跨场景的灯 / 咖啡机事件一律忽略。
    const messageScene = message.sceneId ?? 'office';
    if (messageScene !== sceneId) return;
    if (debug) {
      remoteInteracts.push({
        sceneId: messageScene,
        objectId: message.objectId,
        event: message.event ?? '',
        state: message.state ?? null,
        sessionId: message.sessionId ?? '',
      });
      if (remoteInteracts.length > 12) remoteInteracts.shift();
    }
    if (message.event === 'start') {
      const own = message.sessionId === network?.sessionId;
      if (message.objectId === 'coffee') {
        features.coffee?.start();
        notify(own ? '咖啡机 · 正在出咖啡' : '咖啡机 · 有人正在出咖啡');
      } else if (message.objectId === 'water') {
        features.water?.start();
        notify(own ? '饮水机 · 接水中' : '饮水机 · 有人接水中');
      }
      return;
    }
    if (message.state) applyInteractState(message.state, messageScene);
  }
  const direction = new THREE.Vector2();
  const forward = new THREE.Vector2();
  const motionKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowLeft', 'ArrowDown', 'ArrowRight']);
  const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
  const pointer = new THREE.Vector2();
  const worldPoint = new THREE.Vector3();
  const ray = new THREE.Raycaster();
  // Line-of-sight ray starts at the avatar's eye, not the camera: the follow
  // camera can sit on the far side of a partition and would otherwise block
  // every legit interaction through the wall behind the player.
  const sightRay = new THREE.Raycaster();
  const eyePoint = new THREE.Vector3();
  const sightDirection = new THREE.Vector3();

  network = connectOffice(name, {
    sceneId,
    onStatus(message) {
      if (roomStatus.textContent !== message) roomStatus.textContent = message;
      // 联机状态可能异步变化：随时刷新场景切换按钮的可用状态。
      updateSceneControls();
    },
    onJoin(player) {
      sceneSwitching = false;
      pendingSceneSwitch = null;
      // 服务端按 join options / 回落决定场景；不要无条件把玩家拉回办公室。
      const joinedScene = player.sceneId ?? 'office';
      if (joinedScene !== sceneId && scenes[joinedScene]) loadScene(joinedScene);
      route = [];
      pendingSeat = seated = awaitingSeat = null;
      marker.visible = false;
      ownColor = visitorColor(player.number);
      avatar.setColor(ownColor);
      position.set(player.x, 0, player.z);
      avatar.body.rotation.y = player.heading;
      if (following) updateFollowCamera();
      updateRoute();
      updateSceneControls();
    },
    onPeers(players) {
      const present = new Set();
      for (const [id, player] of players) {
        // 双保险：服务端广播全部玩家，客户端只渲染与当前场景一致的 peers。
        if ((player.sceneId ?? 'office') !== sceneId) continue;
        present.add(id);
        let peer = peers.get(id);
        if (!peer) {
          const color = visitorColor(player.number);
          const character = buildAvatar(world, { color, label: player.name });
          // 跨场景切换后坐标不连续：新 peer 直接吸附到服务端位置，不做阻尼。
          character.root.position.set(player.x, 0, player.z);
          character.body.rotation.y = player.heading;
          peer = { character, color, seatId: '', player };
          peers.set(id, peer);
        }
        peer.player = player;
      }
      for (const [id, peer] of peers) {
        if (present.has(id)) continue;
        peer.character.dispose();
        peers.delete(id);
      }
    },
    onSeatResult(result) {
      if (!awaitingSeat || (!result.disconnected && result.request !== awaitingSeat.request)) return;
      const request = awaitingSeat;
      awaitingSeat = null;
      if (result.accepted || result.disconnected) sit(request);
      else noticeUntil = performance.now() + 2300;
    },
    onInteract: onRemoteInteract,
    onInteractState(state, scene) {
      applyInteractState(state, scene);
    },
    // 服务端拒绝时把乐观更新回滚到权威状态；距离外操作不会影响其他玩家。
    onInteractResult(result) {
      if (!result || result.accepted !== false) return;
      // 切换场景后旧场景的拒绝结果不再影响当前画面。
      if (result.sceneId && result.sceneId !== sceneId) return;
      lastInteractResult = { ...result };
      if (result.state) applyInteractState(result.state, result.sceneId ?? sceneId);
      notify(result.reason === 'too-far' ? '互动未同步 · 距离过远'
        : result.reason === 'rate-limit' ? '互动未同步 · 操作太频繁'
          : '互动未同步 · 服务端拒绝');
    },
    // 服务端确认切换后重建场景；失败路径由 onSceneError 保持原场景。
    // loadScene 会先应用本地缓存的灯 / 投影幕，随后 multiplayer 调用
    // sync(joined.state) 用服务端快照覆盖——这个顺序是有意的。
    onSceneChange(message) {
      sceneSwitching = false;
      pendingSceneSwitch = null;
      if (message.sceneId && message.sceneId !== sceneId && scenes[message.sceneId]) {
        loadScene(message.sceneId);
      }
      // loadScene 先把角色放到场景 spawn；这里改用服务端确认的出生点与朝向。
      if (Number.isFinite(message.x) && Number.isFinite(message.z)) {
        position.set(message.x, 0, message.z);
        const heading = Number.isFinite(message.heading) ? message.heading : sceneDef.spawnYaw;
        avatar.body.rotation.y = heading;
        if (following) {
          yaw = heading;
          updateFollowCamera();
        }
      }
      route = [];
      pendingSeat = seated = awaitingSeat = null;
      marker.visible = false;
      pressed.clear();
      updateRoute();
      updateSceneControls();
    },
    onSceneError(message) {
      if (pendingSceneSwitch && message.request !== null && message.request !== pendingSceneSwitch.request) return;
      sceneSwitching = false;
      pendingSceneSwitch = null;
      notifyScene(sceneErrorMessage(message.reason));
    },
  });

  function updateRoute() {
    trail.visible = route.length > 0;
    if (!route.length) return;
    trail.geometry.dispose();
    trail.geometry = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(position.x, .047, position.z),
      ...route.map(([x, z]) => new THREE.Vector3(x, .047, z)),
    ]);
    trail.computeLineDistances();
  }

  function stand() {
    if (seated || awaitingSeat) network.stand();
    awaitingSeat = null;
    if (seated) {
      const [x, z] = seated.approach;
      position.set(x, 0, z);
      seated = null;
    }
    noticeUntil = 0;
  }

  function sit(target) {
    seated = target;
    position.set(target.seat.x, 0, target.seat.z);
    avatar.body.rotation.y = target.seat.facing === 1 ? 0 : Math.PI;
    if (following) yaw = avatar.body.rotation.y;
  }

  function goTo(point, seat = null) {
    // 统一下层门控：区域快捷入口、地面点击、座位寻路都从这里进入。
    if (localInputBlocked({ switching: sceneSwitching })) return false;
    if (seat && seated?.seat === seat) return true;
    const nextRoute = nav.findPath(seated?.approach ?? [position.x, position.z], point);
    if (!nextRoute.length) return false;
    stand();
    pressed.clear();
    route = nextRoute;
    pendingSeat = seat ? { seat, approach: point } : null;
    marker.position.set(point[0], .051, point[1]);
    marker.visible = true;
    markerUntil = Infinity;
    updateRoute();
    return true;
  }

  function sitAt(hit) {
    const seats = [...hit.object.userData.seats].sort((a, b) =>
      Math.hypot(a.x - hit.point.x, a.z - hit.point.z) - Math.hypot(b.x - hit.point.x, b.z - hit.point.z));
    const occupied = new Set([...peers.values()].map(({ player }) => player.seatId));
    for (const seat of seats) {
      if (occupied.has(seat.id)) continue;
      for (const approach of seatApproaches(seat)) {
        if (goTo(approach, seat)) return;
      }
    }
    if (seats.every(seat => occupied.has(seat.id))) noticeUntil = performance.now() + 2300;
  }

  window.addEventListener('keydown', event => {
    if (event.target instanceof HTMLInputElement) return;
    if (!motionKeys.has(event.code) || event.metaKey || event.ctrlKey || event.altKey) return;
    if (localInputBlocked({ switching: sceneSwitching })) return;
    event.preventDefault();
    stand();
    pressed.add(event.code);
    if (route.length) {
      route = [];
      pendingSeat = null;
      marker.visible = false;
      updateRoute();
    }
  });
  window.addEventListener('keyup', event => pressed.delete(event.code));
  window.addEventListener('blur', () => pressed.clear());

  let click = null;
  const canvas = renderer.domElement;
  function aim(event) {
    const rect = canvas.getBoundingClientRect();
    pointer.set((event.clientX - rect.left) / rect.width * 2 - 1, 1 - (event.clientY - rect.top) / rect.height * 2);
    ray.setFromCamera(pointer, following ? followCamera : camera);
    // Object interactions need proximity and a clear line of sight; seats stay
    // clickable from afar because clicking one walks the avatar over to it.
    const interaction = ray.intersectObjects(interactables, true)[0];
    let interactionHit = null;
    if (interaction) {
      const root = interactRoot(interaction.object);
      const center = centerOf(root);
      // 距离用共享中心点（与服务端同一份数据）；视线遮挡仍用几何中心。
      const spec = interactObjectsFor(sceneId)[interaction.object.userData.interact];
      const [centerX, centerZ] = spec?.center ?? [center.x, center.z];
      const near = Math.hypot(position.x - centerX, position.z - centerZ) <= maxInteractDistance;
      eyePoint.set(position.x, 1.45, position.z);
      sightDirection.set(center.x - eyePoint.x, Math.max(.5, center.y - eyePoint.y), center.z - eyePoint.z);
      const sightDistance = sightDirection.length();
      sightRay.set(eyePoint, sightDirection.normalize());
      sightRay.far = Math.max(0, sightDistance - .08);
      const blocked = crossesWall([position.x, position.z], [center.x, center.z])
        || Boolean(sightRay.intersectObjects(occluders, true)[0]);
      const action = interaction.object.userData.interact;
      if (near && !blocked) {
        interactionHit = { ...interaction, kind: 'interact', action, near: true };
      } else if (!near && action === 'elevator') {
        // 电梯是楼层切换入口，不是 interact 协议里的物件：远距也返回命中，
        // 由 activate('elevator') → rideElevator() 统一做 2m 判断并提示
        // 「请走近一些」，避免 pointerup 落到地面寻路走到电梯下方。
        // 近距但被墙挡住时仍不返回命中（rideElevator 只查距离，放行会穿墙切换）。
        interactionHit = { ...interaction, kind: 'interact', action, near: false };
      }
    }
    const seat = ray.intersectObjects(seatingTargets, true)[0];
    const seatHit = seat ? { ...seat, kind: 'seat' } : null;
    // Whichever is closer wins: a chair in front of a prop should seat, not interact.
    if (interactionHit && seatHit) return interactionHit.distance <= seatHit.distance ? interactionHit : seatHit;
    return interactionHit ?? seatHit;
  }

  function hideElevatorHint() {
    canvas.classList.remove('can-elevator');
    if (elevatorHint) elevatorHint.hidden = true;
  }

  canvas.addEventListener('pointerdown', event => {
    if (localInputBlocked({ switching: sceneSwitching })) return;
    hideElevatorHint();
    if (click) {
      click = null;
      return;
    }
    if (event.isPrimary && event.button === 0) {
      click = { id: event.pointerId, x: event.clientX, y: event.clientY, yaw, dragged: false };
      if (following) canvas.setPointerCapture(event.pointerId);
    }
  });
  canvas.addEventListener('pointermove', event => {
    if (localInputBlocked({ switching: sceneSwitching })) {
      click = null;
      canvas.classList.remove('can-sit');
      hideElevatorHint();
      return;
    }
    if (!click) {
      if (event.pointerType === 'mouse' && !event.buttons) {
        const hit = aim(event);
        // 远距电梯命中只用于点击后提示「请走近一些」，悬停光标与楼层提示
        // 仍只在 2m 内出现。
        const reachable = Boolean(hit) && hit.near !== false;
        canvas.classList.toggle('can-sit', reachable);
        const elevator = reachable && hit.kind === 'interact' && hit.action === 'elevator';
        canvas.classList.toggle('can-elevator', elevator);
        if (elevatorHint) {
          elevatorHint.hidden = !elevator;
          if (elevator) elevatorHint.textContent = `乘电梯去 ${elevators[sceneId]?.label ?? '目标楼层'}`;
        }
      }
      return;
    }
    if (event.pointerId !== click.id) return;
    const dx = event.clientX - click.x, dy = event.clientY - click.y;
    if (Math.hypot(dx, dy) > 6) click.dragged = true;
    if (following && click.dragged) {
      yaw = click.yaw - dx * .0045;
      updateFollowCamera();
    }
  });
  canvas.addEventListener('pointercancel', () => { click = null; hideElevatorHint(); });
  canvas.addEventListener('pointerleave', () => {
    canvas.classList.remove('can-sit');
    hideElevatorHint();
  });
  canvas.addEventListener('pointerup', event => {
    if (localInputBlocked({ switching: sceneSwitching })) {
      click = null;
      return;
    }
    if (!click || click.id !== event.pointerId) return;
    const dragged = click.dragged;
    click = null;
    hideElevatorHint();
    if (dragged) return;
    const hit = aim(event);
    if (hit) {
      if (hit.kind === 'interact') {
        activate(hit.action);
        return;
      }
      sitAt(hit);
      return;
    }
    if (ray.ray.intersectPlane(plane, worldPoint)) goTo([worldPoint.x, worldPoint.z]);
  });

  function resize() {
    const width = viewport.clientWidth, height = viewport.clientHeight;
    if (!width || !height) return;
    const ratio = width / height;
    const view = Math.max(16.2, 27 / ratio);
    Object.assign(camera, { left: -view * ratio / 2, right: view * ratio / 2, top: view / 2, bottom: -view / 2 });
    camera.updateProjectionMatrix();
    followCamera.aspect = ratio;
    // Keep the avatar in frame without narrowing the horizontal view on desktop.
    const verticalFov = THREE.MathUtils.radToDeg(2 * Math.atan(Math.tan(THREE.MathUtils.degToRad(39)) / ratio));
    followCamera.fov = THREE.MathUtils.clamp(verticalFov, 44, 99);
    followCamera.updateProjectionMatrix();
    renderer.setSize(width, height);
  }
  viewMode.addEventListener('click', () => {
    following = !following;
    viewMode.textContent = following ? '全景视角' : '近身视角';
    resetView();
  });
  reset.addEventListener('click', resetView);
  for (const [button, destination] of zoneJumps) {
    button?.addEventListener('click', () => {
      if (sceneId === 'office') goTo(destination.point);
    });
  }
  for (const id of sceneOrder) {
    sceneButtons[id]?.addEventListener('click', () => requestSceneSwitch(id));
  }
  new ResizeObserver(resize).observe(viewport);
  resize();
  resetView();

  function faceDirection(seconds) {
    const heading = Math.atan2(direction.x, direction.y);
    const delta = heading - avatar.body.rotation.y;
    const angle = Math.atan2(Math.sin(delta), Math.cos(delta));
    const maxTurn = seconds * 11;
    avatar.body.rotation.y += THREE.MathUtils.clamp(angle, -maxTurn, maxTurn);
    return Math.abs(angle) <= maxTurn;
  }

  function walk(seconds) {
    if (!seconds) return;
    // 双保险：切换窗口内即使还有残留按键 / 路线，也不再本地移动。
    if (localInputBlocked({ switching: sceneSwitching })) return;
    const step = seconds * 3.6;
    if (pressed.size) {
      const x = Number(pressed.has('KeyD') || pressed.has('ArrowRight')) - Number(pressed.has('KeyA') || pressed.has('ArrowLeft'));
      const z = Number(pressed.has('KeyW') || pressed.has('ArrowUp')) - Number(pressed.has('KeyS') || pressed.has('ArrowDown'));
      if (following) forward.set(Math.sin(yaw), Math.cos(yaw));
      else forward.set(0, -1);
      direction.set(forward.x * z - forward.y * x, forward.y * z + forward.x * x).normalize().multiplyScalar(step);
      if (!nav.canWalk(position.x + direction.x, position.z)) direction.x = 0;
      if (!nav.canWalk(position.x + direction.x, position.z + direction.y)) direction.y = 0;
      if (!direction.lengthSq() || !faceDirection(seconds)) return;
      position.x += direction.x;
      position.z += direction.y;
      return;
    }
    if (!route.length) return;
    const [x, z] = route[0];
    direction.set(x - position.x, z - position.z).clampLength(0, step);
    if (direction.lengthSq() > 1e-8 && !faceDirection(seconds)) return;
    position.x += direction.x;
    position.z += direction.y;
    if (Math.hypot(x - position.x, z - position.z) < .0001) {
      route.shift();
      updateRoute();
      if (!route.length) {
        markerUntil = performance.now() + 620;
        if (pendingSeat) {
          const target = pendingSeat;
          pendingSeat = null;
          if (network.online) {
            awaitingSeat = { ...target, request: ++seatRequest };
            network.pose(position.x, position.z, avatar.body.rotation.y, true);
            network.sit(target.seat.id, awaitingSeat.request);
          } else sit(target);
        }
      }
    } else {
      const vertices = trail.geometry.attributes.position;
      vertices.setXYZ(0, position.x, .047, position.z);
      vertices.needsUpdate = true;
    }
  }

  let last = 0;
  let autoAccum = 0;
  let debugFrames = 0, debugSince = 0;
  if (debug) {
    const liveBuffers = installBufferCounter(renderer);
    window.__f11buffers = () => liveBuffers.size;
    window.__f11debug = () => ({
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      buffers: liveBuffers.size,
      dpr: renderer.getPixelRatio(),
      lightsOn: lighting.lightsOn,
      hour: lighting.hour,
      screenLowered: features.projector?.lowered ?? false,
      coffeeActive: features.coffee?.active ?? false,
      coffeeStarts: features.coffee?.starts ?? 0,
      waterActive: features.water?.active ?? false,
      sceneId,
      floorLabel: sceneDef?.floorLabel ?? '',
      elevator: elevators[sceneId]?.target ?? null,
      sceneSwitching,
      position: [position.x, position.z],
      interact: { ...interactState },
      notice: { ...interactionNotice },
      seatNoticeUntil: noticeUntil,
      interactStates: Object.fromEntries(
        sceneOrder.map(id => [id, { ...sceneInteractStates[id] }]),
      ),
      peers: peers.size,
      lastInteractResult,
      remoteInteracts: [...remoteInteracts],
    });
    window.__f11setTime = setTime;
    // DEV-only：绕过鼠标射线直接触发互动，供双客户端脚本验证同步。
    window.__f11interact = id => { activate(id); return { ...interactState }; };
    // DEV-only：直接走点击寻路的同一入口，供脚本验证切换窗口内的输入门控。
    window.__f11goTo = (x, z) => goTo([x, z]);
    // DEV-only：电梯交互的真实入口（含 2m 距离检查与联机 switch-scene）。
    window.__f11rideElevator = () => { rideElevator(); return sceneId; };
    window.__f11elevatorCenter = () => {
      const feature = features.elevator;
      if (!feature) return null;
      const center = centerOf(feature.group);
      return [center.x, center.z];
    };
    // DEV-only：把跟随视角转向某个平面点，供脚本把电梯投影到屏幕坐标。
    window.__f11lookAt = (x, z) => {
      yaw = Math.atan2(x - position.x, z - position.z);
      updateFollowCamera();
      return yaw;
    };
    window.__f11world = () => {
      const geometries = new Set(), materials = new Set(), textures = new Set();
      world.traverse(object => {
        if (object.geometry) geometries.add(object.geometry);
        const list = object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : [];
        for (const material of list) {
          if (!material) continue;
          materials.add(material);
          for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
        }
      });
      return { geometries: geometries.size, materials: materials.size, textures: textures.size };
    };
    window.__f11textures = () => {
      const textures = new Set();
      scene.traverse(object => {
        const materials = object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : [];
        for (const material of materials) {
          for (const value of Object.values(material ?? {})) {
            if (value?.isTexture) textures.add(value.uuid);
          }
        }
      });
      const worldTextures = new Set();
      world.traverse(object => {
        const materials = object.material ? (Array.isArray(object.material) ? object.material : [object.material]) : [];
        for (const material of materials) {
          for (const value of Object.values(material ?? {})) {
            if (value?.isTexture) worldTextures.add(value.uuid);
          }
        }
      });
      if (scene.environment) textures.add(scene.environment.uuid);
      return { sceneTextures: textures.size, worldTextures: worldTextures.size, rendererTextures: renderer.info.memory.textures, shadow: Boolean(lighting.key.shadow.map) };
    };
    // DEV-only teleport for interaction/occlusion checks (no gameplay use).
    window.__f11teleport = (x, z) => {
      stand();
      route = [];
      pendingSeat = null;
      marker.visible = false;
      position.set(x, 0, z);
      if (following) updateFollowCamera();
      updateRoute();
      return [position.x, position.z];
    };
    window.__f11project = (x, y, z) => {
      const point = new THREE.Vector3(x, y, z).project(following ? followCamera : camera);
      const rect = canvas.getBoundingClientRect();
      return { x: rect.left + (point.x + 1) / 2 * rect.width, y: rect.top + (1 - point.y) / 2 * rect.height };
    };
    window.__f11aimAt = (x, y) => {
      const hit = aim({ clientX: x, clientY: y });
      const ground = ray.ray.intersectPlane(plane, worldPoint) ? [worldPoint.x, worldPoint.z] : null;
      return { hit: hit ? { kind: hit.kind, action: hit.action, near: hit.near ?? null, seats: hit.object.userData.seats?.map(seat => seat.id) } : null, ground };
    };
    window.__f11pointOf = id => {
      if (id === 'screen') return [-2.23, 2.63, -2.95];
      let point = null;
      scene.traverse(object => {
        if (point || object.userData.interact !== id) return;
        point = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()).toArray();
      });
      return point;
    };
  }
  renderer.setAnimationLoop(time => {
    const seconds = last ? Math.min((time - last) / 1000, .04) : 0;
    last = time;
    if (debug) {
      debugFrames++;
      if (time - debugSince > 1000) {
        window.__f11fps = Math.round(debugFrames * 1000 / (time - debugSince));
        debugFrames = 0;
        debugSince = time;
      }
    }
    // Auto time updates at ~6.7 Hz instead of every frame; the DOM label only
    // moves once per simulated minute.
    if (autoTime) {
      autoAccum += seconds;
      if (autoAccum >= .15) {
        setTime(lighting.hour + autoAccum * .5);
        autoAccum = 0;
      }
    } else autoAccum = 0;
    lighting.update(seconds);
    // 吊顶灯带材质随开关阻尼变化（1F / 2F 各有一份；常驻灯光不经过
    // registerInteriorGlow，避免切换场景时累积旧材质）。
    interiorGlowLevel = THREE.MathUtils.damp(interiorGlowLevel, interactState.lightsOn ? 1 : 0, 9, seconds);
    if (building?.userData?.interiorGlow) {
      const glow = building.userData.interiorGlow;
      glow.material.color.copy(glow.off).lerp(glow.on, interiorGlowLevel);
    }
    features.update(seconds);
    const x = position.x, z = position.z;
    walk(seconds);
    // position 是稳定的逻辑坐标；avatar 在切换场景时会重建，逐帧同步即可。
    avatar.root.position.set(position.x, 0, position.z);
    if (following) updateFollowCamera();
    else orbit.update();
    const distance = Math.hypot(x - position.x, z - position.z);
    poseAvatar(avatar, distance, seated?.seat, seconds);
    if (!seated && !awaitingSeat) network?.pose(position.x, position.z, avatar.body.rotation.y);
    for (const peer of peers.values()) {
      const { character, player } = peer;
      const current = character.root.position;
      const beforeX = current.x, beforeZ = current.z;
      if (peer.seatId !== player.seatId) {
        current.set(player.x, 0, player.z);
        peer.seatId = player.seatId;
      } else {
        current.x = THREE.MathUtils.damp(current.x, player.x, 16, seconds);
        current.z = THREE.MathUtils.damp(current.z, player.z, 16, seconds);
      }
      const angle = player.heading - character.body.rotation.y;
      character.body.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * Math.min(seconds * 16, 1);
      poseAvatar(character, Math.hypot(current.x - beforeX, current.z - beforeZ), currentSeatsById.get(peer.seatId), seconds);
    }

    if (marker.visible) {
      marker.visible = performance.now() < markerUntil;
      destinationRing.scale.setScalar(1 + Math.sin(time / 140) * .12);
    }
    const here = zoneLabelAtFor(sceneDef.zones, position.x, position.z);
    const now = performance.now();
    const message = now < noticeUntil ? '座位暂时不可用'
      : now < interactionNotice.until ? interactionNotice.text
      : seated ? '已坐下 · ' + seated.seat.label
      : awaitingSeat ? '正在确认座位'
      : pendingSeat ? '前往' + pendingSeat.seat.label
      : route.length ? '正在前往标记' : here;
    if (status.textContent !== message) status.textContent = message;
    map(position.x, position.z, ownColor, route, peers.values());
    renderer.render(scene, following ? followCamera : camera);
  });
}

function createMap(sceneDef) {
  const canvas = document.querySelector('#map');
  const context = canvas.getContext('2d');
  const backdrop = document.createElement('canvas');
  backdrop.width = canvas.width;
  backdrop.height = canvas.height;
  const ink = backdrop.getContext('2d');
  const zones = sceneDef.zones;

  // 按当前场景所有区域 floor 的包围盒等比缩放，切换场景时单独重建。
  const bounds = zones.reduce((box, zone) => {
    for (const [x, z] of zone.floor) {
      box.minX = Math.min(box.minX, x);
      box.maxX = Math.max(box.maxX, x);
      box.minZ = Math.min(box.minZ, z);
      box.maxZ = Math.max(box.maxZ, z);
    }
    return box;
  }, { minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity });
  const padding = 10;
  const scale = Math.min(
    (canvas.width - padding * 2) / (bounds.maxX - bounds.minX),
    (canvas.height - padding * 2) / (bounds.maxZ - bounds.minZ),
  );
  const offsetX = (canvas.width - (bounds.maxX - bounds.minX) * scale) / 2;
  const offsetZ = (canvas.height - (bounds.maxZ - bounds.minZ) * scale) / 2;
  const mx = x => offsetX + (x - bounds.minX) * scale;
  const mz = z => offsetZ + (z - bounds.minZ) * scale;

  function polygon(points, fill, stroke) {
    ink.beginPath();
    for (const [x, z] of points) ink.lineTo(mx(x), mz(z));
    ink.closePath();
    ink.fillStyle = fill;
    ink.fill();
    if (stroke) {
      ink.strokeStyle = stroke;
      ink.lineWidth = 2;
      ink.stroke();
    }
  }

  for (const zone of zones) polygon(zone.floor, zone.map.fill, zone.map.stroke);
  for (const zone of zones) {
    for (const area of zone.areas ?? []) {
      if (area.fill) polygon(area.polygon, area.fill);
    }
  }
  ink.strokeStyle = '#648b7d';
  ink.lineWidth = 2;
  for (const zone of zones) {
    for (const [[ax, az], [bx, bz]] of zone.walls ?? []) {
      ink.beginPath();
      ink.moveTo(mx(ax), mz(az));
      ink.lineTo(mx(bx), mz(bz));
      ink.stroke();
    }
  }
  for (const zone of zones) {
    for (const item of zone.mapFurniture ?? []) {
      ink.fillStyle = item.color ?? '#9c785c';
      ink.fillRect(mx(item.x) - item.width * scale / 2, mz(item.z) - item.depth * scale / 2,
        item.width * scale, item.depth * scale);
    }
  }

  return (x, z, ownColor, route, peers) => {
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(backdrop, 0, 0);
    if (route.length) {
      context.beginPath();
      context.moveTo(mx(x), mz(z));
      for (const [px, pz] of route) context.lineTo(mx(px), mz(pz));
      context.setLineDash([4, 4]);
      context.lineWidth = 2;
      context.strokeStyle = '#147d68';
      context.stroke();
      context.setLineDash([]);
    }
    for (const { character, color } of peers) {
      context.beginPath();
      context.arc(mx(character.root.position.x), mz(character.root.position.z), 5, 0, Math.PI * 2);
      context.fillStyle = color;
      context.fill();
    }
    context.beginPath();
    context.arc(mx(x), mz(z), 6, 0, Math.PI * 2);
    context.fillStyle = ownColor;
    context.fill();
    context.lineWidth = 2;
    context.strokeStyle = '#fffef7';
    context.stroke();
  };
}
