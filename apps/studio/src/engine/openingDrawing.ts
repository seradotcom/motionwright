import { BRAND_HALVES } from "../ui/primitives/BrandMark";

/**
 * The picture of the first window. The splice line of the logo is its playhead:
 * ahead of it a landscape is only drawn, and behind it the same landscape is
 * already film. One day goes by while the download does.
 */
export const PICTURE = { width: 480, height: 300 } as const;

export interface Moment {
  /** Seconds the picture has been moving. It stands still while paused. */
  time: number;
  /** From dawn to dusk, 0 to 1. */
  day: number;
  /** Where the splice line is, and how much of the picture behind it is film, 0 to 1 across. */
  line: number;
  film: number;
  /** The splice line goes from the size it has in the logo, 0, to the whole picture, 1. */
  reach: number;
  /** How much of the logo ahead of the line is already filled. */
  whole: number;
  /** How far apart the halves of the logo are. */
  gap: number;
  /** Dims the film while nothing moves. */
  rest: number;
}

const { width: W, height: H } = PICTURE;
const SHORE = 228;
type Colour = readonly [number, number, number];
const colours = (text: string): Colour[] => text.split(" ").map(one => [0, 2, 4].map(at => parseInt(one.slice(at, at + 2), 16)) as unknown as Colour);
/** Sky above, sky below, sun, clouds, far range, its light side, hills, trees, water. */
const DAY = [
  { at: 0, colours: colours("2b4a78 f2a890 fff0d8 f9cdb9 7c83a6 d99b98 3f5876 14263d 7a7fa3") },
  { at: 0.3, colours: colours("2f7cc0 bfe2ea fffdf2 ffffff 7ba3c4 d9e8ee 3b7d7c 12403f 5aa3c6") },
  { at: 0.7, colours: colours("3a6fa8 ffd09a fff3cf ffe9d2 b08a8e f3bd94 4d6a6a 18323a c99a86") },
  { at: 1, colours: colours("14284f f0805a ffdba8 f4a58a 4a5a78 e58a68 2a4059 0d1b2b 7d6673") },
] as const;

const mix = (from: number, to: number, part: number) => from + (to - from) * part;
const rgb = (colour: Colour, alpha = 1) => "rgb(" + colour.map(Math.round).join(" ") + " / " + alpha + ")";
function light(day: number): Colour[] {
  const next = Math.max(1, DAY.findIndex(one => one.at >= day)), [from, to] = [DAY[next - 1]!, DAY[next]!];
  const part = (day - from.at) / (to.at - from.at);
  return from.colours.map((colour, index) => colour.map((value, channel) => mix(value, to.colours[index]![channel]!, part)) as unknown as Colour);
}

/** Peaks of the far range: where, how high and how wide. They come back every WIDE points. */
const WIDE = 720;
const PEAKS = [[40, 74, 92], [128, 112, 118], [226, 84, 98], [318, 136, 140], [420, 96, 104], [512, 122, 128], [610, 88, 104], [676, 64, 80]] as const;
const CLOUDS = [[60, 52, 1], [250, 84, 0.72], [402, 38, 0.86], [560, 70, 1.1], [690, 100, 0.6]] as const;
const wrap = (x: number, room: number) => ((x + room) % WIDE + WIDE) % WIDE - room;

const sunAt = (day: number) => ({ x: W * mix(0.64, 0.9, day), y: SHORE - 26 - 148 * Math.sin(Math.PI * mix(0.1, 0.93, day)) });

const hill = (x: number, time: number) => SHORE - 22 - 13 * Math.sin((x + time * 5) / 71) - 8 * Math.sin((x + time * 5) / 29 + 1.4);
const bank = (x: number, time: number) => H - 20 - 11 * Math.sin((x + time * 11) / 96 + 0.6) - 4 * Math.sin((x + time * 11) / 37);

function ground(edge: (x: number, time: number) => number, time: number, floor: number) {
  const path = new Path2D();
  path.moveTo(0, floor);
  for (let x = 0; x <= W; x += 6) path.lineTo(x, edge(x, time));
  path.lineTo(W, floor);
  path.closePath();
  return path;
}

function cloud(x: number, y: number, size: number) {
  const path = new Path2D();
  const puff = (left: number, top: number, radius: number) => { path.moveTo(x + (left + radius) * size, y - top * size); path.arc(x + left * size, y - top * size, radius * size, 0, Math.PI * 2); };
  path.roundRect(x - 34 * size, y - 9 * size, 68 * size, 14 * size, 7 * size);
  puff(-14, 8, 11); puff(3, 13, 15); puff(18, 6, 9);
  return path;
}

function pine(x: number, foot: number, size: number) {
  const path = new Path2D();
  for (const [top, half, low] of [[1, 0.17, 0.52], [0.74, 0.25, 0.24], [0.48, 0.32, -0.04]] as const) {
    path.moveTo(x, foot - top * size);
    path.lineTo(x + half * size, foot - low * size);
    path.lineTo(x - half * size, foot - low * size);
    path.closePath();
  }
  return path;
}
const PINES = [[14, 58], [40, 40], [64, 50], [188, 34], [206, 46], [372, 44], [396, 66], [424, 48], [446, 36], [560, 42], [584, 56], [660, 38]] as const;

interface Scene { far: { body: Path2D; lit: Path2D; peak: [number, number] }[]; clouds: Path2D[]; hills: Path2D; bank: Path2D; pines: Path2D[]; sun: { x: number; y: number; radius: number } }
function scene({ time, day }: Moment): Scene {
  const far = PEAKS.map(([at, height, half]) => {
    const x = wrap(at - time * 2.2, 150), top = SHORE - 14 - height, body = new Path2D(), lit = new Path2D();
    body.moveTo(x - half, SHORE); body.lineTo(x, top); body.lineTo(x + half, SHORE); body.closePath();
    // The sun is on the right, so that side of each peak catches it.
    lit.moveTo(x, top); lit.lineTo(x + half, SHORE); lit.lineTo(x + half * 0.3, SHORE); lit.lineTo(x + half * 0.12, top + height * 0.62);
    lit.lineTo(x + half * 0.2, top + height * 0.4); lit.lineTo(x - half * 0.03, top + height * 0.26); lit.closePath();
    return { body, lit, peak: [x, top] as [number, number] };
  });
  return {
    far, hills: ground(hill, time, SHORE), bank: ground(bank, time, H),
    clouds: CLOUDS.map(([at, y, size]) => cloud(wrap(at - time * 4 * size, 90), y, size)),
    pines: PINES.map(([at, size]) => { const x = wrap(at - time * 11, 60); return pine(x, bank(x, time) + 5, size); }),
    sun: { ...sunAt(day), radius: 21 },
  };
}

function drawFilm(context: CanvasRenderingContext2D, { far, clouds, hills, bank: shore, pines, sun }: Scene, { day, time, rest }: Moment) {
  const [high, low, disc, cloudy, range, lit, near, trees, water] = light(day) as [Colour, Colour, Colour, Colour, Colour, Colour, Colour, Colour, Colour];
  const sky = context.createLinearGradient(0, 0, 0, SHORE);
  sky.addColorStop(0, rgb(high)); sky.addColorStop(1, rgb(low));
  context.fillStyle = sky; context.fillRect(0, 0, W, SHORE);
  const halo = context.createRadialGradient(sun.x, sun.y, sun.radius, sun.x, sun.y, 130);
  halo.addColorStop(0, rgb(disc, 0.5)); halo.addColorStop(1, rgb(disc, 0));
  context.fillStyle = halo; context.fillRect(0, 0, W, SHORE);
  context.fillStyle = rgb(disc);
  context.beginPath(); context.arc(sun.x, sun.y, sun.radius, 0, Math.PI * 2); context.fill();
  context.fillStyle = rgb(cloudy, 0.88);
  for (const one of clouds) context.fill(one);
  for (const peak of far) { context.fillStyle = rgb(range); context.fill(peak.body); context.fillStyle = rgb(lit); context.fill(peak.lit); }
  context.fillStyle = rgb(near); context.fill(hills);
  const lake = context.createLinearGradient(0, SHORE, 0, H);
  lake.addColorStop(0, rgb(low)); lake.addColorStop(1, rgb(water));
  context.fillStyle = lake; context.fillRect(0, SHORE, W, H - SHORE);
  // The sun on the water, broken by the waves.
  context.fillStyle = rgb(disc, 0.75);
  for (let row = 0; row < 7; row += 1) {
    const half = (9 + row * 3.4) * (0.72 + 0.28 * Math.sin(time * 1.9 + row * 1.7)), y = SHORE + 5 + row * 8;
    context.beginPath(); context.roundRect(sun.x - half + 3 * Math.sin(time * 1.1 + row * 2.3), y, half * 2, 2.4, 1.2); context.fill();
  }
  context.fillStyle = rgb(trees); context.fill(shore);
  for (const one of pines) context.fill(one);
  if (rest > 0) { context.fillStyle = "rgb(11 11 12 / " + 0.46 * rest + ")"; context.fillRect(0, 0, W, H); }
}

/** The same picture as someone draws it: lines, points and handles. */
function drawPlan(context: CanvasRenderingContext2D, { far, clouds, hills, bank: shore, pines, sun }: Scene) {
  context.fillStyle = "#111113"; context.fillRect(0, 0, W, H);
  context.fillStyle = "rgb(255 255 255 / 0.16)";
  for (let y = 20; y < H; y += 20) for (let x = 20; x < W; x += 20) context.fillRect(x - 0.5, y - 0.5, 1, 1);
  context.lineJoin = "round";
  // Each form hides what is behind it, as it will in the film.
  const draw = (path: Path2D, strength: number) => {
    context.strokeStyle = "rgb(255 255 255 / " + strength + ")"; context.lineWidth = 2; context.stroke(path); context.lineWidth = 1;
    context.fillStyle = "#111113"; context.fill(path);
  };
  const point = (x: number, y: number) => { context.fillStyle = "#111113"; context.fillRect(x - 2.5, y - 2.5, 5, 5); context.strokeStyle = "rgb(255 255 255 / 0.75)"; context.strokeRect(x - 2.5, y - 2.5, 5, 5); };
  context.lineWidth = 1; context.strokeStyle = "rgb(255 255 255 / 0.4)";
  context.beginPath(); context.arc(sun.x, sun.y, sun.radius, 0, Math.PI * 2); context.stroke();
  context.setLineDash([2, 5]);
  context.beginPath();
  for (let day = -0.1; day < 1.08; day += 0.04) { const { x, y } = sunAt(day); context.lineTo(x, y); }
  context.stroke();
  context.setLineDash([]);
  point(sun.x, sun.y - sun.radius); point(sun.x + sun.radius, sun.y); point(sun.x, sun.y + sun.radius); point(sun.x - sun.radius, sun.y);
  for (const one of clouds) draw(one, 0.2);
  for (const peak of far) { draw(peak.body, 0.42); context.strokeStyle = "rgb(255 255 255 / 0.16)"; context.stroke(peak.lit); }
  for (const { peak: [x, y] } of far) point(x, y);
  draw(hills, 0.34);
  context.fillStyle = "#111113"; context.fillRect(0, SHORE, W, H - SHORE);
  context.strokeStyle = "rgb(255 255 255 / 0.34)"; context.beginPath(); context.moveTo(0, SHORE); context.lineTo(W, SHORE); context.stroke();
  draw(shore, 0.5);
  for (const one of pines) draw(one, 0.4);
}

// The logo: its box is 480 by 608, with the splice line in the middle.
const MARK = 186 / 608;
const SPLICE = 384;
let halves: Path2D[] | null = null;

function drawMark(context: CanvasRenderingContext2D, { line, reach, whole, gap }: Moment, safelight: string) {
  halves ??= BRAND_HALVES.map(path => new Path2D(path));
  const x = line * W, top = (H - 608 * MARK) / 2 - 8;
  const placed = (paint: (path: Path2D) => void) => halves!.forEach((path, index) => {
    context.save();
    context.translate(W / 2 + (index ? gap : -gap), top); context.scale(MARK, MARK); context.translate(-SPLICE, -80);
    paint(path);
    context.restore();
  });
  const side = (from: number, to: number, paint: () => void) => { context.save(); context.beginPath(); context.rect(from, 0, to - from, H); context.clip(); paint(); context.restore(); };
  side(0, x, () => placed(path => { context.fillStyle = "#fdfdfc"; context.fill(path); }));
  side(x, W, () => placed(path => {
    context.fillStyle = "rgb(17 17 19 / " + 0.86 * (1 - whole) + ")"; context.fill(path);
    context.fillStyle = "rgb(253 253 252 / " + whole + ")"; context.fill(path);
    if (whole < 1) { context.strokeStyle = "rgb(253 253 252 / " + 0.8 * (1 - whole) + ")"; context.lineWidth = 1.4 / MARK; context.stroke(path); }
  }));
  const from = mix(top, 0, reach), to = mix(top + 608 * MARK, H, reach), half = mix(12 * MARK, 1.5, reach);
  context.fillStyle = safelight;
  context.fillRect(x - half, from, half * 2, to - from);
  if (reach > 0.02) {
    // Its head, as on the timeline.
    context.globalAlpha = reach;
    context.beginPath(); context.moveTo(x - 7, 0); context.lineTo(x + 7, 0); context.lineTo(x + 7, 8); context.lineTo(x, 15); context.lineTo(x - 7, 8); context.closePath(); context.fill();
    context.globalAlpha = 1;
  }
}

export function drawOpening(context: CanvasRenderingContext2D, moment: Moment, safelight: string) {
  const made = scene(moment), film = moment.film * W;
  context.save();
  context.beginPath(); context.rect(film, 0, W - film, H); context.clip();
  drawPlan(context, made);
  context.restore();
  context.save();
  context.beginPath(); context.rect(0, 0, film, H); context.clip();
  drawFilm(context, made, moment);
  context.restore();
  drawMark(context, moment, safelight);
}
