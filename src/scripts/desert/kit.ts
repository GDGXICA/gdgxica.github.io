import {
  AdditiveBlending,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  Points,
  ShaderMaterial,
  TubeGeometry,
  Vector3,
} from "three";

export interface Shared {
  time: { value: number };
  height: { value: number };
}

export interface Site {
  group: Group;
  update?: (seconds: number) => void;
  dispose?: () => void;
}

export type Step = () => Promise<void>;

export const STILL_LAYER = 1;
export const OCHRE = new Color("#d4ad62");
export const SHORE = new Color("#c9a35a");
const PULSE = new Color("#fff1d2");

export const mix = (a: number, b: number, t: number) => a + (b - a) * t;

export const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

export function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

const lattice = (x: number, y: number) => {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
};

export function valueNoise(x: number, y: number): number {
  const i = Math.floor(x);
  const j = Math.floor(y);
  const u = smooth(0, 1, x - i);
  const v = smooth(0, 1, y - j);
  return mix(
    mix(lattice(i, j), lattice(i + 1, j), u),
    mix(lattice(i, j + 1), lattice(i + 1, j + 1), u),
    v
  );
}

export function ridges(x: number, y: number, octaves: number): number {
  let sum = 0;
  let gain = 0.5;
  let total = 0;
  for (let i = 0; i < octaves; i++) {
    const fold = 1 - Math.abs(2 * valueNoise(x + i * 17.3, y - i * 9.1) - 1);
    sum += fold * fold * gain;
    total += gain;
    gain *= 0.5;
    x *= 2.03;
    y *= 2.03;
  }
  return sum / total;
}

export const GLSL_NOISE = /* glsl */ `
  float hash(vec2 p) {
    return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(
      mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x),
      mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
      u.y
    );
  }
`;

export function lineSet() {
  const out: number[] = [];
  return {
    add(a: Vector3, b: Vector3) {
      out.push(a.x, a.y, a.z, b.x, b.y, b.z);
    },
    curve(f: (t: number) => Vector3, steps: number) {
      let prev = f(0);
      for (let i = 1; i <= steps; i++) {
        const next = f(i / steps);
        this.add(prev, next);
        prev = next;
      }
    },
    build(color: string, opacity: number): LineSegments {
      const geometry = new BufferGeometry();
      geometry.setAttribute("position", new Float32BufferAttribute(out, 3));
      return new LineSegments(
        geometry,
        new LineBasicMaterial({
          color,
          transparent: true,
          opacity,
          depthWrite: false,
        })
      );
    },
  };
}

export interface Lamp {
  at: Vector3;
  size: number;
  tint: [number, number, number];
  flicker?: number;
  blink?: boolean;
}

export function lampPoints(lamps: Lamp[], shared: Shared): Points {
  const geometry = new BufferGeometry();
  const flat = (pick: (lamp: Lamp, i: number) => number[], width: number) =>
    new Float32BufferAttribute(lamps.flatMap(pick), width);
  geometry.setAttribute(
    "position",
    flat(({ at }) => [at.x, at.y, at.z], 3)
  );
  geometry.setAttribute(
    "aSize",
    flat(({ size }) => [size], 1)
  );
  geometry.setAttribute(
    "aTint",
    flat(({ tint }) => tint, 3)
  );
  geometry.setAttribute(
    "aBeat",
    flat(({ flicker = 0, blink }, i) => [i * 2.4, blink ? 2 : flicker], 2)
  );
  const points = new Points(
    geometry,
    new ShaderMaterial({
      uniforms: { uTime: shared.time, uHeight: shared.height },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute vec3 aTint;
        attribute vec2 aBeat;
        uniform float uTime;
        uniform float uHeight;
        varying vec3 vTint;
        void main() {
          vec4 eye = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * eye;
          float waver = 0.5 + 0.5 * sin(uTime * 7.0 + aBeat.x) * sin(uTime * 11.3 + aBeat.x * 1.7);
          float beat = aBeat.y > 1.5
            ? smoothstep(0.55, 0.62, fract(uTime * 0.55 + aBeat.x)) + 0.06
            : 1.0 - aBeat.y * waver;
          vTint = aTint * beat;
          float size = aSize * projectionMatrix[1][1] * uHeight * 0.5 / max(-eye.z, 0.1);
          gl_PointSize = clamp(size, 2.0, 110.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vTint;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          float glow = exp(-r * r * 16.0) + 0.16 * exp(-r * 3.4) * (1.0 - smoothstep(0.6, 1.0, r));
          gl_FragColor = vec4(vTint * glow, 1.0);
          #include <colorspace_fragment>
        }
      `,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
  );
  points.frustumCulled = false;
  return points;
}

interface DriftOptions {
  count: number;
  rise: number;
  sway: number;
  wind: Vector3;
  rate: number;
  size: number;
  tint: [number, number, number];
  seed: number;
}

export function drift(
  origin: (rand: () => number) => Vector3,
  options: DriftOptions,
  shared: Shared
): Points {
  const rand = seeded(options.seed);
  const positions: number[] = [];
  const seeds: number[] = [];
  for (let i = 0; i < options.count; i++) {
    const at = origin(rand);
    positions.push(at.x, at.y, at.z);
    seeds.push(rand(), rand(), rand(), rand());
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aSeed", new Float32BufferAttribute(seeds, 4));
  const points = new Points(
    geometry,
    new ShaderMaterial({
      uniforms: {
        uTime: shared.time,
        uHeight: shared.height,
        uRise: { value: options.rise },
        uSway: { value: options.sway },
        uWind: { value: options.wind },
        uRate: { value: options.rate },
        uSize: { value: options.size },
        uTint: { value: new Vector3(...options.tint) },
      },
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime;
        uniform float uHeight;
        uniform float uRise;
        uniform float uSway;
        uniform vec3 uWind;
        uniform float uRate;
        uniform float uSize;
        varying float vLife;
        void main() {
          float age = fract(uTime * uRate * (0.6 + 0.8 * aSeed.x) + aSeed.y);
          float turn = age * 6.0 + aSeed.z * 6.283;
          vec3 at = position + uWind * age;
          at += vec3(sin(turn), 0.0, cos(turn * 0.8)) * uSway * age;
          at.y += uRise * (0.35 + 0.65 * aSeed.w) * age;
          vec4 eye = modelViewMatrix * vec4(at, 1.0);
          gl_Position = projectionMatrix * eye;
          vLife = smoothstep(0.0, 0.08, age) * pow(1.0 - age, 1.5) * (0.4 + 0.6 * aSeed.z);
          float size = uSize * (0.5 + aSeed.w) * projectionMatrix[1][1] * uHeight * 0.5 / max(-eye.z, 0.1);
          gl_PointSize = clamp(size, 1.5, 40.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uTint;
        varying float vLife;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          gl_FragColor = vec4(uTint * vLife * (1.0 - smoothstep(0.1, 1.0, r)), 1.0);
          #include <colorspace_fragment>
        }
      `,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
  );
  points.frustumCulled = false;
  points.layers.set(STILL_LAYER);
  return points;
}

export async function glowingLine(
  points: Vector3[],
  base: Color,
  time: { value: number },
  radius: number,
  segments: number,
  gain: number,
  step: Step
): Promise<Group> {
  const curve = new CatmullRomCurve3(points, true, "centripetal");
  const makeMaterial = (strength: number) =>
    new ShaderMaterial({
      uniforms: {
        uTime: time,
        uStrength: { value: strength * gain },
        uBase: { value: base },
        uPulse: { value: PULSE },
      },
      vertexShader: /* glsl */ `
        varying float vAlong;
        void main() {
          vAlong = uv.x;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uStrength;
        uniform vec3 uBase;
        uniform vec3 uPulse;
        varying float vAlong;
        void main() {
          vec3 color = uBase * 0.66;
          for (int i = 0; i < 3; i++) {
            float head = fract(uTime * 0.024 + float(i) / 3.0);
            float behind = fract(head - vAlong);
            color += uPulse * exp(-behind * 70.0) * 0.6;
          }
          gl_FragColor = vec4(color * uStrength, 1.0);
          #include <colorspace_fragment>
        }
      `,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    });

  const group = new Group();
  const halo = new Mesh(
    new TubeGeometry(curve, Math.round(segments / 2), radius * 2.3, 6, true),
    makeMaterial(0.12)
  );
  halo.renderOrder = -1;
  await step();
  group.add(
    halo,
    new Mesh(
      new TubeGeometry(curve, segments, radius, 6, true),
      makeMaterial(1)
    )
  );
  return group;
}
