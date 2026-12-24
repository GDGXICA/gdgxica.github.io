import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CanvasTexture,
  ConeGeometry,
  CatmullRomCurve3,
  Color,
  Float32BufferAttribute,
  FogExp2,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  DoubleSide,
  PerspectiveCamera,
  Points,
  PointsMaterial,
  Scene,
  ShaderMaterial,
  PlaneGeometry,
  Shape,
  ShapeGeometry,
  SphereGeometry,
  UniformsLib,
  UniformsUtils,
  TubeGeometry,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { COLIBRI_POINTS } from "@/lib/colibri";

export type SceneVariant = "colibri" | "huacachina";

export interface SceneController {
  setVariant: (variant: SceneVariant) => Promise<void>;
  dispose: () => void;
}

interface Options {
  still: boolean;
  onReady: () => void;
  onLost: () => void;
  onFrozen: () => void;
  anchor?: HTMLElement | null;
  variant: SceneVariant;
}

const SLOW_FRAME_MS = 38;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const NIGHT = new Color("#070b16");
const OCHRE = new Color("#d4ad62");
const SHORE = new Color("#e9dcc0");
const PULSE = new Color("#fff1d2");

const FRAMING: Record<
  SceneVariant,
  { extent: number; elevation: number; maxZoom: number }
> = {
  colibri: { extent: 110, elevation: 22, maxZoom: 1 },
  huacachina: { extent: 128, elevation: 24, maxZoom: 2 },
};

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

function buildStars(count: number): Points {
  const positions: number[] = [];
  let seed = 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  for (let i = 0; i < count; i++) {
    const theta = rand() * Math.PI * 2;
    const phi = Math.acos(1 - rand() * 0.92);
    const r = 420;
    positions.push(
      r * Math.sin(phi) * Math.cos(theta),
      r * Math.cos(phi) + 4,
      r * Math.sin(phi) * Math.sin(theta)
    );
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  return new Points(
    geometry,
    new PointsMaterial({
      color: "#ecebe2",
      size: 1.6,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
      fog: false,
    })
  );
}

function glowingLine(
  points: Vector3[],
  base: Color,
  time: { value: number },
  radius: number,
  segments: number
): Group {
  const curve = new CatmullRomCurve3(points, true, "centripetal");
  const makeMaterial = (strength: number) =>
    new ShaderMaterial({
      uniforms: {
        uTime: time,
        uStrength: { value: strength },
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
          vec3 color = uBase * 0.62;
          for (int i = 0; i < 4; i++) {
            float head = fract(uTime * 0.03 + float(i) * 0.25);
            float behind = fract(head - vAlong);
            color += uPulse * exp(-behind * 60.0) * 1.5;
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
  group.add(
    halo,
    new Mesh(
      new TubeGeometry(curve, segments, radius, 6, true),
      makeMaterial(1)
    )
  );
  return group;
}

function pampaHeight(x: number, z: number): number {
  const dunes =
    4.2 * Math.sin(x * 0.04 + z * 0.018) +
    2.6 * Math.sin(z * 0.06 - x * 0.028) +
    0.9 * Math.sin((x + z) * 0.11);
  return dunes * smooth(52, 97, Math.hypot(x, z)) - 0.4;
}

async function buildPampa(
  time: { value: number },
  small: boolean,
  step: () => Promise<void>
): Promise<Site> {
  const group = new Group();
  const size = 420;
  const half = size / 2;

  const steps = small ? 120 : 190;
  const points: number[] = [];
  for (let i = 0; i <= steps; i++) {
    for (let j = 0; j <= steps; j++) {
      const x = -half + (i / steps) * size;
      const z = -half + (j / steps) * size;
      points.push(x, pampaHeight(x, z), z);
    }
  }
  const pointsGeometry = new BufferGeometry();
  pointsGeometry.setAttribute(
    "position",
    new Float32BufferAttribute(points, 3)
  );
  group.add(
    new Points(
      pointsGeometry,
      new PointsMaterial({
        color: "#8a93a6",
        size: small ? 1.4 : 0.38,
        sizeAttenuation: !small,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    )
  );
  await step();

  const spacing = 10;
  const sample = small ? 4 : 2.5;
  const lines: number[] = [];
  for (let a = -half; a <= half; a += spacing) {
    for (let b = -half; b < half; b += sample) {
      lines.push(a, pampaHeight(a, b) + 0.05, b);
      lines.push(a, pampaHeight(a, b + sample) + 0.05, b + sample);
      lines.push(b, pampaHeight(b, a) + 0.05, a);
      lines.push(b + sample, pampaHeight(b + sample, a) + 0.05, a);
    }
  }
  const gridGeometry = new BufferGeometry();
  gridGeometry.setAttribute("position", new Float32BufferAttribute(lines, 3));
  group.add(
    new LineSegments(
      gridGeometry,
      new LineBasicMaterial({
        color: "#3b4c6b",
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    )
  );
  await step();

  group.add(
    glowingLine(
      COLIBRI_POINTS.map(([x, y]) => new Vector3(x, 0.2, -y)),
      OCHRE,
      time,
      0.3,
      3600
    )
  );
  return { group };
}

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

function oasisHeight(x: number, z: number): number {
  const r = Math.hypot(x, z * 0.82);
  const a = Math.atan2(z, x);
  const crest = 138 + 14 * Math.sin(3 * a + 0.7) + 7 * Math.sin(7 * a + 2.1);
  const peak = 30 + 9 * Math.sin(2 * a + 0.9) + 6 * Math.sin(5 * a + 1.7);
  const inner = duneRing(r, 62, crest, peak);
  const crest2 = 236 + 22 * Math.sin(4 * a + 1.1) + 9 * Math.sin(9 * a);
  const peak2 = 24 + 8 * Math.sin(3 * a + 2.4);
  const outer = duneRing(r, crest + 18, crest2, peak2);
  const slopes = smooth(62, 100, r);
  const ripples =
    slopes *
    (2.2 * Math.sin(x * 0.07 + z * 0.03) +
      1.3 * Math.sin(z * 0.11 - x * 0.05) +
      0.6 * Math.sin((x - z) * 0.19));
  return Math.max(inner, outer) + ripples - 0.4;
}

function heightGrid(
  height: (x: number, z: number) => number,
  size: number,
  steps: number
): number[][] {
  const half = size / 2;
  const cell = size / steps;
  const h: number[][] = [];
  for (let i = 0; i <= steps; i++) {
    h[i] = [];
    for (let j = 0; j <= steps; j++) {
      h[i][j] = height(-half + i * cell, -half + j * cell);
    }
  }
  return h;
}

function contours(
  h: number[][],
  size: number,
  steps: number,
  levels: number[],
  out: number[]
): void {
  const half = size / 2;
  const cell = size / steps;
  const lift = 0.06;
  for (const level of levels) {
    for (let i = 0; i < steps; i++) {
      for (let j = 0; j < steps; j++) {
        const va = h[i][j] - level;
        const vb = h[i + 1][j] - level;
        const vc = h[i + 1][j + 1] - level;
        const vd = h[i][j + 1] - level;
        const x0 = -half + i * cell;
        const z0 = -half + j * cell;
        const crossings: [number, number][] = [];
        const edge = (
          v1: number,
          v2: number,
          p1: [number, number],
          p2: [number, number]
        ) => {
          if (v1 < 0 === v2 < 0) return;
          const t = v1 / (v1 - v2);
          crossings.push([
            p1[0] + (p2[0] - p1[0]) * t,
            p1[1] + (p2[1] - p1[1]) * t,
          ]);
        };
        edge(va, vb, [x0, z0], [x0 + cell, z0]);
        edge(vb, vc, [x0 + cell, z0], [x0 + cell, z0 + cell]);
        edge(vc, vd, [x0 + cell, z0 + cell], [x0, z0 + cell]);
        edge(vd, va, [x0, z0 + cell], [x0, z0]);
        for (let k = 0; k + 1 < crossings.length; k += 2) {
          out.push(crossings[k][0], level + lift, crossings[k][1]);
          out.push(crossings[k + 1][0], level + lift, crossings[k + 1][1]);
        }
      }
    }
  }
}

const LAGOON_SCALE = 3.2;

const LAGOON: readonly [number, number][] = [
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

interface Site {
  group: Group;
  update?: (seconds: number) => void;
}

function dotTexture(): CanvasTexture {
  const size = 64;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const glow = ctx.createRadialGradient(
    size / 2,
    size / 2,
    0,
    size / 2,
    size / 2,
    size / 2
  );
  glow.addColorStop(0, "rgba(255,255,255,1)");
  glow.addColorStop(0.25, "rgba(255,255,255,0.85)");
  glow.addColorStop(1, "rgba(255,255,255,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  return new CanvasTexture(canvas);
}

function seeded(seed: number) {
  return () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
}

function lineSet() {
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

function buildPalms(count: number): Group {
  const rand = seeded(23);
  const trunks = lineSet();
  const crowns = lineSet();
  const rx = 8 * LAGOON_SCALE;
  const rz = 17.5 * LAGOON_SCALE;
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);

  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + rand() * 0.22;
    const k = 1.14 + rand() * 0.36;
    const x = Math.cos(angle) * rx * k;
    const z = Math.sin(angle) * rz * k;
    const base = v(x, Math.max(0, oasisHeight(x, z)), z);
    const height = 8 + rand() * 4.5;
    const leanAngle = rand() * Math.PI * 2;
    const lean = 1 + rand() * 1.6;
    const lx = Math.cos(leanAngle);
    const lz = Math.sin(leanAngle);
    const axis = (t: number) =>
      v(
        base.x + lx * lean * t * t,
        base.y + height * t,
        base.z + lz * lean * t * t
      );

    const radius = (t: number) => 0.32 - 0.1 * t;
    const sideX = -lz;
    const sideZ = lx;
    for (const side of [-1, 1]) {
      trunks.curve((t) => {
        const c = axis(t);
        return v(
          c.x + sideX * radius(t) * side,
          c.y,
          c.z + sideZ * radius(t) * side
        );
      }, 6);
    }
    for (let r = 1; r < 9; r++) {
      const t = r / 9;
      const c = axis(t);
      const w = radius(t);
      trunks.add(
        v(c.x - sideX * w, c.y - 0.06, c.z - sideZ * w),
        v(c.x + sideX * w, c.y + 0.06, c.z + sideZ * w)
      );
    }

    const top = axis(1);
    const fronds = 9 + Math.floor(rand() * 3);
    for (let f = 0; f < fronds; f++) {
      const dir = (f / fronds) * Math.PI * 2 + rand() * 0.35;
      const dx = Math.cos(dir);
      const dz = Math.sin(dir);
      const young = rand() < 0.22;
      const reach = height * (young ? 0.3 : 0.44 + rand() * 0.1);
      const lift = young ? 1.1 : 0.75;
      const droop = young ? 0.55 : 0.95 + rand() * 0.25;
      const midrib = (s: number) =>
        v(
          top.x + dx * reach * s,
          top.y + reach * (lift * s - droop * s * s),
          top.z + dz * reach * s
        );
      crowns.curve(midrib, 6);
      const leaflets = young ? 5 : 9;
      for (let l = 1; l <= leaflets; l++) {
        const s = 0.14 + (l / (leaflets + 1)) * 0.84;
        const at = midrib(s);
        const length = reach * 0.22 * (1 - s * 0.55);
        for (const side of [-1, 1]) {
          const ox = -dz * side;
          const oz = dx * side;
          crowns.add(
            at,
            v(
              at.x + (ox * 0.92 + dx * 0.3) * length,
              at.y - length * 0.32,
              at.z + (oz * 0.92 + dz * 0.3) * length
            )
          );
        }
      }
    }
  }

  const group = new Group();
  group.add(trunks.build("#8a6a3e", 0.9), crowns.build("#93a86c", 0.92));
  return group;
}

function buggyFrame(): BufferGeometry {
  const lines = lineSet();
  const v = (x: number, y: number, z: number) => new Vector3(x, y, z);
  const loop = (points: Vector3[]) =>
    points.forEach((p, i) => lines.add(p, points[(i + 1) % points.length]));

  const wheel = (x: number, z: number, r: number) => {
    const y = r;
    lines.curve(
      (t) =>
        v(
          x,
          y + Math.cos(t * Math.PI * 2) * r,
          z + Math.sin(t * Math.PI * 2) * r
        ),
      14
    );
    lines.curve(
      (t) =>
        v(
          x,
          y + Math.cos(t * Math.PI * 2) * r * 0.45,
          z + Math.sin(t * Math.PI * 2) * r * 0.45
        ),
      8
    );
  };
  wheel(-1.25, 1.35, 0.5);
  wheel(1.25, 1.35, 0.5);
  wheel(-1.3, -1.35, 0.62);
  wheel(1.3, -1.35, 0.62);

  const floor = 0.62;
  loop([
    v(-0.9, floor, -1.9),
    v(0.9, floor, -1.9),
    v(0.9, floor, 1.3),
    v(0.45, floor + 0.15, 2.15),
    v(-0.45, floor + 0.15, 2.15),
    v(-0.9, floor, 1.3),
  ]);
  lines.add(v(-1.25, 0.5, 1.35), v(1.25, 0.5, 1.35));
  lines.add(v(-1.3, 0.62, -1.35), v(1.3, 0.62, -1.35));

  const rearL = v(-0.85, floor, -0.65);
  const rearR = v(0.85, floor, -0.65);
  const rearTopL = v(-0.7, 2.05, -0.45);
  const rearTopR = v(0.7, 2.05, -0.45);
  const frontL = v(-0.85, floor, 0.8);
  const frontR = v(0.85, floor, 0.8);
  const frontTopL = v(-0.62, 1.75, 0.35);
  const frontTopR = v(0.62, 1.75, 0.35);
  lines.add(rearL, rearTopL);
  lines.add(rearTopL, rearTopR);
  lines.add(rearTopR, rearR);
  lines.add(frontL, frontTopL);
  lines.add(frontTopL, frontTopR);
  lines.add(frontTopR, frontR);
  lines.add(rearTopL, frontTopL);
  lines.add(rearTopR, frontTopR);
  lines.add(rearTopL, frontTopR);
  lines.add(v(-0.88, 1.15, -0.6), v(-0.88, 1.1, 0.75));
  lines.add(v(0.88, 1.15, -0.6), v(0.88, 1.1, 0.75));

  for (const sx of [-0.4, 0.4]) {
    lines.add(v(sx - 0.25, floor + 0.3, 0.1), v(sx + 0.25, floor + 0.3, 0.1));
    lines.add(v(sx - 0.25, floor + 0.3, 0.1), v(sx - 0.25, floor + 1.0, -0.3));
    lines.add(v(sx + 0.25, floor + 0.3, 0.1), v(sx + 0.25, floor + 1.0, -0.3));
    lines.add(v(sx - 0.25, floor + 1.0, -0.3), v(sx + 0.25, floor + 1.0, -0.3));
  }

  loop([
    v(-0.6, floor, -1.15),
    v(0.6, floor, -1.15),
    v(0.6, floor + 0.65, -1.15),
    v(-0.6, floor + 0.65, -1.15),
  ]);
  loop([
    v(-0.6, floor + 0.65, -1.15),
    v(0.6, floor + 0.65, -1.15),
    v(0.6, floor + 0.65, -1.85),
    v(-0.6, floor + 0.65, -1.85),
  ]);
  lines.curve(
    (t) =>
      v(
        Math.cos(t * Math.PI * 2) * 0.42,
        floor + 0.7,
        -1.5 + Math.sin(t * Math.PI * 2) * 0.32
      ),
    10
  );

  lines.add(v(-0.62, 1.82, 0.38), v(0.62, 1.82, 0.38));

  return lines.build("#e9dcc0", 0.9).geometry;
}

function buildBuggies(count: number, small: boolean): Site {
  const rand = seeded(41);
  const TRAIL = 54;
  const SCALE = 0.8;
  const paths = Array.from({ length: count }, () => ({
    radius: 98 + rand() * 34,
    wave: 6 + rand() * 9,
    phase: rand() * Math.PI * 2,
    start: rand(),
    dir: rand() < 0.5 ? -1 : 1,
    speed: 0.009 + rand() * 0.007,
  }));
  const at = (path: (typeof paths)[number], u: number, into: Vector3) => {
    const theta = u * Math.PI * 2;
    const r =
      path.radius +
      path.wave * Math.sin(3 * theta + path.phase) +
      0.4 * path.wave * Math.sin(5 * theta + 2 * path.phase);
    const x = r * Math.cos(theta) * 0.85;
    const z = r * Math.sin(theta);
    return into.set(x, oasisHeight(x, z) + 0.05, z);
  };

  const frameGeometry = buggyFrame();
  const frameMaterial = new LineBasicMaterial({
    color: "#e9dcc0",
    transparent: true,
    opacity: 0.92,
    depthWrite: false,
  });
  const dot = dotTexture();
  const headGeometry = new BufferGeometry();
  headGeometry.setAttribute(
    "position",
    new Float32BufferAttribute(
      [-0.42, 1.0, 2.2, 0.42, 1.0, 2.2, 0, 1.85, 0.42],
      3
    )
  );
  const headMaterial = new PointsMaterial({
    color: "#fff0cc",
    map: dot,
    size: small ? 5 : 6,
    sizeAttenuation: false,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const tailGeometry = new BufferGeometry();
  tailGeometry.setAttribute(
    "position",
    new Float32BufferAttribute([-0.55, 0.95, -1.95, 0.55, 0.95, -1.95], 3)
  );
  const tailMaterial = new PointsMaterial({
    color: "#ff4a3a",
    map: dot,
    size: small ? 3 : 4,
    sizeAttenuation: false,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
  });
  const BEAM = 11;
  const beamGeometry = new ConeGeometry(2.6, BEAM, 18, 1, true);
  beamGeometry.translate(0, -BEAM / 2, 0);
  beamGeometry.rotateX(-Math.PI / 2);
  beamGeometry.rotateX(0.16);
  beamGeometry.translate(0, 1.0, 2.2);
  const beamMaterial = new ShaderMaterial({
    uniforms: { uLength: { value: BEAM } },
    vertexShader: /* glsl */ `
      uniform float uLength;
      varying float vAlong;
      void main() {
        vAlong = clamp((position.z - 2.2) / uLength, 0.0, 1.0);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      varying float vAlong;
      void main() {
        float a = pow(1.0 - vAlong, 1.6) * 0.16;
        gl_FragColor = vec4(vec3(1.0, 0.86, 0.58) * a, 1.0);
        #include <colorspace_fragment>
      }
    `,
    side: DoubleSide,
    transparent: true,
    blending: AdditiveBlending,
    depthWrite: false,
  });

  const group = new Group();
  const buggies = paths.map(() => {
    const buggy = new Group();
    buggy.add(
      new LineSegments(frameGeometry, frameMaterial),
      new Mesh(beamGeometry, beamMaterial),
      new Points(headGeometry, headMaterial),
      new Points(tailGeometry, tailMaterial)
    );
    buggy.scale.setScalar(SCALE);
    group.add(buggy);
    return buggy;
  });

  const segments = count * (TRAIL - 1);
  const trailPositions = new Float32Array(segments * 2 * 3);
  const trailColors = new Float32Array(segments * 2 * 3);
  const sand = new Color("#e9c98a");
  for (let b = 0; b < count; b++) {
    for (let k = 0; k < TRAIL - 1; k++) {
      for (let end = 0; end < 2; end++) {
        const fade = 1.2 * Math.pow(1 - (k + end) / TRAIL, 1.3);
        const o = ((b * (TRAIL - 1) + k) * 2 + end) * 3;
        trailColors[o] = sand.r * fade;
        trailColors[o + 1] = sand.g * fade;
        trailColors[o + 2] = sand.b * fade;
      }
    }
  }
  const trailGeometry = new BufferGeometry();
  trailGeometry.setAttribute(
    "position",
    new Float32BufferAttribute(trailPositions, 3)
  );
  trailGeometry.setAttribute(
    "color",
    new Float32BufferAttribute(trailColors, 3)
  );
  group.add(
    new LineSegments(
      trailGeometry,
      new LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
      })
    )
  );

  const point = new Vector3();
  const ahead = new Vector3();
  const update = (seconds: number) => {
    const trailAttr = trailGeometry.getAttribute("position");
    paths.forEach((path, b) => {
      const u = path.start + path.dir * path.speed * seconds;
      at(path, u, point);
      at(path, u + path.dir * 0.004, ahead);
      buggies[b].position.copy(point);
      buggies[b].lookAt(ahead);
      for (let k = 0; k < TRAIL - 1; k++) {
        for (let end = 0; end < 2; end++) {
          at(path, u - path.dir * (0.004 + (k + end) * 0.0018), point);
          trailAttr.setXYZ(
            (b * (TRAIL - 1) + k) * 2 + end,
            point.x,
            point.y + 0.3,
            point.z
          );
        }
      }
    });
    trailAttr.needsUpdate = true;
  };
  update(0);
  return { group, update };
}

const GLSL_NOISE = /* glsl */ `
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

const LAKE_RADII = () => new Vector2(8 * LAGOON_SCALE, 18 * LAGOON_SCALE);

function buildSand(size: number, steps: number, time: { value: number }): Mesh {
  const geometry = new PlaneGeometry(size, size, steps, steps);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    position.setY(i, oasisHeight(position.getX(i), position.getZ(i)));
  }
  geometry.computeVertexNormals();

  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      { uLake: { value: LAKE_RADII() } },
    ]),
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vNormal;
      varying vec2 vGround;
      void main() {
        vNormal = normal;
        vGround = position.xz;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform vec2 uLake;
      varying vec3 vNormal;
      varying vec2 vGround;
      ${GLSL_NOISE}
      void main() {
        vec3 moon = normalize(vec3(-0.45, 0.55, -0.5));
        vec3 n = normalize(vNormal);
        float shade = smoothstep(0.02, 0.62, max(dot(n, moon), 0.0));
        float flatness = smoothstep(0.55, 0.95, n.y);

        float bend = noise(vGround * 0.04) * 8.0 + noise(vGround * 0.13) * 2.0;
        float r1 = sin(dot(vGround, normalize(vec2(0.8, 0.35))) * 2.6 + bend);
        float r2 = sin(dot(vGround, normalize(vec2(0.2, 1.0))) * 4.1 + bend * 1.3);
        float ripple = mix(r1, r2, smoothstep(0.35, 0.75, noise(vGround * 0.02 + 3.1)));
        float crest = smoothstep(0.62, 1.0, ripple);

        float patchy = noise(vGround * 0.015 + 7.0);
        vec3 sand = mix(vec3(0.05, 0.037, 0.019), vec3(0.062, 0.04, 0.02), patchy);
        vec3 color = sand * (0.2 + 1.1 * shade);
        color *= 1.0 + (0.16 * ripple + 0.3 * crest) * flatness;

        float d = length(vGround / uLake);
        float wet = 1.0 - smoothstep(0.98, 1.4, d);
        color = mix(color, vec3(0.011, 0.013, 0.014), wet * 0.7);

        color += (hash(floor(vGround * 10.0)) - 0.5) * 0.005;
        vec2 cell = floor(vGround * 0.9);
        float seed = hash(cell + 17.0);
        vec2 local = fract(vGround * 0.9) - 0.5 - (vec2(hash(cell + 3.0), hash(cell + 5.0)) - 0.5) * 0.6;
        float speck = smoothstep(0.1, 0.0, length(local));
        float twinkle = 0.5 + 0.5 * sin(uTime * 2.2 + seed * 60.0);
        color += vec3(0.32, 0.29, 0.22) * step(0.985, seed) * speck * twinkle * shade * 0.6;

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  material.uniforms.uTime = time;
  return new Mesh(geometry, material);
}

function waterMaterial(time: { value: number }): ShaderMaterial {
  return new ShaderMaterial({
    uniforms: { uTime: time, uLake: { value: LAKE_RADII() } },
    side: DoubleSide,
    vertexShader: /* glsl */ `
      varying vec2 vPos;
      varying vec3 vWorld;
      void main() {
        vPos = position.xy;
        vec4 world = modelMatrix * vec4(position, 1.0);
        vWorld = world.xyz;
        gl_Position = projectionMatrix * viewMatrix * world;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uLake;
      varying vec2 vPos;
      varying vec3 vWorld;
      ${GLSL_NOISE}
      void main() {
        float n = noise(vPos * 0.12 + vec2(uTime * 0.05, -uTime * 0.03));
        vec3 color = mix(vec3(0.003, 0.011, 0.02), vec3(0.006, 0.028, 0.036), n);

        vec3 toEye = normalize(cameraPosition - vWorld);
        float fresnel = pow(1.0 - max(toEye.y, 0.0), 3.0);
        color = mix(color, vec3(0.016, 0.026, 0.048), fresnel * 0.5);

        float warp = noise(vPos * 0.22 + uTime * 0.08) * 6.0;
        float crest = sin((vPos.y * 0.8 + vPos.x * 0.3) * 1.6 + warp - uTime * 1.2);
        float broken = smoothstep(0.4, 0.75, noise(vPos * 0.45 - uTime * 0.12));
        color += vec3(0.03, 0.065, 0.075) * smoothstep(0.86, 1.0, crest) * broken;

        float d = length(vPos / uLake);
        float foam = smoothstep(0.8, 0.98, d) * (0.45 + 0.55 * noise(vPos * 0.7 + uTime * 0.25));
        color += vec3(0.06, 0.07, 0.07) * foam;

        vec2 g = vPos - vec2(uLake.x * 0.3, uLake.y * 0.25);
        float streak = exp(-(g.x * g.x * 0.06 + g.y * g.y * 0.005));
        float shimmer = 0.5 + 0.5 * sin(vPos.y * 2.6 - uTime * 2.4 + n * 6.0);
        color += vec3(0.85, 0.8, 0.66) * streak * shimmer * 0.55;

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
      }
    `,
  });
}

function buildSkyGlow(): Mesh {
  return new Mesh(
    new SphereGeometry(900, 32, 16),
    new ShaderMaterial({
      side: BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vec3 zenith = vec3(0.0021, 0.0034, 0.008);
          vec3 horizon = vec3(0.011, 0.016, 0.032);
          float h = smoothstep(-0.05, 0.35, vDir.y);
          gl_FragColor = vec4(mix(horizon, zenith, h), 1.0);
          #include <colorspace_fragment>
        }
      `,
    })
  );
}

async function buildOasis(
  time: { value: number },
  small: boolean,
  step: () => Promise<void>
): Promise<Site> {
  const group = new Group();
  const size = 600;
  const steps = small ? 200 : 320;

  const minor: number[] = [];
  const index: number[] = [];
  for (let level = 3; level <= 60; level += 3) {
    (level % 15 === 0 ? index : minor).push(level);
  }

  const sky = buildSkyGlow();
  sky.renderOrder = -10;
  group.add(sky);

  group.add(buildSand(size, small ? 180 : 300, time));
  await step();

  const grid = heightGrid(oasisHeight, size, steps);
  await step();
  const addContours = async (
    levels: number[],
    color: string,
    opacity: number
  ) => {
    const segments: number[] = [];
    for (let i = 0; i < levels.length; i += 4) {
      contours(grid, size, steps, levels.slice(i, i + 4), segments);
      await step();
    }
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(segments, 3));
    group.add(
      new LineSegments(
        geometry,
        new LineBasicMaterial({
          color,
          transparent: true,
          opacity,
          depthWrite: false,
        })
      )
    );
  };
  await addContours(minor, "#6b5a36", 0.36);
  await addContours(index, "#c9a35a", 0.85);

  const shape = new Shape(
    LAGOON.map(([x, z]) => new Vector2(x * LAGOON_SCALE, z * LAGOON_SCALE))
  );
  const water = new Mesh(new ShapeGeometry(shape, 32), waterMaterial(time));
  water.rotation.x = Math.PI / 2;
  water.position.y = 0.04;
  group.add(water);

  const rand = seeded(11);
  const ring: number[] = [];
  for (let i = 0; i < 90; i++) {
    const angle = rand() * Math.PI * 2;
    const r = (21 + rand() * 8) * LAGOON_SCALE;
    const x = Math.cos(angle) * r * 0.8;
    const z = Math.sin(angle) * r;
    ring.push(x, Math.max(0, oasisHeight(x, z)) + 0.3, z);
  }
  const ringGeometry = new BufferGeometry();
  ringGeometry.setAttribute("position", new Float32BufferAttribute(ring, 3));
  group.add(
    new Points(
      ringGeometry,
      new PointsMaterial({
        color: "#c9b27a",
        map: dotTexture(),
        size: small ? 3 : 1.6,
        sizeAttenuation: !small,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      })
    )
  );

  group.add(buildPalms(small ? 34 : 54));
  await step();

  group.add(
    glowingLine(
      LAGOON.map(
        ([x, z]) => new Vector3(x * LAGOON_SCALE, 0.2, z * LAGOON_SCALE)
      ),
      SHORE,
      time,
      0.24,
      900
    )
  );
  await step();

  const buggies = buildBuggies(small ? 5 : 7, small);
  group.add(buggies.group);
  return { group, update: buggies.update };
}

export function mountDesertScene(
  canvas: HTMLCanvasElement,
  { still, onReady, onLost, onFrozen, anchor, variant: initial }: Options
): SceneController {
  const host = canvas.parentElement ?? canvas;
  const small = window.matchMedia("(max-width: 767px)").matches;
  const pixelBudget = small ? 1_200_000 : 2_000_000;
  const ratioCap = small ? 1.25 : 1.75;

  const renderer = new WebGLRenderer({
    canvas,
    antialias: small,
    powerPreference: "low-power",
    failIfMajorPerformanceCaveat: true,
  });
  renderer.setClearColor(NIGHT, 1);

  const scene = new Scene();
  scene.background = NIGHT;
  scene.fog = new FogExp2(NIGHT, small ? 0.0055 : 0.0042);
  scene.add(buildStars(small ? 700 : 1500));

  const time = { value: 0 };
  const camera = new PerspectiveCamera(38, 1, 0.5, 1200);
  const BASE_DISTANCE = 165;

  let composer: EffectComposer | null = null;
  if (!small) {
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(
      new UnrealBloomPass(new Vector2(256, 256), 0.55, 0.35, 0.62)
    );
    composer.addPass(new OutputPass());
  }
  const dropComposer = () => {
    composer?.passes.forEach((pass) => pass.dispose());
    composer?.dispose();
    composer = null;
  };

  const sites: Partial<Record<SceneVariant, Site>> = {};
  const building: Partial<Record<SceneVariant, Promise<void>>> = {};
  let variant = initial;
  let wanted = initial;
  let disposed = false;
  let lost = false;
  let started = false;
  let frozen = still;
  let pending = 0;

  const guard = () => {
    if (disposed || lost) throw new Error("scene released");
  };
  const step = async () => {
    await pause();
    guard();
  };

  const build = async (next: SceneVariant) => {
    pending += 1;
    try {
      const site = await (next === "colibri"
        ? buildPampa(time, small, step)
        : buildOasis(time, small, step));
      guard();
      site.group.visible = false;
      scene.add(site.group);
      renderer.setRenderTarget(composer ? composer.readBuffer : null);
      const compiled = renderer.compileAsync(scene, camera);
      renderer.setRenderTarget(null);
      await compiled;
      guard();
      sites[next] = site;
    } finally {
      pending -= 1;
    }
  };
  const ensure = (next: SceneVariant): Promise<void> => {
    building[next] ??= build(next);
    return building[next]!;
  };

  const place = { x: 0.5, y: 0.5 };
  let scale = 1;
  const resize = () => {
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height) return;
    const budgeted = Math.min(
      ratioCap,
      Math.sqrt(pixelBudget / (width * height))
    );
    const ratio =
      Math.min(window.devicePixelRatio, Math.max(0.5, budgeted)) * scale;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    if (composer) {
      composer.setPixelRatio(ratio);
      composer.setSize(width, height);
    }
    camera.aspect = width / height;
    if (anchor) {
      const box = anchor.getBoundingClientRect();
      const frame = host.getBoundingClientRect();
      place.x = (box.left + box.width / 2 - frame.left) / width;
      place.y = (box.top + box.height / 2 - frame.top) / height;
      const fov = (camera.fov * Math.PI) / 180;
      const subjectPx =
        (FRAMING[variant].extent * height) /
        (2 * BASE_DISTANCE * Math.tan(fov / 2));
      const target = Math.min(box.width, box.height * 1.4) * 0.9;
      camera.zoom = Math.min(FRAMING[variant].maxZoom, target / subjectPx);
    }
    camera.setViewOffset(
      width,
      height,
      (0.5 - place.x) * width,
      (0.5 - place.y) * height,
      width,
      height
    );
    camera.updateProjectionMatrix();
  };
  resize();

  const activate = (next: SceneVariant) => {
    variant = next;
    (Object.keys(sites) as SceneVariant[]).forEach((key) => {
      sites[key]!.group.visible = key === next;
    });
    resize();
  };

  const pointer = { x: 0, y: 0 };
  const eased = { x: 0, y: 0 };
  let rise = 0;
  let origin = performance.now();

  const aim = (now: number) => {
    const intro = still ? 1 : Math.min(1, (now - origin) / 2600);
    const settle = 1 - Math.pow(1 - intro, 3);
    const lift = rise * (2 - rise);
    const resting = FRAMING[variant].elevation;
    const elevationDeg = resting + 19 * (1 - settle) + 60 * lift;
    const elevation = (Math.min(elevationDeg, 86) * Math.PI) / 180;
    const drift = still ? 0 : Math.sin((now - origin) * 0.00005) * 0.12;
    const azimuth = 0.18 + drift + eased.x * 0.1;
    const distance = BASE_DISTANCE - 25 * lift + 20 * (1 - settle);
    camera.position.set(
      distance * Math.cos(elevation) * Math.sin(azimuth),
      distance * Math.sin(elevation) + eased.y * 2,
      distance * Math.cos(elevation) * Math.cos(azimuth)
    );
    camera.lookAt(0, 0, 0);
  };

  const onPointer = (event: PointerEvent) => {
    pointer.x = (event.clientX / window.innerWidth) * 2 - 1;
    pointer.y = (event.clientY / window.innerHeight) * 2 - 1;
  };
  const onScroll = () => {
    const rect = host.getBoundingClientRect();
    rise = Math.min(1, Math.max(0, -rect.top / Math.max(rect.height, 1)));
  };

  let frame = 0;
  let visible = true;
  let readySent = false;

  const render = (now: number) => {
    eased.x += (pointer.x - eased.x) * 0.04;
    eased.y += (pointer.y - eased.y) * 0.04;
    time.value = still ? 9 : (now - origin) / 1000;
    sites[variant]?.update?.(time.value);
    aim(now);
    if (composer) composer.render();
    else renderer.render(scene, camera);
    if (!readySent) {
      readySent = true;
      onReady();
    }
  };

  const savings: (() => void)[] = [];
  if (composer) savings.push(dropComposer);
  savings.push(() => {
    scale = 0.7;
    resize();
  });
  savings.push(() => {
    frozen = true;
    onFrozen();
  });
  const pace = { last: 0, frames: 0, total: 0, skip: 8, strikes: 0, tier: 0 };
  const restartPace = (skip: number) => {
    pace.last = 0;
    pace.frames = 0;
    pace.total = 0;
    pace.skip = skip;
  };
  const judge = (now: number) => {
    if (pending) {
      restartPace(8);
      return;
    }
    const delta = pace.last ? now - pace.last : 0;
    pace.last = now;
    if (!delta) return;
    if (pace.skip > 0) {
      pace.skip -= 1;
      return;
    }
    pace.frames += 1;
    pace.total += delta;
    const enough =
      pace.frames >= 45 || (pace.total >= 1500 && pace.frames >= 3);
    if (!enough) return;
    const slow = pace.total / pace.frames > SLOW_FRAME_MS;
    restartPace(8);
    pace.strikes = slow ? pace.strikes + 1 : 0;
    if (pace.strikes < 2) return;
    pace.strikes = 0;
    savings.shift()?.();
    pace.tier += 1;
    host.dataset.sceneTier = String(pace.tier);
  };

  const loop = (now: number) => {
    judge(now);
    render(now);
    if (!frozen && visible && !document.hidden) {
      frame = requestAnimationFrame(loop);
    } else {
      frame = 0;
    }
  };

  const wake = () => {
    if (!started || frozen || frame || !visible || document.hidden) return;
    restartPace(4);
    frame = requestAnimationFrame(loop);
  };
  const onVisibility = () => {
    restartPace(4);
    wake();
  };

  const io = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    wake();
  });
  io.observe(host);

  const ro = new ResizeObserver(() => {
    resize();
    if (started && !frame) render(performance.now());
  });
  ro.observe(host);

  const onContextLost = () => {
    lost = true;
    cancelAnimationFrame(frame);
    frame = 0;
    onLost();
  };
  canvas.addEventListener("webglcontextlost", onContextLost);

  const begin = async () => {
    await ensure(initial);
    if (disposed || lost) return;
    activate(initial);
    origin = performance.now();
    started = true;
    document.addEventListener("visibilitychange", onVisibility);
    if (still) {
      render(origin);
      return;
    }
    window.addEventListener("pointermove", onPointer, { passive: true });
    window.addEventListener("scroll", onScroll, { passive: true });
    onScroll();
    wake();
  };
  begin().catch(() => {
    if (!disposed) onLost();
  });

  return {
    async setVariant(next) {
      wanted = next;
      if (next === variant || disposed || lost) return;
      await ensure(next);
      if (disposed || lost || wanted !== next || !sites[next]) return;
      activate(next);
      restartPace(8);
      if (started && !frame) render(performance.now());
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frame);
      io.disconnect();
      ro.disconnect();
      canvas.removeEventListener("webglcontextlost", onContextLost);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pointermove", onPointer);
      window.removeEventListener("scroll", onScroll);
      scene.traverse((object) => {
        const item = object as Partial<Mesh>;
        item.geometry?.dispose();
        const materials = Array.isArray(item.material)
          ? item.material
          : item.material
            ? [item.material]
            : [];
        materials.forEach((material) => {
          (material as PointsMaterial).map?.dispose();
          material.dispose();
        });
      });
      dropComposer();
      renderer.dispose();
      if (!lost) renderer.forceContextLoss();
    },
  };
}
