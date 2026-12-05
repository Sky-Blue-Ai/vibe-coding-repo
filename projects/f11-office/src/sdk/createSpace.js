import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import {
  elevators, isSceneId, sceneOrder, scenes, sceneThemes, seatApproaches, seatsIn,
  spaceConfig, tourWaypointsOf, zoneLabelAtFor,
} from '../layout.js';
import { sceneNavigations } from '../navigation.js';
import { buildAvatar, buildOffice, officeShared, poseAvatar } from '../office.js';
import { buildZones, zonesShared } from '../zones.js';
import { buildFloor2, floor2Shared } from '../floor2.js';
import { buildRoof, roofShared } from '../roof.js';
import { disposeScene } from '../dispose.js';
import { officeSceneSharedResources } from '../sceneResources.js';
import { connectOffice } from '../multiplayer.js';
import { localInputBlocked, sceneSwitchIntent } from '../sceneTransition.js';
import {
  defaultInteractStateFor, interactAction, interactObjectsFor, interactionRadius, interactRadiusOf,
  mergeInteractState, nextInteractState,
} from '../interact.js';
import {
  applyInteractState as applyInteractView, debugInteractState, localInteractResponse,
  syncSceneInteractState,
} from '../interactView.js';
import { periodName } from '../props.js';
import { addEveningLight } from '../finishes.js';
import { nameChangeCheck, teleportCheck } from '../roomRules.js';
import {
  applyAccentColor, applyTheme, captureThemeStyle, cloneTheme, resolveTheme, restoreThemeStyle,
} from '../builders/theme.js';
import '../style.css';

// 空容器时由 SDK 生成的覆盖层。id / class 与 index.html 的静态标记保持一致，
// 这样独立页面可以继续复用现有标记，而宿主只需给一个空容器。
const UI_TEMPLATE = `
  <div id="scene"></div>
  <div class="scene-status">
    <div class="brand-badge">
      <img id="brand-logo" class="brand-logo" alt="" hidden>
      <span id="brand-logo-text" class="brand-logo-text">VIBE</span>
      <span id="brand-name" class="brand-name">Vibe Coding</span>
    </div>
    <div class="location" role="status"><span class="location-dot"></span><span id="location">走廊入口</span></div>
    <div id="room-status" class="room-status" role="status">连接多人房间…</div>
  </div>
  <div class="side-tools">
    <div class="camera-tools" aria-label="视图控制">
      <button id="view-mode" type="button">全景视角</button>
      <button id="reset-camera" type="button">重置视角</button>
    </div>
    <div id="scene-tools" class="scene-tools" aria-label="场景切换"></div>
    <div id="zone-tools" class="zone-tools" aria-label="区域快捷入口"></div>
  </div>
  <p id="scene-notice" class="scene-notice" role="status" hidden></p>
  <p id="elevator-hint" class="elevator-hint" role="status" hidden></p>
  <div class="map-card">
    <div class="map-head">
      <span id="map-title" class="map-title">楼层小地图</span>
      <span id="floor-badge" class="floor-badge">1F</span>
    </div>
    <canvas id="map" width="340" height="210" aria-label="当前角色位置"></canvas>
  </div>
  <p id="error" class="error" hidden>当前浏览器无法启动 3D 视图。请在启用 WebGL 的浏览器中打开。</p>
`;

// destroy 时需要跳过所有场景的长期资源（模块级材质/几何体与缓存纹理）。
// 不能在模块加载时做快照：地签 / finishes 纹理会在首次构建时补登记。
function sharedResources() {
  return {
    materials: new Set([
      ...officeShared.materials, ...floor2Shared.materials,
      ...roofShared.materials, ...zonesShared.materials,
    ]),
    geometries: new Set([
      ...officeShared.geometries, ...floor2Shared.geometries,
      ...roofShared.geometries, ...zonesShared.geometries,
    ]),
    textures: new Set([
      ...officeShared.textures, ...floor2Shared.textures,
      ...roofShared.textures, ...zonesShared.textures,
    ]),
  };
}

const EVENT_NAMES = ['ready', 'join', 'peers', 'interact', 'sceneChange', 'status', 'error'];

export function createSpace(container, options = {}) {
  if (!container || container.nodeType !== 1) {
    throw new TypeError('createSpace(container, options): container 必须是 DOM 元素');
  }
  const {
    name: initialName = '访客', debug = import.meta.env.DEV, theme: themeOverride = null,
  } = options;
  // 宿主可运行时 setName；角色名字牌 / getState / 状态栏都读取这一份。
  let name = initialName;
  const root = container;
  // 独立页面沿用 index.html 的静态标记；嵌入式宿主可以只给一个空容器。
  // SDK 自己插入的节点单独记账：destroy 时只移除这些节点（以及自己加的
  // viewport class），宿主提供的静态标记保持不动。
  let insertedMarkup = [];
  let addedViewportClass = false;
  if (!root.querySelector('#scene')) {
    if (!root.classList.contains('viewport')) {
      root.classList.add('viewport');
      addedViewportClass = true;
    }
    const existing = new Set(root.children);
    root.insertAdjacentHTML('beforeend', UI_TEMPLATE);
    insertedMarkup = [...root.children].filter(child => !existing.has(child));
  }
  function removeInsertedMarkup() {
    for (const node of insertedMarkup) node.remove();
    insertedMarkup = [];
    if (addedViewportClass) {
      root.classList.remove('viewport');
      addedViewportClass = false;
    }
  }
  const byId = id => root.querySelector(`#${id}`);

  const viewport = byId('scene');
  const status = byId('location');
  const roomStatus = byId('room-status');
  const reset = byId('reset-camera');
  const viewMode = byId('view-mode');
  // 场景按钮完全由 sceneOrder（配置登记顺序）生成：新增场景只需要加 JSON
  // 并登记到 sceneSources，不再需要手写 index.html 按钮。
  const sceneTools = byId('scene-tools') ?? root.querySelector('.scene-tools');
  const zoneTools = byId('zone-tools') ?? root.querySelector('.zone-tools');
  const sceneButtons = {};
  // 兼容仍带静态按钮的旧宿主标记：先清空再按 sceneOrder 生成。
  sceneTools?.replaceChildren();
  for (const id of sceneOrder) {
    const button = document.createElement('button');
    button.type = 'button';
    button.id = `scene-${id}`;
    button.textContent = scenes[id].label;
    button.setAttribute('aria-pressed', 'false');
    sceneTools?.append(button);
    sceneButtons[id] = button;
  }
  // 区域快捷入口按当前场景的 destinations 动态重建；tour 面板的「下一站」与
  // 这些按钮共用 goTo（A* 寻路），不新增传送协议。
  let zoneJumpButtons = [];
  const sceneNotice = byId('scene-notice');
  const mapTitle = byId('map-title');
  const floorBadge = byId('floor-badge');
  const elevatorHint = byId('elevator-hint');
  const sceneStatusRoot = root.querySelector('.scene-status');
  const errorElement = byId('error');

  // ── 主题 token ──────────────────────────────────────────
  // 配置里的 space.theme 是默认值，宿主可用 options.theme 局部覆盖；
  // 运行期通过 setTheme(patch) 改 token，不重建场景、不刷新页面。
  const themeStyleSnapshot = captureThemeStyle(root);
  // 运行期 setTheme 的补丁按场景保留：切换场景时以目标场景 JSON 的
  // space.theme 为底，再叠加宿主此前的局部覆盖，避免一次切换丢掉品牌定制。
  let runtimeThemePatch = {
    brand: { ...(themeOverride?.brand ?? {}) },
    palette: { ...(themeOverride?.palette ?? {}) },
  };
  let currentTheme = resolveTheme(
    sceneThemes.office ?? spaceConfig.space.theme, themeOverride ?? {}, 'options.theme',
  );
  applyTheme(root, currentTheme);
  applyAccentColor(currentTheme.palette.accent);
  // 展位聚光灯灯束 / 灯环的强调色材质：切场景或 setTheme 时跟随 accent。
  const interactAccentMaterials = new Set();

  function mergeThemePatch(current, patch) {
    return {
      brand: { ...current.brand, ...(patch.brand ?? {}) },
      palette: { ...current.palette, ...(patch.palette ?? {}) },
    };
  }

  function applyAccentToSceneMaterials(theme) {
    for (const material of interactAccentMaterials) material.color.set(theme.palette.accent);
  }

  // 每个场景 JSON 自带 space.theme；切场景时同步状态栏品牌与 CSS token，
  // 让「换配置 = 新空间」连品牌名 / 主色一起变化。
  function applySceneTheme(id) {
    const next = resolveTheme(
      sceneThemes[id] ?? spaceConfig.space.theme, runtimeThemePatch, `sceneThemes.${id}`,
    );
    currentTheme = next;
    applyTheme(root, next);
    applyAccentColor(next.palette.accent);
    applyAccentToSceneMaterials(next);
    return next;
  }

  function commitTheme(patch = {}) {
    const next = resolveTheme(currentTheme, patch, 'setTheme');
    runtimeThemePatch = mergeThemePatch(runtimeThemePatch, patch);
    currentTheme = next;
    applyTheme(root, next);
    applyAccentColor(next.palette.accent);
    applyAccentToSceneMaterials(next);
    return next;
  }

  function getTheme() {
    return cloneTheme(currentTheme);
  }

  // ── 生命周期与事件 ──────────────────────────────────────
  let destroyed = false;
  let readyEmitted = false;
  let debugHooks = null;
  const handlers = new Map();
  const timers = new Set();
  const abort = new AbortController();
  const listen = (target, type, handler, options) => {
    target.addEventListener(type, handler, { ...options, signal: abort.signal });
  };
  const later = (handler, delay) => {
    const id = setTimeout(() => {
      timers.delete(id);
      if (!destroyed) handler();
    }, delay);
    timers.add(id);
    return id;
  };

  function on(type, handler) {
    if (typeof handler !== 'function') throw new TypeError(`on(${type}): handler 必须是函数`);
    if (destroyed) return () => {};
    if (!EVENT_NAMES.includes(type)) throw new TypeError(`未知事件：${type}`);
    if (!handlers.has(type)) handlers.set(type, new Set());
    handlers.get(type).add(handler);
    return () => off(type, handler);
  }
  function off(type, handler) {
    handlers.get(type)?.delete(handler);
  }
  // 事件只在实例存活期间派发；监听器抛错不影响渲染循环。
  function emit(type, payload) {
    if (destroyed) return;
    const listeners = handlers.get(type);
    if (!listeners?.size) return;
    for (const handler of [...listeners]) {
      try {
        handler(payload);
      } catch (error) {
        console.error(`[f11] ${type} 监听器异常`, error);
      }
    }
  }

  // 命令失败统一用带 code 的 Error reject；宿主既可以用 Promise.catch，
  // 也可以读取 error.code（invalid-name / bad-scene / not-walkable /
  // not-authorized / unknown-scene / same-scene / too-frequent / busy /
  // disconnected / destroyed）。
  function commandError(code, message = code) {
    const error = new Error(message);
    error.code = code;
    return error;
  }

  // 名字牌是 buildAvatar 里的 CanvasTexture。改名时原地重绘同一张 canvas，
  // 不重建整个角色（避免座位 / 相机 / 引用抖动）；peer 改名走同一条路径。
  function paintLabel(canvas, label) {
    const context = canvas.getContext('2d');
    if (!context) return;
    const width = canvas.width, height = canvas.height;
    context.clearRect(0, 0, width, height);
    context.fillStyle = '#f8f6e6';
    context.beginPath();
    context.roundRect(5, 6, width - 10, height - 12, 22);
    context.fill();
    const base = Math.round(height * .55);
    context.font = `700 ${base}px system-ui, sans-serif`;
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    context.fillStyle = '#17372d';
    const measured = context.measureText(label).width;
    const max = width - 52;
    if (measured > max) {
      context.font = `700 ${Math.floor(base * max / measured)}px system-ui, sans-serif`;
    }
    context.fillText(label, width / 2, height / 2);
  }

  function updateCharacterLabel(character, label) {
    let tag = null;
    character?.body?.traverse?.(object => {
      if (!tag && object.isMesh && typeof object.material?.map?.image?.getContext === 'function') {
        tag = object;
      }
    });
    // buildAvatar 只有名字牌带 canvas 纹理；没有（或名字为空）就跳过。
    if (!tag) return false;
    paintLabel(tag.material.map.image, label);
    tag.material.map.needsUpdate = true;
    return true;
  }

  function applyOwnName(nextName) {
    name = nextName;
    if (avatar) updateCharacterLabel(avatar, name);
  }

  function settleSwitch(ok, payload) {
    const deferred = switchDeferred;
    switchDeferred = null;
    if (!deferred) return;
    if (ok) deferred.resolve(payload);
    else deferred.reject(payload);
  }

  function settleName(ok, payload) {
    const deferred = pendingName;
    pendingName = null;
    if (!deferred) return;
    if (ok) deferred.resolve(payload);
    else deferred.reject(payload);
  }

  function settleTeleport(ok, payload) {
    const deferred = pendingTeleport;
    pendingTeleport = null;
    if (!deferred) return;
    if (ok) deferred.resolve(payload);
    else deferred.reject(payload);
  }

  // 单机 / 联机 ack 共用的传送落点：清掉寻路与座位，写入坐标并同步相机。
  function applyTeleportPosition(targetScene, x, z, heading) {
    if (targetScene !== sceneId && scenes[targetScene]) loadScene(targetScene);
    seated = null;
    awaitingSeat = null;
    pendingSeat = null;
    route = [];
    pressed.clear();
    marker.visible = false;
    markerUntil = 0;
    position.set(x, 0, z);
    if (Number.isFinite(heading)) {
      avatar.body.rotation.y = heading;
      if (following) yaw = heading;
    }
    if (following) updateFollowCamera();
    updateRoute();
    updateSceneControls();
  }

  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
  } catch (error) {
    if (errorElement) errorElement.hidden = false;
    if (roomStatus) roomStatus.textContent = '3D 视图不可用';
    for (const button of [reset, viewMode]) if (button) button.disabled = true;
    // 监听器在 createSpace 返回后才可能挂上：错误事件延后一个微任务派发。
    queueMicrotask(() => { if (!destroyed) emit('error', { code: 'webgl-unavailable', message: '3D 视图不可用', cause: error }); });
    return {
      on, off,
      destroy() {
        if (destroyed) return false;
        destroyed = true;
        abort.abort();
        handlers.clear();
        removeInsertedMarkup();
        return true;
      },
      getState: () => ({ sceneId: 'office', sceneLabel: '', self: null, peerCount: 0, onlineCount: 0, online: false, destroyed }),
      setName: () => Promise.reject(commandError('webgl-unavailable', '3D 视图不可用')),
      switchScene: () => Promise.reject(commandError('webgl-unavailable', '3D 视图不可用')),
      teleport: () => Promise.reject(commandError('webgl-unavailable', '3D 视图不可用')),
      // WebGL 不可用时 UI 主题仍可切换（3D 材质不存在，不影响返回形状）。
      setTheme(patch = {}) {
        if (destroyed) throw new Error('destroy 后不能 setTheme');
        commitTheme(patch);
        return getTheme();
      },
      getTheme,
    };
  }

// DEV-only：统计当前存活的 WebGL buffer。three 的 renderer.info 只暴露
// geometry/texture 数量，InstancedMesh 的 instance buffer 需要另外观察。
// 通过包装 context 原型的 createBuffer/deleteBuffer 实现，测试脚本即可用
// window.__f11Debug.buffers() 验证切换场景后没有泄漏。
// 按 context 分组并在 webglcontextlost 时移除，这样 createSpace → destroy
// 反复创建新 context 时，已销毁 context 的 buffer 不会被算进来。
function installBufferCounter(renderer) {
  const gl = renderer.getContext();
  const proto = Object.getPrototypeOf(gl);
  if (!proto.__f11LiveBuffers) {
    const byContext = new Map();
    const create = proto.createBuffer;
    const remove = proto.deleteBuffer;
    proto.createBuffer = function (...args) {
      const buffer = create.apply(this, args);
      byContext.get(this)?.add(buffer);
      return buffer;
    };
    proto.deleteBuffer = function (buffer) {
      byContext.get(this)?.delete(buffer);
      return remove.call(this, buffer);
    };
    Object.defineProperty(proto, '__f11LiveBuffers', { value: byContext, configurable: true });
  }
  const byContext = proto.__f11LiveBuffers;
  let live = byContext.get(gl);
  if (!live) {
    live = new Set();
    byContext.set(gl, live);
    try {
      gl.canvas.addEventListener('webglcontextlost', () => byContext.delete(gl), { once: true });
    } catch {
      // OffscreenCanvas 等没有 canvas 事件的环境：保留计数，不影响渲染。
    }
  }
  return live;
}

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
  viewport.append(vignette);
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
  // 单机时角色外套使用品牌 accent；联机 join 后换成访客身份色（光环仍用 accent）。
  let ownColor = currentTheme.palette.accent;
  let sceneId = 'office';
  // 常驻的 scene + 天空/灯光装置只创建一次；切换场景只重建 world 里的内容，
  // 避免每次切换都重新生成天空、环境贴图与阴影贴图。
  let scene = new THREE.Scene();
  const world = new THREE.Group();
  world.name = 'scene-world';
  scene.add(world);
  let lighting = addEveningLight(scene, { mobile });
  let sceneDef = null, nav = null;
  let building = null, decor = null, seatingTargets = [], interactables = [], features = noopFeatures;
  // 配置驱动的展位互动视觉（objectId → setter）。办公室 / 2F 的 lights / screen
  // 由 interactView.js 的 stateVisuals 处理；新展位场景在这里登记，不写死 id。
  let interactVisuals = new Map();
  // 导览站点来自 scene.tour.waypoints，UI 只维护当前索引。
  let tourStops = [], tourIndex = 0;
  let currentSeatsById = seatsIn(scenes.office.zones);
  let cameraBounds = [];
  let allWalls = [], interactableSet = new Set(), occluders = [];
  let map = () => {};
  let avatar = null, trail = null, marker = null, destinationRing = null;
  let currentHour = 18, interiorGlowLevel = 1;
  // 每个场景独立保存互动状态表（objectId → boolean）：联机时以服务端该场景
  // 的状态为准，单机时切换场景也不会把办公室的灯带到天台。
  // interactState 指向当前场景。
  const sceneInteractStates = Object.fromEntries(
    sceneOrder.map(id => [id, defaultInteractStateFor(id)]),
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
  // 宿主命令（setName / switchScene / teleport）的 Promise 在途状态。
  // request 与服务端 ack 对应；断线 / destroy 时统一 reject，避免悬挂。
  let commandRequest = 0;
  let pendingName = null;
  let pendingTeleport = null;
  let switchDeferred = null;
  const position = new THREE.Vector3();
  const pressed = new Set();
  const peers = new Map();
  const maxInteractDistance = interactionRadius;
  const interactionCenters = new WeakMap();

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
  // DEV 调试：最近一次场景释放结果 / 当前场景 features 的挂钩（createSpace 末尾赋值）。
  let lastDispose = null;

  const interactionHint = document.createElement('p');
  interactionHint.textContent = '物件互动仅本地';
  interactionHint.style.cssText = 'margin:1px 0 0;font-size:10px;line-height:1.4;color:#7b6a4c';
  sceneStatusRoot?.append(interactionHint);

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
    // 区域快捷入口按当前场景的 destinations 重建。联机切换 loading 期间禁用，
    // 避免在旧场景里走两步又被服务端快照重置。
    for (const button of zoneJumpButtons) button.disabled = sceneSwitching;
    updateTourControls();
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
    later(updateSceneControls, duration + 40);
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
  function requestSceneSwitch(target, deferred = null) {
    const intent = sceneSwitchIntent({
      online: Boolean(network?.online),
      currentSceneId: sceneId,
      targetSceneId: target,
      switching: sceneSwitching,
    });
    if (intent === 'busy' || intent === 'none') {
      // SDK 命令需要明确失败；UI 按钮保持原来的静默行为。
      // 同样走 settleSwitch 清理 switchDeferred，避免失败的命令把实例卡在 busy。
      if (deferred) {
        settleSwitch(false, commandError(intent === 'busy' ? 'busy' : 'same-scene',
          intent === 'busy' ? '场景切换正在进行中' : '已经在该场景'));
      }
      return;
    }
    if (intent === 'local') {
      // 单机模式：保持原有的本地切换，不经过服务端。
      // sceneChange 在 loadScene 完成（出生点 / 座位已就位）后同步派发。
      emitSceneChange(loadScene(target));
      const result = { sceneId, label: sceneDef?.label ?? sceneId };
      // 命令路径必须走 settleSwitch：它同时清空 switchDeferred，否则
      // embed.html 用 URL scene 参数触发的首次本地切换会留下悬挂 deferral，
      // 之后宿主再发 switchScene 一律误报 busy。
      if (deferred) settleSwitch(true, result);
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
      if (network?.online) {
        notifyScene('切换场景失败');
        if (deferred) settleSwitch(false, commandError('switch-failed', '切换场景失败'));
      } else {
        emitSceneChange(loadScene(target));
        if (deferred) settleSwitch(true, { sceneId, label: sceneDef?.label ?? sceneId });
      }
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
    const previousSceneId = sceneDef?.id ?? null;
    const previousShared = worldShared;
    sceneId = id;
    sceneDef = scenes[id];
    nav = sceneNavigations[id];
    // 每个场景 JSON 的 space.theme 在切换时生效（品牌名 / logo / accent）。
    applySceneTheme(id);
    // 单机角色的外套跟随当前空间主色；联机时保持服务端分配的访客身份色。
    if (!network?.online) ownColor = currentTheme.palette.accent;
    // 切到目标场景自己的互动状态，而不是沿用办公室的灯 / 投影幕。
    interactState = sceneInteractStates[id]
      ?? (sceneInteractStates[id] = defaultInteractStateFor(id));
    if (world.children.length) {
      // 只释放上一个场景的世界对象；天空/灯光装置常驻，不随切换重建。
      // worldShared 是上一个场景的长期资源清单，缓存纹理/模块级材质会被跳过。
      const disposed = disposeScene(world, previousShared);
      if (debug) lastDispose = disposed;
      world.clear();
      peers.clear();
    }
    route = [];
    pendingSeat = seated = awaitingSeat = null;
    markerUntil = 0; seatRequest = 0; noticeUntil = 0;
    interactionNotice = { text: '', until: 0 };
    pressed.clear();
    if (elevatorHint) elevatorHint.hidden = true;

    // 场景构建完全由配置的 build 决定：新增一个 build:'zones' 的纯 JSON
    // 场景不需要再往这里加 id 分支。
    interactVisuals = new Map();
    // 上一个场景的展位灯材质会随 disposeScene 释放；同时断开展位材质引用表。
    interactAccentMaterials.clear();
    const build = sceneDef.build;
    if (build === 'office') {
      const office = buildOffice(world);
      building = office.building;
      decor = office.decor;
      seatingTargets = office.seatingTargets;
      interactables = office.interactables;
      features = office.features;
      const zoneLayer = buildZones(world, sceneDef.zones);
      seatingTargets.push(...zoneLayer.seatingTargets);
      // 新增区域的隔断随主建筑一起在远景模式隐藏，家具和地签保留。
      building.add(zoneLayer.building);
      lighting.setCity(building.userData.city);
    } else if (build === 'floor2') {
      const floor2 = buildFloor2(world);
      building = floor2.building;
      decor = floor2.decor;
      seatingTargets = floor2.seatingTargets;
      interactables = floor2.interactables;
      features = floor2.features;
      lighting.setCity(floor2.city);
    } else if (build === 'roof') {
      const roof = buildRoof(world);
      building = roof.building;
      decor = roof.decor;
      seatingTargets = roof.seatingTargets;
      interactables = roof.interactables;
      features = roof.features;
      lighting.setCity(roof.city);
    } else if (build === 'zones') {
      // 纯 zones 场景（展厅）：家具 / 隔断 / 座位全部来自 JSON；互动点按
      // zones[].interactables 生成可点击代理与聚光灯视觉。
      const zoneLayer = buildZones(world, sceneDef.zones);
      building = zoneLayer.building;
      decor = zoneLayer.furniture;
      seatingTargets = zoneLayer.seatingTargets;
      const zoneInteracts = buildZoneInteractables(world, sceneDef);
      interactables = zoneInteracts.objects;
      interactVisuals = zoneInteracts.visuals;
      features = noopFeatures;
    } else {
      throw new Error(`场景 ${id} 使用未知 build ${JSON.stringify(build)}`);
    }

    // 构建完成后再快照长期资源：zones builder 会在 buildZones 期间把家具材质
    // 与文字贴图登记进 zonesShared，过早快照会漏掉它们，切场景时 disposeScene
    // 就会释放仍在缓存复用的资源。
    worldShared = build === 'office'
      ? officeSceneSharedResources()
      : build === 'floor2' ? floor2Shared
        : build === 'roof' ? roofShared : zonesShared;

    // 场景重建后无条件恢复本地缓存状态：单机切走再切回时视觉已随场景销毁，
    // 不能靠 toggle 推断旧状态。syncSceneInteractState 只处理状态表里实际
    // 存在的物件，天台（没有物件）调用它是安全的。
    // 联机时这是有意顺序：先用本地缓存立即恢复，随后 multiplayer 的
    // scene-changed -> sync 会用服务端快照覆盖，避免切换窗口内闪回默认状态。
    syncSceneInteractState(interactState, { lighting, features });
    // 展位聚光灯等配置驱动视觉没有进 interactView 的固定注册表，场景重建后
    // 在这里按当前状态表无条件对齐（切走再切回不会丢开关状态）。
    syncInteractVisuals();
    interiorGlowLevel = (interactState.lights ?? true) ? 1 : 0;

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

    avatar = buildAvatar(world, {
      color: ownColor, accent: currentTheme.palette.accent, label: name,
    });
    position.set(sceneDef.spawn[0], 0, sceneDef.spawn[1]);
    avatar.root.position.copy(position);
    yaw = sceneDef.spawnYaw;
    avatar.body.rotation.y = yaw;

    trail = new THREE.Line(new THREE.BufferGeometry(), new THREE.LineDashedMaterial({ color: currentTheme.palette.accent, dashSize: .18, gapSize: .15 }));
    trail.visible = false;
    trail.frustumCulled = false;
    world.add(trail);
    marker = new THREE.Group();
    destinationRing = new THREE.Mesh(new THREE.RingGeometry(.35, .44, 40),
      new THREE.MeshBasicMaterial({ color: currentTheme.palette.accent, side: THREE.DoubleSide }));
    const markerCenter = new THREE.Mesh(new THREE.CircleGeometry(.10, 20),
      new THREE.MeshBasicMaterial({ color: currentTheme.palette.accent, side: THREE.DoubleSide }));
    marker.add(destinationRing, markerCenter);
    marker.rotation.x = -Math.PI / 2;
    marker.visible = false;
    world.add(marker);

    buildZoneTools(sceneDef);
    updateTour(sceneDef);
    map = createMap(sceneDef, byId('map'));
    resetView();
    updateRoute();
    updateSceneControls();
    return previousSceneId;
  }

  // sceneChange 由调用方在最终状态就位后派发，而不是在 loadScene 内部：
  // 联机 ack 会先用服务端出生点 / 座位重置覆盖 spawn，宿主在回调里
  // getState() 看到的应是这份权威快照。previousSceneId 为 null 表示首次加载。
  function emitSceneChange(previousSceneId) {
    if (!previousSceneId || previousSceneId === sceneId) return;
    emit('sceneChange', { sceneId, label: sceneDef?.label ?? sceneId });
  }

  // ── 配置驱动的展位互动（build: 'zones'） ─────────────────
  // JSON 只声明 center / kind / label / radius；这里生成可点击代理 + 灯束 / 灯环，
  // 视觉开关由 interactState 驱动。没有写死任何展位 id，新增展位仍是纯配置。
  function buildZoneInteractables(sceneRoot, scene) {
    interactAccentMaterials.clear();
    const group = new THREE.Group();
    group.name = 'zone-interactables';
    sceneRoot.add(group);
    const objects = [];
    const visuals = new Map();
    const beamGeometry = new THREE.CylinderGeometry(.16, 1.0, 2.0, 20, 1, true);
    const ringGeometry = new THREE.RingGeometry(.34, .88, 36);
    const coreGeometry = new THREE.CylinderGeometry(.2, .2, .1, 16);
    const proxyGeometry = new THREE.BoxGeometry(1.4, 1.6, .55);
    const proxyMaterial = new THREE.MeshBasicMaterial({
      transparent: true, opacity: 0, depthWrite: false, colorWrite: false,
    });

    for (const zone of scene.zones ?? []) {
      for (const spec of zone.interactables ?? []) {
        if (!spec?.center) continue;
        const [cx, cz] = spec.center;
        const root = new THREE.Group();
        root.position.set(cx, 0, cz);
        group.add(root);

        const beamMaterial = new THREE.MeshBasicMaterial({
          color: currentTheme.palette.accent, transparent: true, opacity: .18,
          blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
          side: THREE.DoubleSide,
        });
        const ringMaterial = new THREE.MeshBasicMaterial({
          color: currentTheme.palette.accent, transparent: true, opacity: .32,
          blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false,
          side: THREE.DoubleSide,
        });
        const coreMaterial = new THREE.MeshBasicMaterial({
          color: currentTheme.palette.accent, toneMapped: false,
        });
        interactAccentMaterials.add(beamMaterial);
        interactAccentMaterials.add(ringMaterial);
        interactAccentMaterials.add(coreMaterial);

        // 不可见的点击代理：覆盖展位台面前方。opacity 0 但保留几何，raycast
        // 与其它家具一样命中；玩家用鼠标看到的仍是灯束 / 灯环。
        const proxy = new THREE.Mesh(proxyGeometry, proxyMaterial);
        proxy.position.set(0, 1.1, 0);
        proxy.userData.interact = spec.id;
        root.add(proxy);

        const beam = new THREE.Mesh(beamGeometry, beamMaterial);
        beam.position.set(0, 2.2, 0);
        beam.userData.interact = spec.id;
        root.add(beam);

        const ring = new THREE.Mesh(ringGeometry, ringMaterial);
        ring.rotation.x = -Math.PI / 2;
        ring.position.y = .03;
        ring.userData.interact = spec.id;
        root.add(ring);

        const core = new THREE.Mesh(coreGeometry, coreMaterial);
        core.position.set(0, 3.02, 0);
        core.userData.interact = spec.id;
        root.add(core);

        const set = on => {
          beam.visible = on;
          core.visible = on;
          // 灯灭时保留一圈很淡的地面提示，仍能看出这里可以互动。
          ring.visible = true;
          ringMaterial.opacity = on ? .32 : .07;
        };
        const initial = spec.kind === 'state' ? spec.initial === true : true;
        set(initial);
        visuals.set(spec.id, { set });
        objects.push(root);
      }
    }
    return { objects, visuals };
  }

  // 场景重建 / 状态表变化后，把配置驱动的展位视觉对齐到权威状态。
  function syncInteractVisuals() {
    for (const [objectId, visual] of interactVisuals) {
      const value = interactState[objectId];
      if (typeof value === 'boolean') visual.set(value);
    }
  }

  // 区域快捷入口：当前场景 destinations 的前三个非入口站点，复用 A* goTo。
  function buildZoneTools(scene) {
    zoneJumpButtons = [];
    if (!zoneTools) return;
    zoneTools.replaceChildren();
    const spawn = scene?.spawn ?? [0, 0];
    const entries = Object.entries(scene?.destinations ?? {})
      .filter(([id]) => id !== 'entry')
      // 最近的目的地优先，保持原有「去接待区 / 去茶水间」的快捷入口习惯。
      .sort(([, one], [, two]) => Math.hypot(one.point[0] - spawn[0], one.point[1] - spawn[1])
        - Math.hypot(two.point[0] - spawn[0], two.point[1] - spawn[1]))
      .slice(0, 3);
    for (const [id, destination] of entries) {
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.destination = id;
      button.textContent = `去${String(destination.label).split(' · ')[0]}`;
      // 按钮随场景重建被丢弃；直接挂原生监听，节点回收时监听一起回收。
      button.addEventListener('click', () => {
        if (goTo(destination.point)) setTourStopByDestination(id);
      });
      zoneTools.append(button);
      zoneJumpButtons.push(button);
    }
  }

  // 导览 UI：站点列表来自 scene.tour.waypoints，按钮只推进索引并复用 goTo。
  function updateTour(scene) {
    tourStops = tourWaypointsOf(scene);
    const spawn = scene?.spawn;
    const entryIndex = tourStops.findIndex(stop => spawn
      && stop.point[0] === spawn[0] && stop.point[1] === spawn[1]);
    tourIndex = entryIndex >= 0 ? entryIndex : 0;
    updateTourControls();
  }

  function updateTourControls() {
    if (!tourPanel) return;
    if (!tourStops.length) {
      tourPanel.hidden = true;
      return;
    }
    tourPanel.hidden = false;
    const stop = tourStops[tourIndex];
    tourLabel.textContent = `导览 ${tourIndex + 1}/${tourStops.length} · ${stop.label}`;
    tourPrev.disabled = sceneSwitching || tourStops.length < 2;
    tourNext.disabled = sceneSwitching;
  }

  function setTourStopByDestination(destinationId) {
    const index = tourStops.findIndex(stop => stop.id === destinationId);
    if (index >= 0) tourIndex = index;
    updateTourControls();
  }

  function moveTour(delta) {
    if (!tourStops.length) return;
    const previous = tourIndex;
    tourIndex = (tourIndex + delta + tourStops.length) % tourStops.length;
    if (!goTo(tourStops[tourIndex].point)) {
      tourIndex = previous;
      notify('该导览点暂不可达');
    }
    updateTourControls();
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
    listen(button, 'click', () => {
      setAuto(false);
      setTime(hour);
    });
    presets.append(button);
  }
  listen(autoButton, 'click', () => setAuto(!autoTime));
  listen(timeSlider, 'input', () => {
    setAuto(false);
    setTime(Number(timeSlider.value));
  });
  timePanel.append(timeHead, timeSlider, presets);
  viewport.append(timePanel);

  // 导览条：固定在左下时间面板上方（移动端同样不遮挡地图与操作区）。
  const tourPanel = document.createElement('div');
  tourPanel.className = 'tour-panel';
  tourPanel.setAttribute('aria-label', '展厅导览');
  tourPanel.hidden = true;
  const tourLabel = document.createElement('span');
  tourLabel.className = 'tour-label';
  const tourPrev = document.createElement('button');
  tourPrev.type = 'button';
  tourPrev.id = 'tour-prev';
  tourPrev.textContent = '上一站';
  const tourNext = document.createElement('button');
  tourNext.type = 'button';
  tourNext.id = 'tour-next';
  tourNext.textContent = '下一站';
  tourPanel.append(tourLabel, tourPrev, tourNext);
  viewport.append(tourPanel);
  listen(tourPrev, 'click', () => moveTour(-1));
  listen(tourNext, 'click', () => moveTour(1));

  setTime(18);
  loadScene('office');

  function notify(text) {
    interactionNotice = { text, until: performance.now() + 1900 };
  }

  // 把状态表写到当前场景的视觉对象上；状态相同则不重复触发动画。
  // state 属于 scene（默认当前场景）：非当前场景只更新缓存，不影响当前画面。
  // mergeInteractState 只接受该场景声明过的 state 物件，未知键会被忽略。
  // 纯逻辑与环境无关，见 interactView.js 的单测。
  function applyInteractState(state, scene = sceneId) {
    if (!state) return;
    const previous = sceneInteractStates[scene] ?? defaultInteractStateFor(scene);
    const merged = mergeInteractState(previous, state, scene);
    sceneInteractStates[scene] = merged;
    if (scene !== sceneId) return;
    const before = interactState;
    interactState = applyInteractView(interactState, merged, { lighting, features });
    // 配置驱动的展位灯不在 interactView 的固定注册表里，按实际变化的键更新。
    for (const [objectId, value] of Object.entries(interactState)) {
      if (value !== before[objectId]) interactVisuals.get(objectId)?.set(value);
    }
    sceneInteractStates[sceneId] = interactState;
  }

  // DEV 调试用投影：状态表 + 旧版 lightsOn / screenLowered 别名（deprecated）。
  // 别名只在场景配置真的声明了 lights / screen 时输出；天台没有 state 物件，
  // 投影结果就是空表 `{}`，不会用默认值假装成「实际状态」。状态表本身仍是
  // 唯一权威数据，新脚本应直接读 interact.lights / interact.screen。
  function interactStateForDebug(scene) {
    const state = sceneInteractStates[scene] ?? defaultInteractStateFor(scene);
    return debugInteractState(state);
  }

  function interactNotice(id) {
    if (id === 'coffee') return '咖啡机 · 正在出咖啡';
    if (id === 'water') return '饮水机 · 接水中';
    const object = interactObjectsFor(sceneId)[id];
    const on = interactState[id] === true;
    if (id === 'screen') return on ? '投影幕 · 已降下' : '投影幕 · 已升起';
    if (id === 'lights') return on ? '灯光 · 已打开' : '灯光 · 已关闭';
    return `${object?.label ?? id} · ${on ? '已开启' : '已关闭'}`;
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
    const response = localInteractResponse(id, { online, sceneId });
    if (response.playPulse) playPulse(id);
    if (response.applyState) applyInteractState(nextInteractState(interactState, id));
    // 在线 pulse 的提示也等服务端广播，被限流拒绝时不会出现假提示。
    if (response.playPulse || response.applyState) notify(interactNotice(id));
    if (online) {
      // 先强制上报一次坐标：服务端按自己已知的 pose 判距离，
      // 避免 15Hz 位置同步的滞后把真实的 2m 内操作误判成过远。
      network.pose(position.x, position.z, avatar.body.rotation.y, true);
      network.interact(id, action);
    } else {
      // 单机互动没有服务端回显，这里直接派发一次；在线时统一等 interact 广播，
      // 避免发起者收到两条（本地乐观 + 服务端回显）。
      emit('interact', {
        sceneId,
        objectId: id,
        event: action,
        action,
        state: { ...interactState },
        sessionId: network?.sessionId ?? '',
        self: true,
      });
    }
  }

  // 其他玩家（以及联机时自己）触发的互动：短时动画直接播放，
  // 灯 / 投影幕应用服务端状态。
  function onRemoteInteract(message) {
    if (destroyed || !message || typeof message !== 'object') return;
    // 只处理当前场景的互动；跨场景的灯 / 咖啡机事件一律忽略。
    const messageScene = message.sceneId ?? 'office';
    if (messageScene !== sceneId) return;
    const own = message.sessionId === network?.sessionId;
    // 单机与联机使用同一套动作语义：event / action 都是实际动作值
    // （state 类物件为 toggle，一次性物件为 start）。广播里的 event 只是
    // 传输类型（'start' / 缺省），不能直接当作动作暴露给宿主。
    const action = typeof message.action === 'string' && message.action
      ? message.action
      : message.event === 'start'
        ? 'start'
        : interactAction(message.objectId, messageScene);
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
    if (action === 'start') {
      if (message.objectId === 'coffee') {
        features.coffee?.start();
        notify(own ? '咖啡机 · 正在出咖啡' : '咖啡机 · 有人正在出咖啡');
      } else if (message.objectId === 'water') {
        features.water?.start();
        notify(own ? '饮水机 · 接水中' : '饮水机 · 有人接水中');
      }
      emit('interact', {
        sceneId: messageScene,
        objectId: message.objectId,
        event: action,
        action,
        state: { ...interactState },
        sessionId: message.sessionId ?? '',
        self: own,
      });
      return;
    }
    if (message.state) {
      applyInteractState(message.state, messageScene);
      // 其他人的 state 变更也刷新一句提示，避免状态栏停留在自己上一次操作。
      notify(interactNotice(message.objectId));
    }
    emit('interact', {
      sceneId: messageScene,
      objectId: message.objectId,
      event: action,
      action,
      state: { ...interactState },
      sessionId: message.sessionId ?? '',
      self: own,
    });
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

  // status / peers 事件按变化去重；初始文案已在静态标记里，避免重复派发。
  let lastStatusText = roomStatus?.textContent ?? '';
  let lastPeersKey = null;

  network = connectOffice(name, {
    sceneId,
    onStatus(message) {
      if (destroyed) return;
      if (roomStatus && roomStatus.textContent !== message) roomStatus.textContent = message;
      // 只在文案真正变化时派发，避免 15Hz 的 sync 反复触发宿主监听器。
      if (message !== lastStatusText) {
        lastStatusText = message;
        emit('status', { text: message, online: Boolean(network?.online) });
      }
      // 联机状态可能异步变化：随时刷新场景切换按钮的可用状态。
      updateSceneControls();
    },
    onJoin(player) {
      if (destroyed) return;
      sceneSwitching = false;
      pendingSceneSwitch = null;
      // 服务端按 join options / 回落决定场景；不要无条件把玩家拉回办公室。
      const joinedScene = player.sceneId ?? 'office';
      const previousSceneId = joinedScene !== sceneId && scenes[joinedScene]
        ? loadScene(joinedScene)
        : null;
      route = [];
      pendingSeat = seated = awaitingSeat = null;
      marker.visible = false;
      ownColor = visitorColor(player.number);
      avatar.setColor(ownColor, currentTheme.palette.accent);
      position.set(player.x, 0, player.z);
      avatar.body.rotation.y = player.heading;
      if (following) updateFollowCamera();
      updateRoute();
      updateSceneControls();
      emit('join', {
        sessionId: network?.sessionId ?? '',
        name: player.name,
        number: player.number,
        color: ownColor,
        sceneId: joinedScene,
        x: player.x,
        z: player.z,
        heading: player.heading,
      });
      // 服务端出生点已应用后再派发；宿主回调里的 getState 是最终位置。
      emitSceneChange(previousSceneId);
    },
    onPeers(players) {
      if (destroyed) return;
      const present = new Set();
      for (const [id, player] of players) {
        // 双保险：服务端广播全部玩家，客户端只渲染与当前场景一致的 peers。
        if ((player.sceneId ?? 'office') !== sceneId) continue;
        present.add(id);
        let peer = peers.get(id);
        if (!peer) {
          const color = visitorColor(player.number);
          const character = buildAvatar(world, { color, accent: currentTheme.palette.accent, label: player.name });
          // 跨场景切换后坐标不连续：新 peer 直接吸附到服务端位置，不做阻尼。
          character.root.position.set(player.x, 0, player.z);
          character.body.rotation.y = player.heading;
          peer = { character, color, seatId: '', player };
          peers.set(id, peer);
        } else if (peer.player?.name !== player.name) {
          // 同房间改名：服务端 schema 会推新 name，这里原地重绘名字牌。
          updateCharacterLabel(peer.character, player.name);
        }
        peer.player = player;
      }
      for (const [id, peer] of peers) {
        if (present.has(id)) continue;
        peer.character.dispose();
        peers.delete(id);
      }
      // 在线列表或座位变化才派发；位置 / 朝向的 15Hz 更新不算列表变化。
      // 去重键包含 seatId：peer 坐下 / 站起时宿主的在线名单（座位字段）也要刷新。
      const key = `${sceneId}|${[...players]
        .map(([id, player]) => `${id}:${player.name}:${player.seatId ?? ''}`)
        .sort().join('|')}`;
      if (key !== lastPeersKey) {
        lastPeersKey = key;
        emit('peers', {
          sceneId,
          peers: [...players].map(([id, player]) => ({
            id,
            name: player.name,
            number: player.number,
            color: visitorColor(player.number),
            sceneId: player.sceneId ?? 'office',
            x: player.x,
            z: player.z,
            heading: player.heading,
            seatId: player.seatId ?? '',
          })),
        });
      }
    },
    onSeatResult(result) {
      if (destroyed) return;
      if (!awaitingSeat || (!result.disconnected && result.request !== awaitingSeat.request)) return;
      const request = awaitingSeat;
      awaitingSeat = null;
      if (result.accepted || result.disconnected) sit(request);
      else noticeUntil = performance.now() + 2300;
    },
    onInteract: onRemoteInteract,
    onInteractState(state, scene) {
      if (destroyed) return;
      applyInteractState(state, scene);
    },
    // 服务端拒绝时把乐观更新回滚到权威状态；距离外操作不会影响其他玩家。
    onInteractResult(result) {
      if (destroyed || !result || result.accepted !== false) return;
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
      if (destroyed) return;
      sceneSwitching = false;
      pendingSceneSwitch = null;
      const previousSceneId = message.sceneId && message.sceneId !== sceneId && scenes[message.sceneId]
        ? loadScene(message.sceneId)
        : null;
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
      // 服务端 ack 的出生点 / 座位已经被应用：此时宿主 getState() 看到的是权威快照。
      emitSceneChange(previousSceneId);
      settleSwitch(true, { sceneId, label: sceneDef?.label ?? sceneId });
    },
    onSceneError(message) {
      if (destroyed) return;
      if (pendingSceneSwitch && message.request !== null && message.request !== pendingSceneSwitch.request) return;
      sceneSwitching = false;
      pendingSceneSwitch = null;
      const text = sceneErrorMessage(message.reason);
      notifyScene(text);
      emit('error', { code: 'scene-switch', reason: message.reason ?? 'unknown', message: text });
      settleSwitch(false, commandError(message.reason ?? 'scene-switch', text));
    },
    onNameChanged(message) {
      if (destroyed) return;
      if (message?.disconnected) {
        settleName(false, commandError('disconnected', '连接已断开'));
        return;
      }
      // 其他玩家的改名由 schema 同步经 onPeers 更新名字牌；这里只处理自己的 ack。
      if (message?.sessionId !== network?.sessionId || !pendingName) return;
      if (pendingName.request !== null && message.request !== null
        && message.request !== pendingName.request) return;
      if (message.ok) {
        applyOwnName(message.name);
        settleName(true, message.name);
      } else {
        settleName(false, commandError(message.reason ?? 'invalid-name', '名字无效'));
      }
    },
    onTeleportResult(message) {
      if (destroyed) return;
      if (message?.disconnected) {
        settleTeleport(false, commandError('disconnected', '连接已断开'));
        return;
      }
      if (message?.sessionId !== network?.sessionId || !pendingTeleport) return;
      if (pendingTeleport.request !== null && message.request !== null
        && message.request !== pendingTeleport.request) return;
      if (!message.ok) {
        settleTeleport(false, commandError(message.reason ?? 'not-authorized', '传送被拒绝'));
        return;
      }
      // ack 是权威落点：跨场景时重建场景，再写入服务端坐标。
      applyTeleportPosition(message.sceneId, message.x, message.z, message.heading);
      settleTeleport(true, {
        sceneId: message.sceneId, x: message.x, z: message.z, heading: message.heading,
      });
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

  listen(window, 'keydown', event => {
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
  listen(window, 'keyup', event => pressed.delete(event.code));
  listen(window, 'blur', () => pressed.clear());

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
      // 配置里显式给出的单物件 radius 优先（服务端 validateInteract 用同一规则）；
      // 电梯不在 interact JSON 里，仍沿用全局 2m。
      const near = Math.hypot(position.x - centerX, position.z - centerZ)
        <= interactRadiusOf(spec, maxInteractDistance);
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

  listen(canvas, 'pointerdown', event => {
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
  listen(canvas, 'pointermove', event => {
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
  listen(canvas, 'pointercancel', () => { click = null; hideElevatorHint(); });
  listen(canvas, 'pointerleave', () => {
    canvas.classList.remove('can-sit');
    hideElevatorHint();
  });
  listen(canvas, 'pointerup', event => {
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
  listen(viewMode, 'click', () => {
    following = !following;
    viewMode.textContent = following ? '全景视角' : '近身视角';
    resetView();
  });
  listen(reset, 'click', resetView);
  for (const id of sceneOrder) {
    if (sceneButtons[id]) listen(sceneButtons[id], 'click', () => requestSceneSwitch(id));
  }
  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(viewport);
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
  let debugFrames = 0, debugSince = 0, debugFps = 0;
  if (debug) {
    const liveBuffers = installBufferCounter(renderer);
    const hooks = {
      debug: () => ({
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
        interact: interactStateForDebug(sceneId),
        notice: { ...interactionNotice },
        seatNoticeUntil: noticeUntil,
        interactStates: Object.fromEntries(
          sceneOrder.map(id => [id, interactStateForDebug(id)]),
        ),
        peers: peers.size,
        lastInteractResult,
        remoteInteracts: [...remoteInteracts],
        fps: debugFps,
        lastDispose,
      }),
      buffers: () => liveBuffers.size,
      setTime,
      // DEV-only：绕过鼠标射线直接触发互动，供双客户端脚本验证同步。
      interact: id => { activate(id); return interactStateForDebug(sceneId); },
      // DEV-only：主题切换与当前 token，供无头脚本验证运行期更新。
      theme: () => getTheme(),
      setTheme: patch => setTheme(patch),
      // DEV-only：直接走点击寻路的同一入口，供脚本验证切换窗口内的输入门控。
      goTo: (x, z) => goTo([x, z]),
      // DEV-only：电梯交互的真实入口（含 2m 距离检查与联机 switch-scene）。
      rideElevator: () => { rideElevator(); return sceneId; },
      elevatorCenter: () => {
        const feature = features.elevator;
        if (!feature) return null;
        const center = centerOf(feature.group);
        return [center.x, center.z];
      },
      // DEV-only：把跟随视角转向某个平面点，供脚本把电梯投影到屏幕坐标。
      lookAt: (x, z) => {
        yaw = Math.atan2(x - position.x, z - position.z);
        updateFollowCamera();
        return yaw;
      },
      world: () => {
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
      },
      textures: () => {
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
      },
      // DEV-only teleport for interaction/occlusion checks (no gameplay use).
      teleport: (x, z) => {
        stand();
        route = [];
        pendingSeat = null;
        marker.visible = false;
        position.set(x, 0, z);
        if (following) updateFollowCamera();
        updateRoute();
        return [position.x, position.z];
      },
      project: (x, y, z) => {
        const point = new THREE.Vector3(x, y, z).project(following ? followCamera : camera);
        const rect = canvas.getBoundingClientRect();
        return { x: rect.left + (point.x + 1) / 2 * rect.width, y: rect.top + (1 - point.y) / 2 * rect.height };
      },
      aimAt: (x, y) => {
        const hit = aim({ clientX: x, clientY: y });
        const ground = ray.ray.intersectPlane(plane, worldPoint) ? [worldPoint.x, worldPoint.z] : null;
        return { hit: hit ? { kind: hit.kind, action: hit.action, near: hit.near ?? null, seats: hit.object.userData.seats?.map(seat => seat.id) } : null, ground };
      },
      pointOf: id => {
        if (id === 'screen') return [-2.23, 2.63, -2.95];
        let point = null;
        scene.traverse(object => {
          if (point || object.userData.interact !== id) return;
          point = new THREE.Box3().setFromObject(object).getCenter(new THREE.Vector3()).toArray();
        });
        return point;
      },
      // 走与场景按钮相同的本地切换路径（含 sceneChange 派发）。
      switchScene: id => {
        emitSceneChange(loadScene(id));
        return sceneId;
      },
      sceneId: () => sceneId,
      // 内部对象只放在明确的 debug 命名空间里，不逐个挂 window。
      get scene() { return scene; },
      get sky() { return lighting.sky; },
      get features() { return features; },
    };
    window.__f11Debug = hooks;
    debugHooks = hooks;
  }

  renderer.setAnimationLoop(time => {
    const seconds = last ? Math.min((time - last) / 1000, .04) : 0;
    last = time;
    if (debug) {
      debugFrames++;
      if (time - debugSince > 1000) {
        debugFps = Math.round(debugFrames * 1000 / (time - debugSince));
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
    interiorGlowLevel = THREE.MathUtils.damp(interiorGlowLevel, (interactState.lights ?? true) ? 1 : 0, 9, seconds);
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

  // ── 宿主命令（S2b）────────────────────────────────────────
  // 统一契约：成功 resolve 结果对象，失败 reject 带 code 的 Error。
  // 参数错误在本地同步拒绝，不浪费一次服务端往返；服务端仍是最终权威。
  function setName(input) {
    return new Promise((resolve, reject) => {
      if (destroyed) return reject(commandError('destroyed', '实例已销毁'));
      const check = nameChangeCheck(input);
      if (!check.ok) return reject(commandError('invalid-name', '名字不能为空且最多 12 个字符'));
      if (pendingName) return reject(commandError('busy', '上一次改名还在确认中'));
      if (!network?.online) {
        // 单机：本地名字牌与 getState 立即生效。
        applyOwnName(check.name);
        return resolve(check.name);
      }
      const request = ++commandRequest;
      pendingName = { request, resolve, reject };
      if (!network.setName(check.name, request)) {
        settleName(false, commandError('disconnected', '连接已断开'));
      }
    });
  }

  function switchScene(target) {
    return new Promise((resolve, reject) => {
      if (destroyed) return reject(commandError('destroyed', '实例已销毁'));
      if (!isSceneId(target)) return reject(commandError('bad-scene', '未知场景'));
      if (target === sceneId) return reject(commandError('same-scene', '已经在该场景'));
      if (switchDeferred) return reject(commandError('busy', '场景切换正在进行中'));
      switchDeferred = { resolve, reject };
      requestSceneSwitch(target, switchDeferred);
    });
  }

  function teleport(options = {}) {
    return new Promise((resolve, reject) => {
      if (destroyed) return reject(commandError('destroyed', '实例已销毁'));
      const targetScene = options?.sceneId ?? sceneId;
      const { x, z } = options ?? {};
      const online = Boolean(network?.online);
      if (!online) {
        // 单机校验与联机服务端共用 teleportCheck（allowTeleport=true 只是
        // 跳过授权位，仍强制场景白名单与导航可走）。
        const check = teleportCheck({ allowTeleport: true, sceneId: targetScene, x, z });
        if (!check.ok) {
          return reject(commandError(check.reason,
            check.reason === 'bad-scene' ? '未知场景' : '目标点不可走'));
        }
        applyTeleportPosition(check.sceneId, check.x, check.z, undefined);
        return resolve({ sceneId: check.sceneId, x: check.x, z: check.z });
      }
      // 联机安全边界：window 标志只用于提前返回同样的 not-authorized；
      // 即使宿主伪造它为 true，服务端没有 ALLOW_TELEPORT=1 仍会拒绝。
      const allowed = globalThis.window?.F11_ALLOW_TELEPORT === true;
      const check = teleportCheck({
        allowTeleport: allowed, sceneId: targetScene, x, z,
      });
      if (!check.ok) {
        return reject(commandError(check.reason,
          check.reason === 'not-authorized' ? '联机传送未开放'
            : check.reason === 'bad-scene' ? '未知场景' : '目标点不可走'));
      }
      if (pendingTeleport) return reject(commandError('busy', '上一次传送还在确认中'));
      const request = ++commandRequest;
      pendingTeleport = { request, resolve, reject };
      if (!network.teleport(check.sceneId, check.x, check.z, request)) {
        settleTeleport(false, commandError('disconnected', '连接已断开'));
      }
    });
  }

  function getState() {
    return {
      sceneId,
      sceneLabel: sceneDef?.label ?? '',
      self: {
        name,
        sessionId: network?.sessionId ?? '',
        color: ownColor,
        sceneId,
        x: position.x,
        z: position.z,
        heading: avatar?.body.rotation.y ?? 0,
        seatId: seated?.seat?.id ?? '',
      },
      // peerCount 不含自己；onlineCount 是在线（含自己）总数。
      // 注意与 peers 事件区分：事件负载是列表，getState 这里是数字。
      peerCount: peers.size,
      onlineCount: (network?.online ? 1 : 0) + peers.size,
      online: Boolean(network?.online),
      destroyed,
    };
  }

  // 运行期切换主题：CSS 变量 / 品牌文字即时更新，3D 侧同步改 LED、展位
  // 高亮、角色光环与寻路指示色。不重建场景，下一帧即可看到变化。
  function setTheme(patch = {}) {
    if (destroyed) throw new Error('destroy 后不能 setTheme');
    const next = commitTheme(patch);
    if (avatar) {
      // 单机角色跟着品牌色走；联机时保留访客身份色，只换光环。
      if (!network?.online) ownColor = next.palette.accent;
      avatar.setColor(ownColor, next.palette.accent);
    }
    for (const { character, color } of peers.values()) {
      character.setColor(color, next.palette.accent);
    }
    if (trail?.material?.color) trail.material.color.set(next.palette.accent);
    if (marker) {
      marker.traverse(object => {
        if (object.isMesh && object.material?.color) object.material.color.set(next.palette.accent);
      });
    }
    return getTheme();
  }

  function destroy() {
    if (destroyed) return false;
    // 先置位：正在排队的网络回调 / 微任务 / 定时器都不再派发事件。
    destroyed = true;
    // 在途命令不能悬挂：destroy 后统一以 destroyed 拒绝。
    settleSwitch(false, commandError('destroyed', '实例已销毁'));
    settleName(false, commandError('destroyed', '实例已销毁'));
    settleTeleport(false, commandError('destroyed', '实例已销毁'));
    renderer.setAnimationLoop(null);
    network?.stop();
    for (const id of timers) clearTimeout(id);
    timers.clear();
    abort.abort();
    resizeObserver.disconnect();
    orbit.dispose();
    // 天空纹理是异步加载的：先标记 lighting 已销毁，晚到的贴图会被直接释放。
    lighting.dispose?.();
    // 复用现有 disposeScene 释放 world / 灯光装置里的动态资源；
    // 模块级共享资源（各场景的 shared 清单）跨实例复用，不能释放。
    try {
      disposeScene(scene, sharedResources());
    } catch (error) {
      console.warn('[f11] dispose 场景资源失败', error);
    }
    scene.environment = null;
    scene.clear();
    world.clear();
    // 释放闭包里对场景图的引用；宿主即使保留 api，也不会拖住整棵场景图。
    // GPU 资源已在上面释放，这里再断开 JS 侧的对象引用（scene / lighting
    // 改为 let 就是为了 destroy 后置空）。
    peers.clear();
    pressed.clear();
    route = [];
    seatingTargets = [];
    interactables = [];
    interactableSet = new Set();
    occluders = [];
    allWalls = [];
    currentSeatsById = new Map();
    nav = null;
    sceneDef = null;
    worldShared = null;
    features = noopFeatures;
    avatar = null;
    trail = null;
    marker = null;
    destinationRing = null;
    building = null;
    decor = null;
    map = () => {};
    scene = null;
    lighting = null;
    renderer.dispose();
    try {
      renderer.forceContextLoss();
    } catch {
      // 上下文可能已经被浏览器回收。
    }
    renderer.domElement.remove();
    vignette.remove();
    timePanel.remove();
    tourPanel.remove();
    interactVisuals = new Map();
    interactAccentMaterials.clear();
    tourStops = [];
    interactionHint.remove();
    // 只移除 SDK 自己插入的覆盖层；宿主在容器里提供的静态标记保持原样。
    removeInsertedMarkup();
    // 恢复创建前的内联主题变量，避免嵌入式实例污染宿主页面。
    restoreThemeStyle(themeStyleSnapshot);
    handlers.clear();
    if (debugHooks && window.__f11Debug === debugHooks) delete window.__f11Debug;
    debugHooks = null;
    return true;
  }

  // ready 在 createSpace 返回后的微任务派发：宿主可以在拿到 api 的同一行挂监听。
  queueMicrotask(() => {
    if (destroyed || readyEmitted) return;
    readyEmitted = true;
    emit('ready', getState());
  });

  return { on, off, destroy, getState, setName, switchScene, teleport, setTheme, getTheme };
}

function createMap(sceneDef, mapCanvas) {
  const canvas = mapCanvas;
  if (!canvas) return () => {};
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
