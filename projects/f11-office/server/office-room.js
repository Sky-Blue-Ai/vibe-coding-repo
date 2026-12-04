import { Room } from '@colyseus/core';
import { schema, t } from '@colyseus/schema';
import { destinations, seatApproaches, seatsById } from '../src/layout.js';
import { canWalk } from '../src/navigation.js';
import { cleanVisitorName, visitorNameLimit } from '../src/visitor.js';
import {
  createInteractRateLimiter, nextInteractState, validateInteract,
} from '../src/interact.js';

const Player = schema({
  number: t.uint32(),
  name: t.string(),
  x: t.float32(),
  z: t.float32(),
  heading: t.float32(),
  seatId: t.string(),
});
// lightsOn / screenLowered 是房间级权威状态：新玩家加入时随 schema 一起同步。
// 咖啡机 / 饮水机是短时动画，不保留状态，只广播一次事件。
const OfficeState = schema({
  players: t.map(Player),
  lightsOn: t.boolean(),
  screenLowered: t.boolean(),
});

export class OfficeRoom extends Room {
  state = new OfficeState();
  autoDispose = false;
  maxClients = 24;
  nextNumber = 1;
  occupied = new Map();
  approaches = new Map();

  onCreate() {
    // 灯默认打开、投影幕默认升起；房间常驻（autoDispose=false），刷新后仍是同一份状态。
    this.state.lightsOn = true;
    this.state.screenLowered = false;
    this.interactLimiter = createInteractRateLimiter();

    this.onMessage('pose', (client, pose) => {
      const player = this.state.players.get(client.sessionId);
      if (!player || player.seatId || !pose) return;
      const { x, z, heading } = pose;
      if (![x, z, heading].every(Number.isFinite) || !canWalk(x, z)) return;
      player.assign({ x, z, heading: Math.atan2(Math.sin(heading), Math.cos(heading)) });
    });
    this.onMessage('sit', (client, data) => {
      const player = this.state.players.get(client.sessionId);
      const seat = seatsById.get(data?.seatId);
      if (!player || !seat || !Number.isSafeInteger(data.request)) return;
      const available = !player.seatId && !this.occupied.has(seat.id);
      const candidates = seatApproaches(seat).filter(point => canWalk(...point));
      const approach = candidates.find(([x, z]) => Math.hypot(x - player.x, z - player.z) < .4);
      const accepted = Boolean(available && approach);
      if (accepted) {
        this.occupied.set(seat.id, client.sessionId);
        this.approaches.set(client.sessionId, [player.x, player.z]);
        player.assign({ x: seat.x, z: seat.z, heading: seat.facing === 1 ? 0 : Math.PI, seatId: seat.id });
      }
      client.send('seat-result', { request: data.request, accepted });
    });
    this.onMessage('stand', client => this.releaseSeat(client.sessionId));

    // 物件互动：服务端按自己保存的 pose 判定距离。pose 本身由客户端上报，
// 这里只做数值与 canWalk 校验（没有速度 / 连续性校验），
// 所以是「按服务端保存的 pose 校验」，不是完整的移动权威。
    // 灯 / 投影幕写入房间状态并广播，咖啡机 / 饮水机只广播一次动画事件。
    this.onMessage('interact', (client, message) => {
      const player = this.state.players.get(client.sessionId);
      if (!player) return;
      const objectId = message?.objectId;
      const action = message?.action;
      const state = () => ({ lightsOn: this.state.lightsOn, screenLowered: this.state.screenLowered });
      if (!this.interactLimiter.allow(client.sessionId)) {
        client.send('interact-result', { objectId, action, accepted: false, reason: 'rate-limit', state: state() });
        return;
      }
      const check = validateInteract({ objectId, action, x: player.x, z: player.z });
      if (!check.ok) {
        client.send('interact-result', { objectId, action, accepted: false, reason: check.reason, state: state() });
        return;
      }
      if (check.object.kind === 'state') {
        const next = nextInteractState(state(), objectId);
        this.state.lightsOn = next.lightsOn;
        this.state.screenLowered = next.screenLowered;
        // 广播给包括发起者在内的所有人：发起者用这份权威状态校正乐观更新。
        this.broadcast('interact', { objectId, action, state: state(), sessionId: client.sessionId });
      } else {
        this.broadcast('interact', { objectId, action, event: 'start', sessionId: client.sessionId });
      }
    });
  }

  onJoin(client, options) {
    const number = this.nextNumber++;
    const name = Array.from(cleanVisitorName(options?.name)).slice(0, visitorNameLimit).join('') || '访客 ' + number;
    const [entryX, entryZ] = destinations.entry.point;
    const spawns = Array.from({ length: 24 }, (_, i) => [entryX - i % 6 * .72, entryZ + Math.floor(i / 6) * .55]);
    const players = [...this.state.players.values()];
    const [x, z] = spawns.find(([x, z]) => canWalk(x, z) && players.every(player => Math.hypot(player.x - x, player.z - z) >= .54))
      ?? destinations.entry.point;
    this.state.players.set(client.sessionId, new Player({ number, name, x, z, heading: -2.35, seatId: '' }));
  }

  releaseSeat(id) {
    const player = this.state.players.get(id);
    if (!player?.seatId) return;
    this.occupied.delete(player.seatId);
    const [x, z] = this.approaches.get(id);
    this.approaches.delete(id);
    player.assign({ x, z, seatId: '' });
  }

  onLeave(client) {
    this.releaseSeat(client.sessionId);
    this.state.players.delete(client.sessionId);
    this.interactLimiter?.reset(client.sessionId);
  }
}
