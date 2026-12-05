#!/usr/bin/env node
// C3 多场景联机检查（无浏览器依赖，直接驱动两个 Colyseus 客户端）：
//   1. A 在办公室、B 在天台：服务端 state 里两人 sceneId 不同，按场景过滤后互不可见；
//   2. 跨场景 pose / sit 被服务端拒绝，同场景 pose / sit 正常；
//   3. 办公室的灯状态与互动广播不影响天台；
//   4. A 在线切到天台：收到 scene-changed ack、位置落在天台出生点、B 立即能看到 A；
//      A 原办公室座位被释放（由新加入的 C 坐下验证），A 可在天台坐下；
//   5. 非法场景 / 重复场景 / 冷却期切换都有明确拒绝；
//   6. C4：2F 客户端与 1F / 天台按楼层隔离，跨楼层 pose / sit 被拒；
//      2F 座位可坐、2F 灯状态不影响 1F；办公室客户端用 switch-scene“乘电梯”
//      上行到 2F（原座位释放）再下行回 1F。
//
// 用法：node scripts/check-multi-scene.mjs [--port 5213] [--report /tmp/c3.json]
// 脚本自己启动 server/index.js（不需要 dist），结束时关闭；启动前先探测端口。
import { spawn } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@colyseus/sdk';
import {
  scenePlayers, scenes, seatApproaches, seatsIn,
} from '../src/layout.js';
import { canWalkInScene, spawnFallbacks, spawnCandidates } from '../src/roomRules.js';
import { fetchServerVersion } from './server-version.mjs';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const port = Number(option('--port', 5213));
const reportPath = option('--report', '');
const baseUrl = `http://127.0.0.1:${port}`;
const serverUrl = `ws://127.0.0.1:${port}`;
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(check, timeout = 20000, interval = 100) {
  const start = Date.now();
  for (;;) {
    const value = await check().catch(() => false);
    if (value) return value;
    if (Date.now() - start > timeout) throw new Error('timed out waiting for condition');
    await sleep(interval);
  }
}

function portFree(value) {
  return new Promise(resolve => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(value, '127.0.0.1');
  });
}

async function assertPortFree(value) {
  if (!(await portFree(value))) {
    throw new Error(`端口 ${value} 已被占用（可能属于另一个 worktree）；请用 --port 指定空闲端口`);
  }
}

async function startServer() {
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: projectRoot,
    env: { ...process.env, PORT: String(port), OFFICE_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  child.stderr.on('data', chunk => { output += chunk; });
  await waitFor(async () => (await fetch(`${baseUrl}/`)).status > 0, 20000);
  return { child, output: () => output };
}

function waitForState(room, predicate, timeout = 3000) {
  return new Promise((resolve, reject) => {
    if (predicate(room.state)) { resolve(room.state); return; }
    const timer = setTimeout(() => {
      room.onStateChange.remove(check);
      reject(new Error('timed out waiting for room state'));
    }, timeout);
    function check(state) {
      if (!predicate(state)) return;
      clearTimeout(timer);
      room.onStateChange.remove(check);
      resolve(state);
    }
    room.onStateChange(check);
  });
}

function nextMessage(room, type, predicate = () => true, timeout = 3000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      off();
      reject(new Error(`timed out waiting for "${type}"`));
    }, timeout);
    const off = room.onMessage(type, message => {
      if (!predicate(message)) return;
      clearTimeout(timer);
      off();
      resolve({ message, at: performance.now() });
    });
  });
}

function collectMessages(room, type, duration) {
  return new Promise(resolve => {
    const messages = [];
    const off = room.onMessage(type, message => messages.push(message));
    setTimeout(() => { off(); resolve(messages); }, duration);
  });
}

async function join(client, name, sceneId, version) {
  const room = await waitFor(async () => {
    try {
      return await client.join('office', { name, sceneId, ...version });
    } catch {
      return false;
    }
  }, 20000, 150);
  await waitForState(room, state => state?.players?.size >= 1);
  return room;
}

function seatEntry(sceneId, seatId) {
  const seat = seatsIn(scenes[sceneId].zones).get(seatId);
  if (!seat) throw new Error(`no seat ${seatId} in ${sceneId}`);
  const approach = seatApproaches(seat).find(([x, z]) => canWalkInScene(sceneId, x, z));
  if (!approach) throw new Error(`seat ${seatId} has no walkable approach`);
  return { seat, approach };
}

// 找一个「只在目标场景可走、另一个场景不可走」的点，用来验证跨场景 pose 拒绝。
function findSceneOnlyPoint(onlyScene, otherScene) {
  for (let x = -10; x <= 10.5; x += .5) {
    for (let z = -6; z <= 6; z += .5) {
      if (canWalkInScene(onlyScene, x, z) && !canWalkInScene(otherScene, x, z)) return [x, z];
    }
  }
  return null;
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

async function main() {
  await assertPortFree(port);
  const server = await startServer();
  const version = await fetchServerVersion(baseUrl);
  const rooms = [];
  const report = {
    url: serverUrl,
    scenes: {},
    visibility: {},
    pose: {},
    seats: {},
    interact: {},
    switch: {},
  };
  try {
    const clientA = new Client(serverUrl);
    const clientB = new Client(serverUrl);
    const a = await join(clientA, '场景探针 A', 'office', version);
    rooms.push(a);
    const b = await join(clientB, '场景探针 B', 'rooftop', version);
    rooms.push(b);
    // 广播也会发给非发起者；注册空处理器避免 SDK 的未注册警告。
    b.onMessage('scene-changed', () => {});
    const sessionA = a.sessionId;
    const sessionB = b.sessionId;

    await waitForState(a, state => state.players.size >= 2);
    await waitForState(b, state => state.players.size >= 2);

    const playerA = () => a.state.players.get(sessionA);
    const playerB = () => b.state.players.get(sessionB);

    // ── 1. 场景身份 / 出生 / 可见性 ───────────────────────────
    assert(playerA().sceneId === 'office', 'A must join office');
    assert(playerB().sceneId === 'rooftop', 'B must join rooftop');
    assert(canWalkInScene('office', playerA().x, playerA().z), 'A spawn must be office-walkable');
    assert(canWalkInScene('rooftop', playerB().x, playerB().z), 'B spawn must be rooftop-walkable');
    const officeState = a.state.sceneStates.get('office');
    const rooftopState = b.state.sceneStates.get('rooftop');
    assert(officeState && rooftopState, 'both sceneStates must be present');
    // S1c：状态表按 objectId 泛化；天台没有互动物件，所以是空表。
    const officeDefaults = Object.fromEntries(officeState.objects.entries());
    const rooftopDefaults = Object.fromEntries(rooftopState.objects.entries());
    assert(officeDefaults.lights === true && officeDefaults.screen === false, 'office defaults');
    assert(Object.keys(rooftopDefaults).length === 0, 'rooftop has no state objects');
    report.scenes = {
      officePlayer: playerA().sceneId,
      rooftopPlayer: playerB().sceneId,
      officeSpawn: [playerA().x, playerA().z],
      rooftopSpawn: [playerB().x, playerB().z],
      officeDefaults,
      rooftopDefaults,
    };

    const aVisible = scenePlayers(a.state.players, 'office').map(([id]) => id);
    const bVisible = scenePlayers(b.state.players, 'rooftop').map(([id]) => id);
    assert(aVisible.length === 1 && aVisible[0] === sessionA, 'A sees only itself in office');
    assert(bVisible.length === 1 && bVisible[0] === sessionB, 'B sees only itself in rooftop');
    assert(scenePlayers(a.state.players, 'rooftop').length === 0
      || scenePlayers(a.state.players, 'rooftop').every(([id]) => id !== sessionA),
      'A must not be visible in rooftop');
    report.visibility = {
      totalPlayers: a.state.players.size,
      officeVisibleForA: aVisible.length,
      rooftopVisibleForB: bVisible.length,
      aSeesB: aVisible.includes(sessionB),
      bSeesA: bVisible.includes(sessionA),
    };

    // ── 2. 跨场景 pose ──────────────────────────────────────
    const roofOnly = findSceneOnlyPoint('rooftop', 'office');
    const officeOnly = findSceneOnlyPoint('office', 'rooftop');
    assert(roofOnly && officeOnly, 'need scene-exclusive points for the pose test');

    async function expectPoseRejected(room, player, point, label) {
      const before = { x: player().x, z: player().z };
      room.send('pose', { x: point[0], z: point[1], heading: 0 });
      await sleep(260);
      const after = player();
      assert(
        Math.hypot(after.x - before.x, after.z - before.z) < .001,
        `${label}: cross-scene pose must be rejected`,
      );
      return { point, before, after: { x: after.x, z: after.z } };
    }

    report.pose.rooftopPointRejectedInOffice = await expectPoseRejected(a, playerA, roofOnly, 'A in office');
    report.pose.officePointRejectedInRooftop = await expectPoseRejected(b, playerB, officeOnly, 'B in rooftop');

    // 同场景合法 pose 仍然生效（对照组）。
    const officeEntry = scenes.office.spawn;
    a.send('pose', { x: officeEntry[0], z: officeEntry[1], heading: 0 });
    await waitForState(a, state => {
      const me = state.players.get(sessionA);
      return Math.hypot(me.x - officeEntry[0], me.z - officeEntry[1]) < .01;
    });
    report.pose.officePoseAccepted = true;

    // ── 3. 跨场景互动隔离 ───────────────────────────────────
    // B 在天台试图操作办公室的灯：场景物件表不同，必须拒绝。
    const bDenied = nextMessage(b, 'interact-result', m => m.accepted === false);
    b.send('interact', { objectId: 'lights', action: 'toggle' });
    const bDenial = await bDenied;
    assert(bDenial.message.reason === 'unknown-object', `B lights denial: ${bDenial.message.reason}`);
    report.interact.crossSceneDenial = bDenial.message.reason;

    // A 在办公室开灯：A 收到广播，B 不应收到任何互动消息。
    const nearLights = [4.7, 5.4];
    a.send('pose', { x: nearLights[0], z: nearLights[1], heading: 0 });
    await waitForState(a, state => {
      const me = state.players.get(sessionA);
      return Math.hypot(me.x - nearLights[0], me.z - nearLights[1]) < .01;
    });
    const bSilent = collectMessages(b, 'interact', 500);
    const aOwn = nextMessage(a, 'interact', m => m.objectId === 'lights');
    a.send('interact', { objectId: 'lights', action: 'toggle' });
    const own = await aOwn;
    const leaked = await bSilent;
    assert(own.message.sceneId === 'office', 'office interact must carry sceneId office');
    assert(own.message.state.lights === false, 'office light should turn off');
    assert(leaked.length === 0, `rooftop client must not receive office interact, got ${leaked.length}`);
    assert(a.state.sceneStates.get('office').objects.get('lights') === false, 'office state lights off');
    assert(b.state.sceneStates.get('rooftop').objects.size === 0, 'rooftop state must stay untouched');
    report.interact = {
      ...report.interact,
      officeLightsOn: a.state.sceneStates.get('office').objects.get('lights'),
      rooftopLightsOn: b.state.sceneStates.get('rooftop').objects.get('lights') ?? null,
      leakedToRooftop: leaked.length,
    };

    // ── 4. 座位按场景仲裁 ───────────────────────────────────
    // 跨场景座位：A 在办公室点天台座位、B 在天台点办公室座位，都必须被拒。
    const crossA = nextMessage(a, 'seat-result', m => m.request === 101);
    a.send('sit', { seatId: 'roof-bench', request: 101 });
    assert((await crossA).message.accepted === false, 'A must not sit on a rooftop seat from office');
    const crossB = nextMessage(b, 'seat-result', m => m.request === 102);
    b.send('sit', { seatId: 'bench', request: 102 });
    assert((await crossB).message.accepted === false, 'B must not sit on an office seat from rooftop');

    // 同场景坐下：A -> office bench，B -> rooftop roof-bench。
    const officeBench = seatEntry('office', 'bench');
    const roofBench = seatEntry('rooftop', 'roof-bench');
    await moveTo(a, sessionA, officeBench.approach);
    const officeSit = nextMessage(a, 'seat-result', m => m.request === 103);
    a.send('sit', { seatId: 'bench', request: 103 });
    assert((await officeSit).message.accepted === true, 'A should sit on office bench');
    await waitForState(a, state => state.players.get(sessionA).seatId === 'bench');

    await moveTo(b, sessionB, roofBench.approach);
    const roofSit = nextMessage(b, 'seat-result', m => m.request === 104);
    b.send('sit', { seatId: 'roof-bench', request: 104 });
    assert((await roofSit).message.accepted === true, 'B should sit on rooftop bench');
    await waitForState(b, state => state.players.get(sessionB).seatId === 'roof-bench');
    report.seats.sameScene = { office: 'bench', rooftop: 'roof-bench' };

    // ── 5. A 在线切换到天台 ─────────────────────────────────
    const switchAck = nextMessage(a, 'scene-changed',
      m => m.sessionId === sessionA && m.request === 201);
    a.send('switch-scene', { sceneId: 'rooftop', request: 201 });
    const ack = (await switchAck).message;
    assert(ack.ok === true, `switch must succeed, got ${ack.reason}`);
    assert(ack.sceneId === 'rooftop', 'ack sceneId rooftop');
    assert(canWalkInScene('rooftop', ack.x, ack.z), 'ack spawn must be rooftop-walkable');
    const spawnCandidatesAll = [...spawnCandidates('rooftop'), ...spawnFallbacks('rooftop')];
    assert(
      spawnCandidatesAll.some(([x, z]) => Math.abs(x - ack.x) < 1e-6 && Math.abs(z - ack.z) < 1e-6),
      'A must spawn at a rooftop spawn candidate',
    );
    await waitForState(a, state => state.players.get(sessionA)?.sceneId === 'rooftop');
    await waitForState(b, state => state.players.get(sessionA)?.sceneId === 'rooftop');
    await waitForState(b, state => scenePlayers(state.players, 'rooftop').length === 2);
    const afterSwitch = a.state.players.get(sessionA);
    assert(afterSwitch.seatId === '', 'switching must release the office seat');
    assert(
      Math.abs(afterSwitch.x - ack.x) < .01 && Math.abs(afterSwitch.z - ack.z) < .01,
      'A position must match ack spawn',
    );
    // B 现在能看到 A（同场景过滤后 2 人）。
    report.switch = {
      sceneId: afterSwitch.sceneId,
      x: afterSwitch.x,
      z: afterSwitch.z,
      rooftopVisibleForB: scenePlayers(b.state.players, 'rooftop').length,
      officeVisibleForB: scenePlayers(b.state.players, 'office').length,
    };

    // A 原办公室座位已释放：新客户端 C 加入办公室后可坐下。
    const clientC = new Client(serverUrl);
    const c = await join(clientC, '场景探针 C', 'office', version);
    rooms.push(c);
    c.onMessage('scene-changed', () => {});
    const sessionC = c.sessionId;
    await waitForState(c, state => state.players.size >= 1);
    await moveTo(c, sessionC, seatEntry('office', 'bench').approach);
    const cSit = nextMessage(c, 'seat-result', m => m.request === 301);
    c.send('sit', { seatId: 'bench', request: 301 });
    assert((await cSit).message.accepted === true, 'A office seat must be free after switching');
    report.seats.releasedOfficeBench = true;

    // A 在天台也能坐下（换一个 B 没占的座位）。
    const roofSeat = seatEntry('rooftop', 'roof-n-0');
    await moveTo(a, sessionA, roofSeat.approach);
    const aRoofSit = nextMessage(a, 'seat-result', m => m.request === 202);
    a.send('sit', { seatId: 'roof-n-0', request: 202 });
    assert((await aRoofSit).message.accepted === true, 'A should sit on rooftop seat after switching');
    await waitForState(a, state => state.players.get(sessionA).seatId === 'roof-n-0');
    report.seats.rooftopAfterSwitch = 'roof-n-0';

    // ── 6. 切换失败路径与冷却 ───────────────────────────────
    // 非法场景 / 重复场景不受冷却影响，优先给出明确 reason。
    const unknown = nextMessage(a, 'scene-changed', m => m.request === 203);
    a.send('switch-scene', { sceneId: 'lobby', request: 203 });
    assert((await unknown).message.reason === 'unknown-scene', 'unknown scene must be rejected');
    const same = nextMessage(a, 'scene-changed', m => m.request === 204);
    a.send('switch-scene', { sceneId: 'rooftop', request: 204 });
    assert((await same).message.reason === 'same-scene', 'same scene must be reported');

    // 等上一次切换的冷却结束后切回办公室；紧接着再切天台应触发冷却。
    await sleep(900);
    const backOffice = nextMessage(a, 'scene-changed', m => m.request === 205);
    a.send('switch-scene', { sceneId: 'office', request: 205 });
    const backAck = (await backOffice).message;
    assert(backAck.ok === true && backAck.sceneId === 'office', 'A must switch back to office');
    await waitForState(a, state => state.players.get(sessionA)?.sceneId === 'office');
    const tooFast = nextMessage(a, 'scene-changed', m => m.request === 206);
    a.send('switch-scene', { sceneId: 'rooftop', request: 206 });
    assert((await tooFast).message.reason === 'too-frequent', 'cooldown must reject rapid switch');

    await sleep(900);
    const afterCooldown = nextMessage(a, 'scene-changed', m => m.request === 207);
    a.send('switch-scene', { sceneId: 'rooftop', request: 207 });
    const finalAck = (await afterCooldown).message;
    assert(finalAck.ok === true && finalAck.sceneId === 'rooftop', 'switch after cooldown must work');
    await waitForState(a, state => state.players.get(sessionA)?.sceneId === 'rooftop');
    report.switch.backToOffice = backAck.sceneId;
    report.switch.tooFrequent = 'too-frequent';
    report.switch.finalScene = finalAck.sceneId;
    report.switch.unknownScene = 'unknown-scene';
    report.switch.sameScene = 'same-scene';

    // ── 7. C4 二层：跨楼层隔离、电梯切换与 2F 座位 ─────────────
    const clientD = new Client(serverUrl);
    const d = await join(clientD, '楼层探针 D', 'office-2f', version);
    rooms.push(d);
    d.onMessage('scene-changed', () => {});
    const sessionD = d.sessionId;
    await waitForState(d, state => state.players.size >= 1);
    const playerD = () => d.state.players.get(sessionD);

    // 2F 出生 / 默认状态 / 可见性。
    assert(playerD().sceneId === 'office-2f', 'D must join office-2f');
    assert(canWalkInScene('office-2f', playerD().x, playerD().z), 'D spawn must be 2F-walkable');
    const floor2State = d.state.sceneStates.get('office-2f');
    assert(floor2State, 'office-2f sceneState must exist');
    const floor2Defaults = Object.fromEntries(floor2State.objects.entries());
    assert(floor2Defaults.lights === true && !('screen' in floor2Defaults), '2F defaults');
    assert(scenePlayers(d.state.players, 'office-2f').length === 1, 'D sees only itself on 2F');
    assert(
      scenePlayers(d.state.players, 'office').every(([id]) => id !== sessionD),
      'D must not appear in the 1F player list',
    );
    assert(scenePlayers(d.state.players, 'rooftop').length === 2, 'rooftop keeps A + B');

    // 跨楼层 pose：先让 C 站起（坐姿本来就拒绝移动），再分别用对方楼层的点。
    c.send('stand');
    await waitForState(c, state => state.players.get(sessionC)?.seatId === '');
    const floor2Only = findSceneOnlyPoint('office-2f', 'office');
    const officeOnly2f = findSceneOnlyPoint('office', 'office-2f');
    assert(floor2Only && officeOnly2f, 'need 1F/2F-exclusive points for the pose test');
    const dBefore = { x: playerD().x, z: playerD().z };
    d.send('pose', { x: officeOnly2f[0], z: officeOnly2f[1], heading: 0 });
    await sleep(260);
    assert(
      Math.hypot(playerD().x - dBefore.x, playerD().z - dBefore.z) < .001,
      '2F client pose with a 1F-only point must be rejected',
    );
    const cPlayer = () => c.state.players.get(sessionC);
    const cBefore = { x: cPlayer().x, z: cPlayer().z };
    c.send('pose', { x: floor2Only[0], z: floor2Only[1], heading: 0 });
    await sleep(260);
    assert(
      Math.hypot(cPlayer().x - cBefore.x, cPlayer().z - cBefore.z) < .001,
      '1F client pose with a 2F-only point must be rejected',
    );

    // 跨楼层座位：1F 玩家点 2F 座位、2F 玩家点 1F 座位都拒绝。
    const crossC = nextMessage(c, 'seat-result', m => m.request === 401);
    c.send('sit', { seatId: '2f-meeting-n-0', request: 401 });
    assert((await crossC).message.accepted === false, '1F client must not sit on a 2F seat');
    const crossD = nextMessage(d, 'seat-result', m => m.request === 402);
    d.send('sit', { seatId: 'bench', request: 402 });
    assert((await crossD).message.accepted === false, '2F client must not sit on a 1F seat');

    // 同楼层座位：D 在 2F 坐下成功。
    const floor2Seat = seatEntry('office-2f', '2f-meeting-n-0');
    await moveTo(d, sessionD, floor2Seat.approach);
    const dSit = nextMessage(d, 'seat-result', m => m.request === 403);
    d.send('sit', { seatId: '2f-meeting-n-0', request: 403 });
    assert((await dSit).message.accepted === true, 'D should sit on a 2F seat');
    await waitForState(d, state => state.players.get(sessionD).seatId === '2f-meeting-n-0');

    // 2F 灯状态按场景隔离：D 关 2F 灯，1F 与天台都不受影响。
    d.send('stand');
    await waitForState(d, state => state.players.get(sessionD).seatId === '');
    await moveTo(d, sessionD, [-1.6, -1.4]);
    const dLight = nextMessage(d, 'interact', m => m.objectId === 'lights');
    d.send('interact', { objectId: 'lights', action: 'toggle' });
    const dLightMsg = (await dLight).message;
    assert(dLightMsg.sceneId === 'office-2f', '2F interact must carry sceneId office-2f');
    assert(dLightMsg.state.lights === false, '2F light should turn off');
    await waitForState(d, state => state.sceneStates.get('office-2f').objects.get('lights') === false);
    assert(c.state.sceneStates.get('office').objects.get('lights') === false, '2F toggle must not change the 1F state');
    assert(a.state.sceneStates.get('rooftop').objects.size === 0, '2F toggle must not touch rooftop');

    // C 先坐回 1F 长椅，再模拟电梯上行（switch-scene office -> office-2f）。
    await moveTo(c, sessionC, seatEntry('office', 'bench').approach);
    const cResit = nextMessage(c, 'seat-result', m => m.request === 404);
    c.send('sit', { seatId: 'bench', request: 404 });
    assert((await cResit).message.accepted === true, 'C should re-sit before leaving 1F');

    const elevatorUp = nextMessage(c, 'scene-changed', m => m.sessionId === sessionC && m.request === 405);
    c.send('switch-scene', { sceneId: 'office-2f', request: 405 });
    const upAck = (await elevatorUp).message;
    assert(upAck.ok === true && upAck.sceneId === 'office-2f', `elevator up failed: ${upAck.reason}`);
    assert(canWalkInScene('office-2f', upAck.x, upAck.z), 'elevator-up spawn must be 2F-walkable');
    await waitForState(c, state => state.players.get(sessionC)?.sceneId === 'office-2f');
    assert(cPlayer().seatId === '', 'leaving 1F must release the bench seat');
    await waitForState(d, state => scenePlayers(state.players, 'office-2f').length === 2);

    // 原 1F 座位已释放：新客户端 E 加入办公室后可以坐下。
    const clientE = new Client(serverUrl);
    const e = await join(clientE, '楼层探针 E', 'office', version);
    rooms.push(e);
    e.onMessage('scene-changed', () => {});
    const sessionE = e.sessionId;
    await waitForState(e, state => state.players.size >= 1);
    await moveTo(e, sessionE, seatEntry('office', 'bench').approach);
    const eSit = nextMessage(e, 'seat-result', m => m.request === 406);
    e.send('sit', { seatId: 'bench', request: 406 });
    assert((await eSit).message.accepted === true, 'C bench must be free after the elevator ride');

    // 冷却后电梯下行：C 回到 1F，2F 只剩 D。
    await sleep(900);
    const elevatorDown = nextMessage(c, 'scene-changed', m => m.sessionId === sessionC && m.request === 407);
    c.send('switch-scene', { sceneId: 'office', request: 407 });
    const downAck = (await elevatorDown).message;
    assert(downAck.ok === true && downAck.sceneId === 'office', `elevator down failed: ${downAck.reason}`);
    await waitForState(c, state => state.players.get(sessionC)?.sceneId === 'office');
    await waitForState(d, state => scenePlayers(state.players, 'office-2f').length === 1);
    await waitForState(c, state => scenePlayers(state.players, 'office').length === 2);

    report.floor2 = {
      spawn: [upAck.x, upAck.z],
      sceneDefaults: floor2Defaults,
      crossFloorPoseRejected: { floor2Only, officeOnly2f },
      crossFloorSeatRejected: true,
      sameFloorSeat: '2f-meeting-n-0',
      lightsOnAfterToggle: d.state.sceneStates.get('office-2f').objects.get('lights'),
      elevatorUp: { sceneId: upAck.sceneId, seatReleased: cPlayer().seatId === '' },
      elevatorDown: { sceneId: downAck.sceneId },
    };

    // 最终可见性：办公室 C + E，2F 只有 D，天台 A + B。
    assert(scenePlayers(c.state.players, 'office').length === 2, 'office should contain C + E');
    assert(scenePlayers(c.state.players, 'office-2f').length === 1, 'office-2f should only contain D');
    assert(scenePlayers(c.state.players, 'rooftop').length === 2, 'rooftop should contain A and B');
    report.visibility.final = {
      office: scenePlayers(c.state.players, 'office').length,
      floor2: scenePlayers(c.state.players, 'office-2f').length,
      rooftop: scenePlayers(c.state.players, 'rooftop').length,
    };

    console.log(JSON.stringify(report, null, 2));
    if (reportPath) await writeFile(reportPath, JSON.stringify(report, null, 2));
    console.error('\nOK: 多场景可见性、跨场景拒绝、座位/互动隔离、在线切换与冷却、2F 楼层与电梯全部通过');
  } finally {
    for (const room of rooms) await room.leave().catch(() => {});
    server.child.kill('SIGKILL');
  }
}

async function moveTo(room, sessionId, [x, z]) {
  room.send('pose', { x, z, heading: 0 });
  await waitForState(room, state => {
    const me = state.players.get(sessionId);
    return Boolean(me) && Math.hypot(me.x - x, me.z - z) < .01;
  });
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});