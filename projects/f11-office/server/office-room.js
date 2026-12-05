import { ErrorCode, Room, ServerError } from '@colyseus/core';
import { schema, t } from '@colyseus/schema';
import {
  buildVersion, configHash, isSceneId, scenes, sceneOrder,
} from '../src/layout.js';
import { checkClientVersion, versionRejectionMessage } from '../src/version.js';
import {
  createInteractRateLimiter, nextInteractState, validateInteract,
} from '../src/interact.js';
import {
  canWalkInScene, nameChangeCheck, resolveSpawnFor, sceneStateDefaults, sceneSwitchCheck,
  seatKey, seatRequest, teleportCheck,
} from '../src/roomRules.js';
import { cleanVisitorName, visitorNameLimit } from '../src/visitor.js';

// 场景切换冷却：防止客户端高频刷协议；与客户端的按钮 loading 状态独立。
const sceneSwitchCooldownMs = 800;

const Player = schema({
  number: t.uint32(),
  name: t.string(),
  // 玩家当前场景；坐标、座位、互动都以它为准。
  sceneId: t.string(),
  x: t.float32(),
  z: t.float32(),
  heading: t.float32(),
  seatId: t.string(),
});

// 每个场景一份互动状态表：objectId → boolean（灯 / 投影幕以及未来的展位）。
// 物件与初始值来自 config/scenes/*.json 的 zones[].interactables（kind=state）；
// 新增物件只要改配置，不需要改 schema。新玩家加入时会随 schema 快照拿到
// 全部场景状态，客户端只读取自己所在场景。
const SceneState = schema({
  objects: t.map('boolean'),
});

const OfficeState = schema({
  players: t.map(Player),
  sceneStates: t.map(SceneState),
  // 服务端加载的场景配置哈希。随 join ack（初始 state 快照）下发给客户端；
  // 客户端与本地 hash 不一致时明确报错，而不是静默用两套坐标。
  configHash: t.string(),
  // 代码版本（builder / 导航 / 互动映射等）。configHash 覆盖 JSON，
  // buildVersion 覆盖代码，两者一起决定客户端能否加入。
  buildVersion: t.string(),
});

export class OfficeRoom extends Room {
  // 传送开关由 server/index.js 按 ALLOW_TELEPORT 环境变量设置。
  // 有意不读取 onCreate 的 options：Colyseus 的 joinOrCreate 允许客户端
  // 自带房间 options，若信任它，任何人伪造 { allowTeleport: true } 就能
  // 自建房间绕过安全边界。
  static allowTeleport = false;
  state = new OfficeState();
  autoDispose = false;
  // 24 人上限保持全局；出生位置按各自场景计算。
  maxClients = 24;
  nextNumber = 1;
  // 键为 seatKey(sceneId, seatId)，避免跨场景同名座位串号。
  occupied = new Map();
  // sessionId -> 坐下前的场景本地坐标，站起时放回原处。
  approaches = new Map();
  // sessionId -> 最近一次「有效目标」切换尝试时间（成功与失败都计）。
  sceneAttemptAt = new Map();

  onCreate() {
    // 传送是调试 / 演示能力，默认关闭。只有启动时 ALLOW_TELEPORT=1
    // （server/index.js 设置静态字段）才允许联机传送；客户端注入的
    // window.F11_ALLOW_TELEPORT 只是同一个开关的提示，无权决定服务端是否执行。
    this.allowTeleport = Boolean(this.constructor.allowTeleport);
    this.state.configHash = configHash;
    this.state.buildVersion = buildVersion;
    // 物件初始值来自场景配置（灯 initial:true，投影幕 false 等）；
    // 房间常驻（autoDispose=false），刷新后仍是同一份状态。
    for (const sceneId of sceneOrder) {
      const sceneState = new SceneState();
      for (const [objectId, value] of Object.entries(sceneStateDefaults(sceneId))) {
        sceneState.objects.set(objectId, value);
      }
      this.state.sceneStates.set(sceneId, sceneState);
    }
    this.interactLimiter = createInteractRateLimiter();

    this.onMessage('pose', (client, pose) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.seatId || !pose) return;
      const { x, z, heading } = pose;
      // 只接受玩家当前场景的可走坐标；办公室坐标不能用来穿过天台的栏杆。
      if (![x, z, heading].every(Number.isFinite) || !canWalkInScene(player.sceneId, x, z)) return;
      player.assign({ x, z, heading: Math.atan2(Math.sin(heading), Math.cos(heading)) });
    });

    this.onMessage('sit', (client, data) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || !Number.isSafeInteger(data?.request)) return;
      // 座位表 / approach / 距离都按玩家当前场景取，跨场景座位一律拒绝。
      const result = seatRequest({
        sceneId: player.sceneId, seatId: data?.seatId, player, occupied: this.occupied,
      });
      if (result.ok) {
        this.occupied.set(result.key, client.sessionId);
        this.approaches.set(client.sessionId, [player.x, player.z]);
        const { seat } = result;
        player.assign({
          x: seat.x, z: seat.z, heading: seat.facing === 1 ? 0 : Math.PI, seatId: seat.id,
        });
      }
      client.send('seat-result', {
        request: data.request,
        accepted: result.ok,
        reason: result.reason ?? '',
        sceneId: player.sceneId,
      });
    });

    this.onMessage('stand', client => this.releaseSeat(client.sessionId));

    // 宿主改名：服务端复用访客姓名清洗（NFC / 去除控制字符 / 合并空白），
    // 空名或超过 12 个字符明确拒绝，不截断、不回落默认名。
    // 成功后写入 schema，服务端会把新名字作为 state patch 推给同房间所有人；
    // name-changed 同时作为发起者的 ack（带 request）并广播给其他人。
    this.onMessage('set-name', (client, message) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const request = Number.isSafeInteger(message?.request) ? message.request : null;
      const check = nameChangeCheck(message?.name);
      if (!check.ok) {
        client.send('name-changed', {
          sessionId: client.sessionId, request, ok: false, reason: check.reason, name: player.name,
        });
        return;
      }
      player.assign({ name: check.name });
      this.broadcast('name-changed', {
        sessionId: client.sessionId, request, ok: true, reason: '', name: check.name,
      });
    });

    // 联机传送：默认拒绝 not-authorized；ALLOW_TELEPORT=1 时仍由服务端
    // 用共享导航校验场景白名单与坐标可走性，客户端无法绕过。
    // 传送前释放座位，跨场景时落到目标场景并保持新位置（不套用出生点）。
    this.onMessage('teleport', (client, message) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const request = Number.isSafeInteger(message?.request) ? message.request : null;
      const check = teleportCheck({
        allowTeleport: this.allowTeleport,
        sceneId: message?.sceneId,
        x: message?.x,
        z: message?.z,
      });
      if (!check.ok) {
        client.send('teleport-result', {
          sessionId: client.sessionId,
          request,
          ok: false,
          reason: check.reason,
          sceneId: player.sceneId,
        });
        return;
      }
      this.releaseSeat(client.sessionId);
      const heading = check.sceneId === player.sceneId
        ? player.heading
        : scenes[check.sceneId].spawnYaw;
      player.assign({
        sceneId: check.sceneId, x: check.x, z: check.z, heading, seatId: '',
      });
      client.send('teleport-result', {
        sessionId: client.sessionId,
        request,
        ok: true,
        reason: '',
        sceneId: check.sceneId,
        x: check.x,
        z: check.z,
        heading,
      });
    });

    // 在线切换场景：校验白名单 / 冷却 / 目标出生点，释放旧座位后落到目标场景。
    // 成功广播 scene-changed（发起者用它做 ack，其他人据此增删 peer）；
    // 失败只回给发起者，客户端保持原场景。
    this.onMessage('switch-scene', (client, message) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const request = Number.isSafeInteger(message?.request) ? message.request : null;
      const fail = reason => client.send('scene-changed', {
        sessionId: client.sessionId, request, ok: false, reason, sceneId: player.sceneId,
      });

      const now = Date.now();
      const check = sceneSwitchCheck({
        targetSceneId: message?.sceneId,
        currentSceneId: player.sceneId,
        lastAttemptAt: this.sceneAttemptAt.get(client.sessionId),
        now,
        cooldownMs: sceneSwitchCooldownMs,
      });
      if (!check.ok) return fail(check.reason);

      // 有效目标尝试先记账再 spawn：即使下面因出生点失败而拒绝，这次尝试也占
      // 冷却，防止客户端用 scene-unwalkable 反复触发昂贵的候选扫描。
      this.sceneAttemptAt.set(client.sessionId, check.attemptAt);
      const resolved = resolveSpawnFor(
        check.sceneId, [...this.state.players.values()], 'scene-unwalkable',
      );
      if (!resolved.ok) return fail(resolved.reason);
      const [x, z] = resolved.spawn;

      // 先释放当前场景座位，再更新 sceneId；避免 releaseSeat 用错场景键。
      this.releaseSeat(client.sessionId);
      const heading = scenes[check.sceneId].spawnYaw;
      player.assign({
        sceneId: check.sceneId, x, z, heading, seatId: '',
      });
      this.broadcast('scene-changed', {
        sessionId: client.sessionId,
        request,
        ok: true,
        sceneId: check.sceneId,
        x,
        z,
        heading,
      });
    });

    // 物件互动：服务端按自己保存的 pose 判定距离，并且只接受玩家当前场景的物件。
    // kind=state 的物件写入该场景的状态表并广播给同场景玩家；pulse 物件只广播
    // 一次动画事件。状态表是泛化的 objectId → boolean，不再针对灯 / 投影幕写死。
    this.onMessage('interact', (client, message) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const sceneId = player.sceneId;
      const objectId = message?.objectId;
      const action = message?.action;
      const sceneState = this.state.sceneStates.get(sceneId);
      // 快照包含配置声明的全部 state 物件；拒绝消息也带它，客户端可据此回滚。
      const state = () => {
        const snapshot = { ...sceneStateDefaults(sceneId) };
        sceneState?.objects?.forEach?.((value, id) => { snapshot[id] = value; });
        return snapshot;
      };
      const reject = reason => client.send('interact-result', {
        sceneId, objectId, action, accepted: false, reason, state: state(),
      });
      if (!this.interactLimiter.allow(client.sessionId)) return reject('rate-limit');
      const check = validateInteract({ sceneId, objectId, action, x: player.x, z: player.z });
      if (!check.ok) return reject(check.reason);
      if (check.object.kind === 'state') {
        const current = state();
        const next = nextInteractState(current, objectId);
        // 只写当前物件；state 表里没有的键不会被凭空创建。
        if (next !== current) sceneState?.objects?.set(objectId, next[objectId]);
        // 只推给同场景玩家：天台玩家不会看到办公室的灯 / 投影幕变化。
        this.broadcastToScene(sceneId, 'interact', {
          sceneId, objectId, action, state: next, sessionId: client.sessionId,
        });
      } else {
        this.broadcastToScene(sceneId, 'interact', {
          sceneId, objectId, action, event: 'start', sessionId: client.sessionId,
        });
      }
    });
  }

  // 只广播给指定场景的在线玩家。服务端仍是权威，客户端也会按 sceneId 再过滤一次。
  broadcastToScene(sceneId, type, message) {
    for (const client of this.clients) {
      if (this.state.players.get(client.sessionId)?.sceneId === sceneId) {
        client.send(type, message);
      }
    }
  }

  onJoin(client, options) {
    // 服务端持有 configHash / buildVersion 时，join 必须携带且完全一致：
    // 缺失返回 config-hash-required / build-version-required，不一致返回
    // config-mismatch / build-mismatch。旧客户端不会静默混用两套配置。
    const verdict = checkClientVersion(options, { configHash, buildVersion });
    if (!verdict.ok) {
      throw new ServerError(
        ErrorCode.APPLICATION_ERROR,
        versionRejectionMessage(verdict.reason, verdict.client, verdict.server),
      );
    }
    const number = this.nextNumber++;
    const name = Array.from(cleanVisitorName(options?.name)).slice(0, visitorNameLimit).join('') || '访客 ' + number;
    // join options 接受场景，非法值回落办公室；出生点按场景计算。
    const sceneId = isSceneId(options?.sceneId) ? options.sceneId : 'office';
    // 出生点必须可走且未被同场景玩家占用；候选耗尽时明确拒绝 join，
    // 不能把玩家塞进墙里或别人身上。
    const resolved = resolveSpawnFor(sceneId, [...this.state.players.values()]);
    if (!resolved.ok) {
      throw new ServerError(ErrorCode.APPLICATION_ERROR, `join-rejected:${resolved.reason}:${sceneId}`);
    }
    const [x, z] = resolved.spawn;
    this.state.players.set(client.sessionId, new Player({
      number, name, sceneId, x, z, heading: scenes[sceneId].spawnYaw, seatId: '',
    }));
  }

  releaseSeat(id) {
    const player = this.state.players.get(id);
    if (!player?.seatId) return;
    this.occupied.delete(seatKey(player.sceneId, player.seatId));
    const [x, z] = this.approaches.get(id) ?? scenes[player.sceneId].spawn;
    this.approaches.delete(id);
    player.assign({ x, z, seatId: '' });
  }

  onLeave(client) {
    this.releaseSeat(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.interactLimiter?.reset(client.sessionId);
    this.sceneAttemptAt.delete(client.sessionId);
  }
}