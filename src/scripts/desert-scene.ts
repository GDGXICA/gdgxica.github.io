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
  MeshBasicMaterial,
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
  Sprite,
  SpriteMaterial,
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
import { FXAAPass } from "three/examples/jsm/postprocessing/FXAAPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { COLIBRI_POINTS } from "@/lib/colibri";

export type ScenePlace = "colibri" | "huacachina";

export interface SceneController {
  orbit: (azimuth: number, pitch: number) => void;
  reset: () => void;
  dispose: () => void;
}

interface Options {
  place: ScenePlace;
  poster: HTMLImageElement;
  onLive: (live: boolean) => void;
  onFail: () => void;
}

const FULL_RATE_MS = 18;
const SLOW_FRAME_MS = 22;
const HOPELESS_FRAME_MS = 110;
const QUALITY = [1, 0.84, 0.7, 0.58];
const CLIMBS = 3;
const ORBIT_EASE_MS = 110;
const ORBIT_STEPS = 90;
const START_SECONDS = 9;
const PIXEL_BUDGET = 2_200_000;
const CROP = { x: 0.7, y: 0.6 };
const GLOW_SPAN = 150;

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const NIGHT = new Color("#070b16");
const HAZE = new Color().setRGB(0.0075, 0.0115, 0.025);
const OCHRE = new Color("#d4ad62");
const SHORE = new Color("#c9a35a");
const PULSE = new Color("#fff1d2");

const COLIBRI_AT = new Vector3(0, 0, 0);
const OASIS_AT = new Vector3(0, 0, -510);
const MOON = new Vector3(-0.33, 0.13, -0.93).normalize();

const ARRIVAL_AZIMUTH = 0.4;
const LANDING = { pitch: (11.5 * Math.PI) / 180, distance: 168, look: 9 };
const PASS_ANGLE = Math.PI / 2 - ARRIVAL_AZIMUTH;

const MOON_RISE = Math.tan(
  Math.asin(MOON.y) +
    Math.atan2(
      LANDING.distance * Math.sin(LANDING.pitch) - LANDING.look,
      LANDING.distance * Math.cos(LANDING.pitch)
    )
);

const mix = (a: number, b: number, t: number) => a + (b - a) * t;

const smooth = (edge0: number, edge1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};

function starField(
  count: number,
  size: number,
  opacity: number,
  band: boolean
): Points {
  const positions: number[] = [];
  let seed = band ? 19 : 7;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return seed / 2147483647;
  };
  const normal = new Vector3(0.42, 0.55, -0.72).normalize();
  const across = new Vector3(1, 0, 0).cross(normal).normalize();
  const along = normal.clone().cross(across).normalize();
  const point = new Vector3();
  const r = 420;
  for (let i = 0; i < count; i++) {
    if (band) {
      const turn = rand() * Math.PI * 2;
      const off = (rand() + rand() + rand() - 1.5) * 0.2;
      point
        .copy(across)
        .multiplyScalar(Math.cos(turn))
        .addScaledVector(along, Math.sin(turn))
        .addScaledVector(normal, off)
        .normalize();
      if (point.y < 0.005) continue;
    } else {
      const theta = rand() * Math.PI * 2;
      const phi = Math.acos(1 - rand() * 0.995);
      point.set(
        Math.sin(phi) * Math.cos(theta),
        Math.cos(phi),
        Math.sin(phi) * Math.sin(theta)
      );
    }
    positions.push(point.x * r, point.y * r + 4, point.z * r);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  return new Points(
    geometry,
    new PointsMaterial({
      color: band ? "#c8d2ee" : "#ecebe2",
      size,
      sizeAttenuation: false,
      transparent: true,
      opacity,
      depthWrite: false,
      fog: false,
    })
  );
}

function moonSprite(): Sprite {
  const size = 256;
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
  glow.addColorStop(0, "rgba(255,250,236,1)");
  glow.addColorStop(0.1, "rgba(255,248,228,1)");
  glow.addColorStop(0.13, "rgba(246,232,204,0.42)");
  glow.addColorStop(0.36, "rgba(170,186,226,0.1)");
  glow.addColorStop(1, "rgba(120,140,200,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);
  const sprite = new Sprite(
    new SpriteMaterial({
      map: new CanvasTexture(canvas),
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      fog: false,
    })
  );
  sprite.scale.setScalar(190);
  sprite.position.copy(MOON).multiplyScalar(760);
  return sprite;
}

function skyline(): Mesh {
  const turns = 220;
  const radius = 1300;
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= turns; i++) {
    const a = (i / turns) * Math.PI * 2;
    const crest =
      30 +
      24 * Math.sin(3 * a + 1) +
      15 * Math.sin(7 * a + 2.3) +
      9 * Math.sin(13 * a + 0.7) +
      5 * Math.sin(29 * a);
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    positions.push(x, -40, z, x, Math.max(6, crest), z);
    if (i < turns) {
      const k = i * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  const ridge = new Mesh(
    geometry,
    new MeshBasicMaterial({
      color: "#0d111c",
      side: DoubleSide,
      depthWrite: false,
      fog: false,
    })
  );
  ridge.renderOrder = -8;
  return ridge;
}

function buildSky(): { group: Group; moon: Sprite } {
  const group = new Group();
  const dome = buildSkyGlow();
  dome.renderOrder = -10;
  const moon = moonSprite();
  group.add(
    dome,
    skyline(),
    starField(1500, 1.6, 0.9, false),
    starField(3000, 1.05, 0.55, true),
    moon
  );
  return { group, moon };
}

async function glowingLine(
  points: Vector3[],
  base: Color,
  time: { value: number },
  radius: number,
  segments: number,
  gain: number,
  step: () => Promise<void>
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

function pampaHeight(x: number, z: number): number {
  const dunes =
    4.2 * Math.sin(x * 0.04 + z * 0.018) +
    2.6 * Math.sin(z * 0.06 - x * 0.028) +
    0.9 * Math.sin((x + z) * 0.11);
  return dunes * smooth(66, 108, Math.hypot(x, z)) - 0.4;
}

function glowTexture(): CanvasTexture {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#000";
  ctx.fillRect(0, 0, size, size);
  const px = (v: number) => (v / GLOW_SPAN + 0.5) * size;
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.beginPath();
  COLIBRI_POINTS.forEach(([x, y], i) => {
    if (i) ctx.lineTo(px(x), px(-y));
    else ctx.moveTo(px(x), px(-y));
  });
  ctx.closePath();
  const layers = 16;
  for (let k = 0; k < layers; k++) {
    const t = k / (layers - 1);
    const width = 1.2 + 24 * Math.pow(1 - t, 1.8);
    ctx.strokeStyle = `rgba(255,206,132,${0.022 + 0.05 * t * t})`;
    ctx.lineWidth = (width / GLOW_SPAN) * size;
    ctx.stroke();
  }
  const texture = new CanvasTexture(canvas);
  texture.flipY = false;
  return texture;
}

interface Terrain {
  mesh: Mesh;
  at: (x: number, z: number) => number;
}

function buildTerrain(steps: number): Terrain {
  const size = 2600;
  const half = size / 2;
  const cell = size / steps;
  const midZ = OASIS_AT.z / 2;
  const row = steps + 1;
  const heights = new Float32Array(row * row);
  const positions = new Float32Array(row * row * 3);
  for (let i = 0; i < row; i++) {
    for (let j = 0; j < row; j++) {
      const x = -half + i * cell;
      const z = midZ - half + j * cell;
      const hollow =
        1 - smooth(262, 296, Math.hypot(x - OASIS_AT.x, z - OASIS_AT.z));
      const y = pampaHeight(x, z) - 0.05 - 40 * hollow;
      const k = i * row + j;
      heights[k] = y;
      positions[k * 3] = x;
      positions[k * 3 + 1] = y;
      positions[k * 3 + 2] = z;
    }
  }
  const index: number[] = [];
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const a = i * row + j;
      const b = a + 1;
      const c = a + row;
      index.push(a, b, c, c, b, c + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();

  const at = (x: number, z: number) => {
    const fx = Math.min(steps - 1e-6, Math.max(0, (x + half) / cell));
    const fz = Math.min(steps - 1e-6, Math.max(0, (z - midZ + half) / cell));
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const u = fx - i;
    const v = fz - j;
    const a = heights[i * row + j];
    const b = heights[i * row + j + 1];
    const c = heights[(i + 1) * row + j];
    const d = heights[(i + 1) * row + j + 1];
    return u + v < 1
      ? a + u * (c - a) + v * (b - a)
      : d + (1 - u) * (b - d) + (1 - v) * (c - d);
  };

  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      { uMoon: { value: MOON }, uSpan: { value: GLOW_SPAN } },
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
      uniform vec3 uMoon;
      uniform float uSpan;
      uniform sampler2D uGlow;
      varying vec3 vNormal;
      varying vec2 vGround;
      ${GLSL_NOISE}
      float track(vec2 p, vec2 origin, vec2 dir, float width) {
        vec2 n = vec2(-dir.y, dir.x);
        float d = abs(dot(p - origin, n));
        return 1.0 - smoothstep(width * 0.5, width, d);
      }
      void main() {
        vec3 n = normalize(vNormal);
        float lit = smoothstep(-0.05, 0.6, dot(n, normalize(uMoon)));
        float patches = noise(vGround * 0.035);
        float stones = noise(vGround * 0.9) * 0.6 + noise(vGround * 3.4) * 0.4;
        vec3 ground = mix(vec3(0.012, 0.015, 0.026), vec3(0.034, 0.03, 0.03), patches);
        ground *= 0.7 + 0.6 * stones;
        vec3 color = ground * (0.55 + 0.75 * lit);

        float lines = track(vGround, vec2(-40.0, 30.0), normalize(vec2(0.94, 0.34)), 0.5);
        lines += track(vGround, vec2(60.0, -80.0), normalize(vec2(0.3, 0.95)), 0.4);
        lines += track(vGround, vec2(0.0, 96.0), normalize(vec2(1.0, -0.12)), 0.7) * 0.6;
        color += vec3(0.05, 0.047, 0.04) * lines * (0.4 + 0.6 * patches);

        vec2 uv = vGround / uSpan + 0.5;
        vec3 spill = texture2D(uGlow, uv).rgb;
        color += spill * vec3(0.5, 0.36, 0.17) * (0.8 + 0.4 * stones);

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  material.uniforms.uGlow = { value: glowTexture() };
  return { mesh: new Mesh(geometry, material), at };
}

async function buildPampa(
  time: { value: number },
  step: () => Promise<void>,
  ground: (x: number, z: number) => number
): Promise<Site> {
  const group = new Group();
  const half = 210;

  const spacing = 10;
  const sample = 3;
  const lines: number[] = [];
  const shades: number[] = [];
  const grid = new Color("#3b4c6b");
  const push = (x: number, z: number) => {
    const fade = 1 - smooth(70, 200, Math.hypot(x, z));
    lines.push(x, ground(x, z) + 0.12, z);
    shades.push(grid.r * fade, grid.g * fade, grid.b * fade);
  };
  for (let a = -half; a <= half; a += spacing) {
    for (let b = -half; b < half; b += sample) {
      push(a, b);
      push(a, b + sample);
      push(b, a);
      push(b + sample, a);
    }
  }
  const gridGeometry = new BufferGeometry();
  gridGeometry.setAttribute("position", new Float32BufferAttribute(lines, 3));
  gridGeometry.setAttribute("color", new Float32BufferAttribute(shades, 3));
  group.add(
    new LineSegments(
      gridGeometry,
      new LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        opacity: 0.4,
        blending: AdditiveBlending,
        depthWrite: false,
      })
    )
  );
  await step();

  group.add(
    await glowingLine(
      COLIBRI_POINTS.map(([x, y]) => new Vector3(x, 0.2, -y)),
      OCHRE,
      time,
      0.3,
      3600,
      1,
      step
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
  const turn = Math.atan2(Math.sin(a - PASS_ANGLE), Math.cos(a - PASS_ANGLE));
  const pass = 1 - 0.8 * Math.exp(-Math.pow(turn / 0.5, 2));
  const peak =
    (56 + 13 * Math.sin(2 * a + 0.9) + 8 * Math.sin(5 * a + 1.7)) * pass;
  const inner = duneRing(r, 62, crest, peak);
  const crest2 = 236 + 22 * Math.sin(4 * a + 1.1) + 9 * Math.sin(9 * a);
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

function sandHeight(x: number, z: number): number {
  const edge = smooth(250, 298, Math.hypot(x, z));
  if (!edge) return oasisHeight(x, z);
  const beyond = pampaHeight(x + OASIS_AT.x, z + OASIS_AT.z) - 3;
  return mix(oasisHeight(x, z), beyond, edge);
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
  update?: (seconds: number, azimuth: number) => void;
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

function buildBuggies(count: number): Site {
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
    size: 6,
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
    size: 4,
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
        float a = pow(clamp(1.0 - vAlong, 0.0, 1.0), 1.6) * 0.16;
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
    const x = position.getX(i);
    const z = position.getZ(i);
    position.setY(i, sandHeight(x, z));
  }
  geometry.computeVertexNormals();

  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      { uLake: { value: LAKE_RADII() }, uMoon: { value: MOON } },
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
      uniform vec3 uMoon;
      varying vec3 vNormal;
      varying vec2 vGround;
      ${GLSL_NOISE}
      void main() {
        vec3 moon = normalize(uMoon);
        vec3 n = normalize(vNormal);
        float shade = smoothstep(0.0, 0.5, max(dot(n, moon), 0.0));
        float flatness = smoothstep(0.55, 0.95, n.y);

        float bend = noise(vGround * 0.04) * 8.0 + noise(vGround * 0.13) * 2.0;
        float r1 = sin(dot(vGround, normalize(vec2(0.8, 0.35))) * 2.6 + bend);
        float r2 = sin(dot(vGround, normalize(vec2(0.2, 1.0))) * 4.1 + bend * 1.3);
        float ripple = mix(r1, r2, smoothstep(0.35, 0.75, noise(vGround * 0.02 + 3.1)));
        float crest = smoothstep(0.62, 1.0, ripple);

        float patchy = noise(vGround * 0.015 + 7.0);
        vec3 sand = mix(vec3(0.05, 0.037, 0.019), vec3(0.062, 0.04, 0.02), patchy);
        vec3 color = sand * (0.16 + 1.25 * shade);
        float crestLight = pow(1.0 - clamp(n.y, 0.0, 1.0), 1.6) * shade;
        color += vec3(0.06, 0.068, 0.09) * crestLight;
        color *= 1.0 + (0.16 * ripple + 0.3 * crest) * flatness;

        float d = length(vGround / uLake);
        float wet = 1.0 - smoothstep(0.98, 1.4, d);
        color = mix(color, vec3(0.011, 0.013, 0.014), wet * 0.7);
        float town = exp(-max(d - 1.0, 0.0) * 1.25);
        color += vec3(0.085, 0.052, 0.02) * town * (0.55 + 0.45 * noise(vGround * 0.35));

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
    uniforms: {
      uTime: time,
      uLake: { value: LAKE_RADII() },
      uMoon: { value: MOON },
    },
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
      uniform vec3 uMoon;
      varying vec2 vPos;
      varying vec3 vWorld;
      ${GLSL_NOISE}
      void main() {
        float n = noise(vPos * 0.12 + vec2(uTime * 0.05, -uTime * 0.03));
        vec3 color = mix(vec3(0.003, 0.011, 0.02), vec3(0.006, 0.028, 0.036), n);

        vec3 toEye = normalize(cameraPosition - vWorld);
        float fresnel = pow(1.0 - clamp(toEye.y, 0.0, 1.0), 3.0);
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
        float facing = smoothstep(0.1, 0.7, dot(normalize(-toEye.xz), normalize(uMoon.xz)));
        color += vec3(0.85, 0.8, 0.66) * streak * shimmer * facing * 0.55;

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
          vec3 horizon = vec3(0.0075, 0.0115, 0.025);
          float h = smoothstep(-0.05, 0.35, vDir.y);
          gl_FragColor = vec4(mix(horizon, zenith, h), 1.0);
          #include <colorspace_fragment>
        }
      `,
    })
  );
}

function buildVillage(): Site {
  const rand = seeded(77);
  const spare = seeded(59);
  const lamps: number[] = [];
  const beacons: number[] = [];
  const streaks: { x: number; z: number; length: number; glow: number }[] = [];
  const towardX = Math.sin(ARRIVAL_AZIMUTH);
  const towardZ = Math.cos(ARRIVAL_AZIMUTH);
  const count = 96;
  for (let i = 0; i < count; i++) {
    const angle = rand() * Math.PI * 2;
    const k = 1.1 + rand() * rand() * 0.8;
    const x = Math.cos(angle) * 8 * LAGOON_SCALE * k;
    const z = Math.sin(angle) * 17.5 * LAGOON_SCALE * k;
    const y = Math.max(0, oasisHeight(x, z)) + 0.7 + rand() * 1.6;
    (rand() < 0.16 ? beacons : lamps).push(x, y, z);
    if (k < 1.36) {
      const draw = x * towardX + z * towardZ < 4 ? rand : spare;
      streaks.push({
        x: (x / k) * 0.97,
        z: (z / k) * 0.97,
        length: 7 + draw() * 11,
        glow: 0.5 + draw() * 0.35,
      });
    }
  }
  const lights = (positions: number[], size: number, power: number) => {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
    return new Points(
      geometry,
      new PointsMaterial({
        color: new Color(1.0, 0.72, 0.4).multiplyScalar(power),
        map: dotTexture(),
        size: size,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    );
  };
  const streakGeometry = new BufferGeometry();
  streakGeometry.setAttribute(
    "position",
    new Float32BufferAttribute(new Float32Array(streaks.length * 6), 3)
  );
  streakGeometry.setAttribute(
    "color",
    new Float32BufferAttribute(new Float32Array(streaks.length * 6), 3)
  );
  const group = new Group();
  group.add(
    lights(lamps, 2.1, 1.7),
    lights(beacons, 2.9, 2.4),
    new LineSegments(
      streakGeometry,
      new LineBasicMaterial({
        vertexColors: true,
        transparent: true,
        blending: AdditiveBlending,
        depthWrite: false,
        fog: false,
      })
    )
  );
  let faced = Number.NaN;
  const update = (_: number, azimuth: number) => {
    if (azimuth === faced) return;
    faced = azimuth;
    const dx = Math.sin(azimuth);
    const dz = Math.cos(azimuth);
    const position = streakGeometry.getAttribute("position");
    const color = streakGeometry.getAttribute("color");
    streaks.forEach(({ x, z, length, glow }, i) => {
      const c = glow * (1 - smooth(4, 9, x * dx + z * dz));
      position.setXYZ(i * 2, x, 0.08, z);
      position.setXYZ(i * 2 + 1, x + dx * length, 0.08, z + dz * length);
      color.setXYZ(i * 2, c, c * 0.72, c * 0.4);
    });
    position.needsUpdate = true;
    color.needsUpdate = true;
  };
  update(0, ARRIVAL_AZIMUTH);
  return { group, update };
}

function duneClearance(): (azimuth: number) => number {
  const turn = Math.PI * 2;
  const needed = Array.from({ length: ORBIT_STEPS }, (_, i) => {
    const azimuth = (i / ORBIT_STEPS) * turn;
    for (let pitch = LANDING.pitch; pitch < 0.9; pitch += 0.01) {
      const ground = LANDING.distance * Math.cos(pitch);
      const slope = (LANDING.distance * Math.sin(pitch)) / (ground - 30);
      let clear = true;
      for (let r = 62; r < ground + 6 && clear; r += 3) {
        const crest = sandHeight(r * Math.sin(azimuth), r * Math.cos(azimuth));
        clear = crest + 4 < slope * (r - 30);
      }
      if (clear) return pitch;
    }
    return 0.9;
  });
  return (azimuth) => {
    const at = ((((azimuth / turn) % 1) + 1) % 1) * ORBIT_STEPS;
    const i = Math.floor(at);
    const peak = (k: number) =>
      Math.max(
        ...[-1, 0, 1].map((n) => needed[(k + n + ORBIT_STEPS) % ORBIT_STEPS])
      );
    const away = Math.abs(
      Math.atan2(
        Math.sin(azimuth - ARRIVAL_AZIMUTH),
        Math.cos(azimuth - ARRIVAL_AZIMUTH)
      )
    );
    return mix(
      LANDING.pitch,
      mix(peak(i), peak(i + 1), smooth(0, 1, at - i)),
      smooth(0.04, 0.4, away)
    );
  };
}

async function buildOasis(
  time: { value: number },
  step: () => Promise<void>
): Promise<Site> {
  const group = new Group();
  const size = 600;
  const steps = 320;

  const minor: number[] = [];
  const index: number[] = [];
  for (let level = 3; level <= 60; level += 3) {
    (level % 15 === 0 ? index : minor).push(level);
  }

  group.add(buildSand(size, 300, time));
  await step();

  const grid = heightGrid(sandHeight, size, steps);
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

  const village = buildVillage();
  group.add(village.group);

  group.add(buildPalms(54));
  await step();

  group.add(
    await glowingLine(
      LAGOON.map(
        ([x, z]) => new Vector3(x * LAGOON_SCALE, 0.2, z * LAGOON_SCALE)
      ),
      SHORE,
      time,
      0.2,
      900,
      0.55,
      step
    )
  );
  await step();

  const buggies = buildBuggies(7);
  group.add(buggies.group);
  return {
    group,
    update(seconds, azimuth) {
      buggies.update?.(seconds, azimuth);
      village.update?.(seconds, azimuth);
    },
  };
}

export function mountDesertScene(
  canvas: HTMLCanvasElement,
  { place, poster, onLive, onFail }: Options
): SceneController {
  const host = canvas.parentElement ?? canvas;
  const renderer = new WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: "high-performance",
    failIfMajorPerformanceCaveat: true,
  });
  renderer.setClearColor(NIGHT, 1);

  const scene = new Scene();
  scene.background = NIGHT;
  scene.fog = new FogExp2(HAZE, 0.0027);
  const { group: sky, moon } = buildSky();
  scene.add(sky);

  const time = { value: START_SECONDS };
  const camera = new PerspectiveCamera(38, 1, 0.5, 1700);
  const half = Math.tan(((camera.fov / 2) * Math.PI) / 180);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new Vector2(256, 256), 0.62, 0.42, 0.6));
  composer.addPass(new OutputPass());
  composer.addPass(new FXAAPass());

  let site: Site | null = null;
  let disposed = false;
  let failed = false;
  let lost = false;

  const fail = () => {
    if (failed || disposed) return;
    failed = true;
    onFail();
  };
  const step = async () => {
    await pause();
    if (disposed || failed) throw new Error("scene released");
  };

  const aim = (aspect: number) => {
    const wide = smooth(0.8, 1.4, aspect);
    const reach = 2 * half * aspect;
    if (place === "colibri") {
      const share = Math.min(0.9, Math.max(0.64, 1.02 - aspect * 0.24));
      return {
        focus: COLIBRI_AT,
        azimuth: 0.18,
        pitch: (20 * Math.PI) / 180,
        distance: 100,
        look: 0,
        zoom: share * reach,
        x: mix(0.5, 0.63, wide),
        y: mix(0.42, 0.58, wide),
      };
    }
    const zoom = (mix(0.7, 0.37, wide) * reach * LANDING.distance) / 84;
    const moonRoom = Math.min(0.7, (zoom * MOON_RISE) / (2 * half) + 0.05);
    return {
      focus: OASIS_AT,
      azimuth: ARRIVAL_AZIMUTH,
      pitch: LANDING.pitch,
      distance: LANDING.distance,
      look: LANDING.look,
      zoom,
      x: mix(0.5, 0.72, wide),
      y: Math.max(mix(0.3, 0.52, wide), moonRoom),
    };
  };

  const home = aim(1);
  const lowest =
    place === "huacachina" ? duneClearance() : () => (14 * Math.PI) / 180;
  const highest = ((place === "huacachina" ? 68 : 80) * Math.PI) / 180;
  const goal = { azimuth: home.azimuth, pitch: home.pitch };
  const view = { ...goal };

  const point = () => {
    const pitch = Math.max(view.pitch, lowest(view.azimuth));
    const ground = home.distance * Math.cos(pitch);
    camera.position.set(
      home.focus.x + ground * Math.sin(view.azimuth),
      home.distance * Math.sin(pitch),
      home.focus.z + ground * Math.cos(view.azimuth)
    );
    camera.lookAt(home.focus.x, home.look, home.focus.z);
    sky.position.copy(camera.position);
  };
  const ease = (delta: number) => {
    const share = 1 - Math.exp(-delta / ORBIT_EASE_MS);
    let moved = false;
    for (const axis of ["azimuth", "pitch"] as const) {
      const gap = goal[axis] - view[axis];
      if (!gap) continue;
      view[axis] = Math.abs(gap) < 1e-4 ? goal[axis] : view[axis] + gap * share;
      moved = true;
    }
    if (moved) point();
  };

  let level = 0;
  const resize = () => {
    const width = host.clientWidth;
    const height = host.clientHeight;
    if (!width || !height || !poster.naturalWidth) return;
    const ratio =
      QUALITY[level] *
      Math.min(
        window.devicePixelRatio,
        Math.sqrt(PIXEL_BUDGET / (width * height))
      );
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    composer.setPixelRatio(ratio);
    composer.setSize(width, height);

    const aspect = poster.naturalWidth / poster.naturalHeight;
    const fullWidth = Math.max(width, height * aspect);
    const fullHeight = fullWidth / aspect;
    const shot = aim(aspect);
    camera.zoom = shot.zoom;
    camera.setViewOffset(
      fullWidth,
      fullHeight,
      (0.5 - shot.x) * fullWidth + (fullWidth - width) * CROP.x,
      (0.5 - shot.y) * fullHeight + (fullHeight - height) * CROP.y,
      width,
      height
    );
    moon.visible = place === "huacachina";
    point();
  };

  let frame = 0;
  let visible = true;
  let shown = false;
  let previous = 0;
  const pace = { skip: 10, frames: 0, total: 0 };
  const tune = { before: 0, calm: 0, climbs: CLIMBS, hold: 0 };
  const restartPace = () => {
    previous = 0;
    pace.skip = 10;
    pace.frames = 0;
    pace.total = 0;
  };
  const setLevel = (next: number) => {
    level = next;
    resize();
    restartPace();
  };
  const show = () => {
    if (shown) return;
    shown = true;
    onLive(true);
  };

  const adapt = (average: number) => {
    if (tune.before) {
      const helped = average < tune.before * 0.9;
      tune.before = 0;
      if (!helped) {
        tune.hold = 12;
        setLevel(level - 1);
        return true;
      }
    }
    if (tune.hold > 0) {
      tune.hold -= 1;
      return true;
    }
    if (average > SLOW_FRAME_MS) {
      tune.calm = 0;
      if (level === QUALITY.length - 1) return true;
      tune.before = average;
      setLevel(level + 1);
      return false;
    }
    tune.calm = average < FULL_RATE_MS ? tune.calm + 1 : 0;
    if (level > 0 && tune.calm >= 6 && tune.climbs > 0) {
      tune.calm = 0;
      tune.climbs -= 1;
      setLevel(level - 1);
    }
    return true;
  };

  const judge = (delta: number) => {
    if (pace.skip > 0) {
      pace.skip -= 1;
      return;
    }
    pace.frames += 1;
    pace.total += delta;
    if (pace.frames < (shown ? 40 : 16) && pace.total < 1200) return;
    const average = pace.total / pace.frames;
    pace.frames = 0;
    pace.total = 0;
    const settled = adapt(average);
    if (shown || !settled) return;
    if (average > HOPELESS_FRAME_MS) fail();
    else show();
  };

  const draw = () => {
    site?.update?.(time.value, view.azimuth);
    composer.render();
  };
  const loop = (now: number) => {
    frame = 0;
    if (disposed || failed || lost || !visible || document.hidden) return;
    const delta = previous ? now - previous : 0;
    previous = now;
    if (delta) judge(delta);
    if (failed) return;
    if (shown) time.value += Math.min(delta, 50) / 1000;
    ease(Math.min(delta, 50));
    draw();
    frame = requestAnimationFrame(loop);
  };
  const wake = () => {
    restartPace();
    if (!site || frame || disposed || failed || lost) return;
    frame = requestAnimationFrame(loop);
  };

  const io = new IntersectionObserver((entries) => {
    visible = entries[entries.length - 1].isIntersecting;
    wake();
  });
  io.observe(host);
  const onSize = () => {
    resize();
    restartPace();
    if (shown && !lost) draw();
  };
  const onLost = () => {
    lost = true;
    shown = false;
    onLive(false);
  };
  const onRestored = () => {
    lost = false;
    resize();
    wake();
  };
  const ro = new ResizeObserver(onSize);
  ro.observe(host);
  poster.addEventListener("load", onSize);
  document.addEventListener("visibilitychange", wake);
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);

  const begin = async () => {
    const terrain = buildTerrain(210);
    scene.add(terrain.mesh);
    await step();
    const built =
      place === "colibri"
        ? await buildPampa(time, step, terrain.at)
        : await buildOasis(time, step);
    built.group.position.copy(place === "colibri" ? COLIBRI_AT : OASIS_AT);
    scene.add(built.group);
    resize();
    renderer.setRenderTarget(composer.readBuffer);
    const compiled = renderer.compileAsync(scene, camera);
    renderer.setRenderTarget(null);
    await compiled;
    await step();
    site = built;
    wake();
  };
  begin().catch(fail);

  return {
    orbit(azimuth, pitch) {
      goal.azimuth += azimuth;
      goal.pitch = Math.min(
        highest,
        Math.max(lowest(goal.azimuth), goal.pitch + pitch)
      );
    },
    reset() {
      const turn = Math.PI * 2;
      goal.azimuth =
        home.azimuth + Math.round((view.azimuth - home.azimuth) / turn) * turn;
      goal.pitch = home.pitch;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      cancelAnimationFrame(frame);
      io.disconnect();
      ro.disconnect();
      poster.removeEventListener("load", onSize);
      document.removeEventListener("visibilitychange", wake);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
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
          (material as ShaderMaterial).uniforms?.uGlow?.value?.dispose?.();
          material.dispose();
        });
      });
      composer.passes.forEach((pass) => pass.dispose());
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
