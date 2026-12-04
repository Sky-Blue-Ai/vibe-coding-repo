export const floor = [[-10, -3.8], [-7.5, -6], [8.6, -6], [10.4, -4.2], [10.4, 4.9], [9.4, 5.9], [-10, 5.9]];
export const meeting = [[-9.1, -3.5], [-7.2, -5.2], [-2.1, -5.2], [-2.1, 1.2], [-9.1, 1.2]];
export const workArea = [[-.7, -5.2], [8.6, -5.2], [9.4, -4.4], [9.4, -.4], [-.7, -.4]];
export const meetingWalls = meeting.flatMap((start, index) => {
  const end = meeting[(index + 1) % meeting.length];
  return index === 3
    ? [[start, [-3.6, 1.2]], [[-5.4, 1.2], end]]
    : [[start, end]];
});
export const destinations = {
  meeting: { point: [-4.5, -.3], label: '悉尼歌剧院会议室' },
  desks: { point: [5.4, -.65], label: '开放工位' },
  entry: { point: [7.9, 3.4], label: '走廊入口' },
};
export const desks = [1, 3, 5, 7].flatMap(x => [
  { x, z: -4.3, facing: 1 },
  { x, z: -2.05, facing: -1 },
]);
export const conference = { x: -5.6, z: -2.95, width: 3.4, depth: 1.2 };
export const conferenceChairs = [-6.65, -5.6, -4.55].flatMap(x => [
  { x, z: -3.89, facing: 1 },
  { x, z: -2.01, facing: -1 },
]);
export const planters = [[-8.4, .6], [-7.7, 4.65], [-.35, 3.45], [8.9, -4.45], [9.15, 2]];
export const bench = { x: -5.35, z: 4.75, width: 2.6, depth: .57 };
export const deskSeats = desks.map(({ x, z, facing }, index) => ({
  id: 'desk-' + index, x, z: z - facing * .75, facing, label: '工位椅', height: .55,
}));
export const meetingSeats = conferenceChairs.map((chair, index) => ({
  ...chair, id: 'meeting-' + index, label: '会议室座位', height: .55,
}));
export const benchSeat = { id: 'bench', x: bench.x, z: bench.z, facing: -1, label: '走廊长椅', height: .53 };
export const seatsById = new Map([...deskSeats, ...meetingSeats, benchSeat].map(seat => [seat.id, seat]));

export function seatApproaches(seat) {
  return [0, -.57, .57].map(offset => [seat.x + offset, seat.z - seat.facing * .63]);
}

export function inside([x, z], polygon) {
  let enclosed = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [ax, az] = polygon[i], [bx, bz] = polygon[j];
    if ((az > z) !== (bz > z) && x < ax + (bx - ax) * (z - az) / (bz - az)) enclosed = !enclosed;
  }
  return enclosed;
}
