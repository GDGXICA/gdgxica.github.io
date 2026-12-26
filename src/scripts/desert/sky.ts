import {
  AdditiveBlending,
  BackSide,
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineSegments,
  Mesh,
  MeshBasicMaterial,
  Points,
  ShaderMaterial,
  SphereGeometry,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector3,
} from "three";
import { GLSL_NOISE, seeded, type Shared, STILL_LAYER } from "./kit";

export const MOON = new Vector3(-0.33, 0.13, -0.93).normalize();
const GALAXY = new Vector3(0.62, 0.5, -0.6).normalize();

function stars(shared: Shared): Points {
  const rand = seeded(7);
  const positions: number[] = [];
  const looks: number[] = [];
  const tints: number[] = [];
  const across = new Vector3(1, 0, 0).cross(GALAXY).normalize();
  const along = GALAXY.clone().cross(across).normalize();
  const at = new Vector3();
  const warm = new Color("#ffe2bd");
  const cold = new Color("#cfdcff");
  const tint = new Color();
  const radius = 820;
  for (let i = 0; i < 5200; i++) {
    const inBand = i > 1700;
    if (inBand) {
      const turn = rand() * Math.PI * 2;
      const off = (rand() + rand() + rand() - 1.5) * 0.34;
      at.copy(across)
        .multiplyScalar(Math.cos(turn))
        .addScaledVector(along, Math.sin(turn))
        .addScaledVector(GALAXY, off)
        .normalize();
    } else {
      const theta = rand() * Math.PI * 2;
      const y = rand();
      const r = Math.sqrt(1 - y * y);
      at.set(r * Math.cos(theta), y, r * Math.sin(theta));
    }
    const magnitude = Math.pow(rand(), inBand ? 5 : 3.2);
    const phase = rand() * 6.28;
    if (at.y < 0.01) continue;
    positions.push(at.x * radius, at.y * radius, at.z * radius);
    looks.push(1.1 + magnitude * 2.6, 0.2 + 0.8 * magnitude, phase);
    tint.lerpColors(warm, cold, rand());
    tints.push(tint.r, tint.g, tint.b);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aLook", new Float32BufferAttribute(looks, 3));
  geometry.setAttribute("aTint", new Float32BufferAttribute(tints, 3));
  return new Points(
    geometry,
    new ShaderMaterial({
      uniforms: { uTime: shared.time, uHeight: shared.height },
      vertexShader: /* glsl */ `
        attribute vec3 aLook;
        attribute vec3 aTint;
        uniform float uTime;
        uniform float uHeight;
        varying vec3 vTint;
        void main() {
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          float low = 1.0 - smoothstep(20.0, 330.0, position.y);
          float beat = sin(uTime * (1.3 + aLook.z * 0.5) + aLook.z * 9.0);
          vTint = aTint * aLook.y * (1.0 - (0.18 + 0.32 * low) * (0.5 + 0.5 * beat));
          gl_PointSize = max(1.0, aLook.x * uHeight / 900.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vTint;
        void main() {
          float r = length(gl_PointCoord - 0.5) * 2.0;
          gl_FragColor = vec4(vTint * (1.0 - smoothstep(0.3, 1.1, r)), 1.0);
          #include <colorspace_fragment>
        }
      `,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
  );
}

function shootingStars(shared: Shared): LineSegments {
  const count = 3;
  const looks: number[] = [];
  const blank: number[] = [];
  for (let i = 0; i < count; i++) {
    for (const end of [0, 1]) {
      looks.push(i, end);
      blank.push(0, 0, 0);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(blank, 3));
  geometry.setAttribute("aLook", new Float32BufferAttribute(looks, 2));
  const lines = new LineSegments(
    geometry,
    new ShaderMaterial({
      uniforms: { uTime: shared.time },
      vertexShader: /* glsl */ `
        attribute vec2 aLook;
        uniform float uTime;
        varying float vGlow;
        ${GLSL_NOISE}
        void main() {
          float clock = uTime / (9.0 + aLook.x * 4.0) + aLook.x * 0.37 + 0.2;
          float turn = floor(clock);
          float age = fract(clock) * 11.0;
          float bearing = -1.95 + (hash(vec2(turn, aLook.x)) - 0.5) * 1.7;
          float lift = 0.26 + 0.2 * hash(vec2(aLook.x, turn + 4.0));
          float run = age * 0.42 - aLook.y * 0.13;
          float side = hash(vec2(turn + 9.0, aLook.x)) < 0.5 ? -1.0 : 1.0;
          bearing += side * run;
          lift -= run * 0.34;
          vec3 at = vec3(cos(bearing), lift, sin(bearing)) * 800.0;
          vGlow = (1.0 - aLook.y) * smoothstep(0.0, 0.15, age) * (1.0 - smoothstep(0.55, 1.0, age));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying float vGlow;
        void main() {
          gl_FragColor = vec4(vec3(1.5, 1.45, 1.3) * vGlow, 1.0);
          #include <colorspace_fragment>
        }
      `,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
  );
  lines.frustumCulled = false;
  lines.layers.set(STILL_LAYER);
  return lines;
}

function moonSprite(): Sprite {
  const size = 512;
  const half = size / 2;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  const glow = ctx.createRadialGradient(half, half, 0, half, half, half);
  for (let i = 0; i <= 12; i++) {
    const t = i / 12;
    const power = 0.5 * Math.pow(1 - t, 3);
    glow.addColorStop(t, `rgba(176,190,226,${power.toFixed(4)})`);
  }
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, size, size);

  const disc = 27;
  ctx.save();
  ctx.beginPath();
  ctx.arc(half, half, disc, 0, Math.PI * 2);
  ctx.clip();
  ctx.fillStyle = "#efe6d2";
  ctx.fillRect(0, 0, size, size);
  const seas: [number, number, number, number][] = [
    [-9, -9, 9, 0.5],
    [3, -12, 7, 0.45],
    [11, -4, 6, 0.4],
    [-14, 3, 8, 0.42],
    [-4, 1, 6, 0.3],
    [7, 8, 5, 0.28],
  ];
  for (const [x, y, r, depth] of seas) {
    const sea = ctx.createRadialGradient(
      half + x,
      half + y,
      r * 0.3,
      half + x,
      half + y,
      r * 1.4
    );
    sea.addColorStop(0, `rgba(92,86,84,${depth * 0.8})`);
    sea.addColorStop(1, "rgba(92,86,84,0)");
    ctx.fillStyle = sea;
    ctx.fillRect(0, 0, size, size);
  }
  ctx.restore();

  const map = new CanvasTexture(canvas);
  map.colorSpace = SRGBColorSpace;
  const sprite = new Sprite(
    new SpriteMaterial({
      map,
      color: "#e4ddcd",
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
      fog: false,
    })
  );
  sprite.scale.setScalar(330);
  sprite.position.copy(MOON).multiplyScalar(760);
  return sprite;
}

function ridge(
  radius: number,
  lift: number,
  color: string,
  shift: number,
  order: number
): Mesh {
  const turns = 420;
  const positions: number[] = [];
  const index: number[] = [];
  for (let i = 0; i <= turns; i++) {
    const a = (i / turns) * Math.PI * 2;
    const crest =
      lift *
      (1 +
        0.5 * Math.sin(3 * a + shift) +
        0.32 * Math.sin(7 * a + shift * 2.3) +
        0.2 * Math.sin(13 * a + shift * 0.7) +
        0.12 * Math.sin(29 * a + shift * 3.1) +
        0.07 * Math.sin(61 * a) +
        0.04 * Math.sin(97 * a + shift));
    const x = Math.cos(a) * radius;
    const z = Math.sin(a) * radius;
    positions.push(x, -60, z, x, Math.max(6, crest), z);
    if (i < turns) {
      const k = i * 2;
      index.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  const mesh = new Mesh(
    geometry,
    new MeshBasicMaterial({
      color,
      side: DoubleSide,
      depthWrite: false,
      fog: false,
    })
  );
  mesh.renderOrder = order;
  return mesh;
}

function dome(): Mesh {
  return new Mesh(
    new SphereGeometry(900, 48, 24),
    new ShaderMaterial({
      uniforms: { uGalaxy: { value: GALAXY } },
      side: BackSide,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uGalaxy;
        varying vec3 vDir;
        ${GLSL_NOISE}
        void main() {
          vec3 dir = normalize(vDir);
          vec3 zenith = vec3(0.0021, 0.0034, 0.0085);
          vec3 horizon = vec3(0.0085, 0.0125, 0.027);
          vec3 color = mix(horizon, zenith, smoothstep(-0.05, 0.4, dir.y));

          float off = dot(dir, uGalaxy);
          vec2 p = dir.xz / (0.35 + abs(dir.y)) * 3.0;
          float cloud = noise(p * 1.6) * 0.55 + noise(p * 4.1 + 3.0) * 0.3 + noise(p * 9.0) * 0.15;
          float band = exp(-off * off * 16.0);
          float lane = smoothstep(0.42, 0.66, cloud) * exp(-off * off * 90.0);
          vec3 milk = mix(vec3(0.012, 0.015, 0.03), vec3(0.034, 0.026, 0.024), exp(-off * off * 50.0));
          color += milk * band * (0.35 + 1.1 * cloud) * (1.0 - 0.7 * lane) * smoothstep(0.0, 0.16, dir.y);

          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }
      `,
    })
  );
}

export function buildSky(shared: Shared): { group: Group; moon: Sprite } {
  const group = new Group();
  const back = dome();
  back.renderOrder = -10;
  const moon = moonSprite();
  moon.renderOrder = -9;
  const field = stars(shared);
  field.renderOrder = -9;
  const streaks = shootingStars(shared);
  streaks.renderOrder = -9;
  group.add(
    back,
    field,
    streaks,
    moon,
    ridge(1300, 74, "#121823", 1, -8),
    ridge(1200, 34, "#0b0f18", 2.6, -7)
  );
  return { group, moon };
}
