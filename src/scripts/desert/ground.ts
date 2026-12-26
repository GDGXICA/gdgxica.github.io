import { mix, smooth } from "./kit";

export const LAGOON_SCALE = 3.2;
export const ARRIVAL_AZIMUTH = 0.4;
const PASS_ANGLE = Math.PI / 2 - ARRIVAL_AZIMUTH;

export const LAGOON: readonly [number, number][] = [
  [-1, -19],
  [3.5, -17.5],
  [6.5, -13],
  [7.2, -7],
  [6, -1.5],
  [7.5, 4],
  [8.5, 10],
  [6.5, 15.5],
  [2, 18.5],
  [-2.5, 17],
  [-5, 12.5],
  [-4.5, 7],
  [-6.5, 2],
  [-7.5, -4.5],
  [-6.5, -11],
  [-4.5, -16],
];

function duneRing(
  r: number,
  floor: number,
  crest: number,
  height: number
): number {
  if (r <= floor) return 0;
  if (r <= crest) {
    const t = (r - floor) / (crest - floor);
    return height * Math.pow(t, 1.7);
  }
  const fall = Math.max(0, 1 - (r - crest) / 32);
  return height * Math.pow(fall, 1.5);
}

export function oasisHeight(x: number, z: number): number {
  const r = Math.hypot(x, z * 0.82);
  const a = Math.atan2(z, x);
  const crest = crestRadius(a);
  const turn = Math.atan2(Math.sin(a - PASS_ANGLE), Math.cos(a - PASS_ANGLE));
  const pass = 1 - 0.8 * Math.exp(-Math.pow(turn / 0.5, 2));
  const peak =
    (56 + 13 * Math.sin(2 * a + 0.9) + 8 * Math.sin(5 * a + 1.7)) * pass;
  const inner = duneRing(r, 62, crest, peak);
  const crest2 = outerCrestRadius(a);
  const peak2 = (40 + 11 * Math.sin(3 * a + 2.4)) * (0.35 + 0.65 * pass);
  const outer = duneRing(r, crest + 18, crest2, peak2);
  const slopes = smooth(62, 100, r);
  const ripples =
    slopes *
    (2.2 * Math.sin(x * 0.07 + z * 0.03) +
      1.3 * Math.sin(z * 0.11 - x * 0.05) +
      0.6 * Math.sin((x - z) * 0.19));
  return Math.max(inner, outer) + ripples - 0.4;
}

export function crestRadius(a: number): number {
  return 138 + 14 * Math.sin(3 * a + 0.7) + 7 * Math.sin(7 * a + 2.1);
}

export function outerCrestRadius(a: number): number {
  return 236 + 22 * Math.sin(4 * a + 1.1) + 9 * Math.sin(9 * a);
}

export function crestPoint(a: number): [number, number] {
  const reach = crestRadius(a) / Math.hypot(Math.cos(a), 0.82 * Math.sin(a));
  return [Math.cos(a) * reach, Math.sin(a) * reach];
}

export function farHeight(x: number, z: number): number {
  return (
    4.2 * Math.sin(x * 0.04 + z * 0.018) +
    2.6 * Math.sin(z * 0.06 - x * 0.028) +
    0.9 * Math.sin((x + z) * 0.11) -
    0.4
  );
}

export function sandHeight(x: number, z: number): number {
  const edge = smooth(250, 298, Math.hypot(x, z));
  if (!edge) return oasisHeight(x, z);
  return mix(oasisHeight(x, z), farHeight(x, z) - 3, edge);
}
