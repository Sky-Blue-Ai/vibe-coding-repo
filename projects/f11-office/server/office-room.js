import { Room } from '@colyseus/core';
import { schema, t } from '@colyseus/schema';
import { destinations, seatApproaches, seatsById } from '../src/layout.js';
import { canWalk } from '../src/navigation.js';
import { cleanVisitorName, visitorNameLimit } from '../src/visitor.js';

const Player = schema({
  number: t.uint32(),
  name: t.string(),
  x: t.float32(),
  z: t.float32(),
  heading: t.float32(),
  seatId: t.string(),
});
const OfficeState = schema({ players: t.map(Player) });

export class OfficeRoom extends Room {
  state = new OfficeState();
  autoDispose = false;
  maxClients = 24;
  nextNumber = 1;
  occupied = new Map();
  approaches = new Map();

  onCreate() {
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
  }
}
