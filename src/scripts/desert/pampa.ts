import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  CatmullRomCurve3,
  Float32BufferAttribute,
  Group,
  Mesh,
  ShaderMaterial,
  TubeGeometry,
  Uint32BufferAttribute,
  UniformsLib,
  UniformsUtils,
  Vector3,
  Vector4,
} from "three";
import { COLIBRI_POINTS } from "@/lib/colibri";
import {
  drift,
  GLSL_NOISE,
  glowingLine,
  type Lamp,
  lampPoints,
  mix,
  OCHRE,
  seeded,
  type Shared,
  type Site,
  smooth,
  type Step,
  ridges,
  valueNoise,
} from "./kit";

const GLOW_SPAN = 150;
const WAKE_SECONDS = 20;
const RAKING = new Vector3(-0.82, 0.4, 0.28).normalize();
const HALF = Math.SQRT1_2;

const beakward = (x: number, z: number) => -HALF * (x + z);
const trackward = (x: number, z: number) => HALF * (x - z);

function plateauHeight(x: number, z: number): number {
  const u = beakward(x, z);
  const v = trackward(x, z);
  const rimFar =
    134 + 15 * Math.sin(v * 0.031 + 0.6) + 7 * Math.sin(v * 0.083 + 2.1);
  const rimNear =
    118 + 13 * Math.sin(v * 0.027 + 2.4) + 6 * Math.sin(v * 0.091);
  const valley = (out: number, shift: number) => {
    if (out <= 0) return 0;
    const wander = 9 * valueNoise(v * 0.03 + shift, out * 0.03);
    const cut = 27 * smooth(0, 38, out + wander - 4);
    const rills = ridges(v * 0.05 + shift, out * 0.012, 3);
    const carve = 12 * (1 - rills) * smooth(0, 26, out);
    const rise = smooth(58, 230, out);
    const crest = ridges(v * 0.0075 + shift, out * 0.0085 + shift, 5);
    return (
      rise * (10 + 62 * crest) - cut * (1 - rise) - carve * (1 - rise * 0.6)
    );
  };
  const swell =
    0.9 * Math.sin(x * 0.03 + z * 0.018) * smooth(70, 120, Math.hypot(x, z));
  return swell + valley(u - rimFar, 0) + valley(-u - rimNear, 41.7) - 0.35;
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

const onTracks = (u: number, v: number): [number, number] => [
  HALF * (v - u),
  HALF * (-v - u),
];

function tracks(): { ends: Vector4[]; widths: Vector4[] } {
  const ends: Vector4[] = [];
  const widths: Vector4[] = [];
  const add = (
    u0: number,
    v0: number,
    u1: number,
    v1: number,
    from: number,
    to: number,
    power: number
  ) => {
    ends.push(new Vector4(...onTracks(u0, v0), ...onTracks(u1, v1)));
    widths.push(new Vector4(from, to, power, 0));
  };
  add(68, -230, 68, 300, 0.45, 0.45, 1);
  add(73, -170, 72, 260, 0.35, 0.35, 0.8);
  add(79, -240, 77, 210, 0.35, 0.35, 0.7);
  add(97, -150, 103, 190, 2.2, 5.2, 0.9);
  add(68, 26, 98, 30, 0.35, 0.35, 0.7);
  add(68, -44, 96, -40, 0.35, 0.35, 0.7);
  add(-104, -120, 30, 128, 0.3, 0.3, 0.45);
  add(-60, 100, -110, -190, 0.3, 0.3, 0.45);
  return { ends, widths };
}

function buildGround(shared: Shared): Mesh {
  const steps = 240;
  const reach = 1300;
  const row = steps + 1;
  const spread = (i: number) => {
    const t = (i / steps) * 2 - 1;
    const far = Math.pow(Math.abs(t), 3.2) * (reach - 330);
    return t * 330 + Math.sign(t) * far;
  };
  const positions = new Float32Array(row * row * 3);
  for (let i = 0; i < row; i++) {
    for (let j = 0; j < row; j++) {
      const x = spread(i);
      const z = spread(j);
      const k = (i * row + j) * 3;
      positions[k] = x;
      positions[k + 1] = plateauHeight(x, z);
      positions[k + 2] = z;
    }
  }
  const index = new Uint32Array(steps * steps * 6);
  let n = 0;
  for (let i = 0; i < steps; i++) {
    for (let j = 0; j < steps; j++) {
      const a = i * row + j;
      index.set([a, a + 1, a + row, a + row, a + 1, a + row + 1], n);
      n += 6;
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(new Uint32BufferAttribute(index, 1));
  geometry.computeVertexNormals();

  const { ends, widths } = tracks();
  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      { uSun: { value: RAKING }, uSpan: { value: GLOW_SPAN } },
    ]),
    defines: { TRACKS: ends.length },
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vGround;
      void main() {
        vNormal = normal;
        vGround = position;
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime;
      uniform vec3 uSun;
      uniform float uSpan;
      uniform sampler2D uGlow;
      uniform vec4 uEnds[TRACKS];
      uniform vec4 uWidths[TRACKS];
      varying vec3 vNormal;
      varying vec3 vGround;
      ${GLSL_NOISE}
      void main() {
        vec2 p = vGround.xz;
        float grain = max(length(dFdx(p)), length(dFdy(p)));
        float near = 1.0 - smoothstep(0.08, 0.32, grain);
        vec3 n = normalize(vNormal);
        float pebbles = 0.5;
        float gravel = 0.5;
        float stone = 0.0;
        if (near > 0.01) {
          pebbles = noise(p * 1.7);
          gravel = noise(p * 4.3 + 11.0);
          stone = step(0.8, noise(p * 2.6 + 40.0)) * near;
          n.xz += near * 0.7 * vec2(pebbles - 0.5, gravel - 0.5);
          n = normalize(n);
        }

        float lit = smoothstep(0.05, 0.95, dot(n, uSun));
        float patches = noise(p * 0.03) * 0.6 + noise(p * 0.11) * 0.4;
        float steep = 1.0 - smoothstep(0.72, 0.97, normalize(vNormal).y);
        vec3 crust = mix(vec3(0.021, 0.018, 0.022), vec3(0.042, 0.033, 0.03), patches);
        vec3 sand = vec3(0.13, 0.11, 0.084);
        vec3 ground = mix(crust, sand, steep * 0.85);
        ground *= mix(0.95, 0.55 + 0.6 * pebbles + 0.35 * gravel, near);
        ground *= 1.0 - 0.45 * stone;
        vec3 color = ground * (vec3(0.24, 0.27, 0.38) + vec3(1.35, 1.24, 1.1) * lit);

        float cleared = 0.0;
        float banks = 0.0;
        float run = 0.0;
        if (abs(vGround.y) < 4.0) {
        for (int i = 0; i < TRACKS; i++) {
          vec2 a = uEnds[i].xy;
          vec2 d = uEnds[i].zw - a;
          float t = clamp(dot(p - a, d) / dot(d, d), 0.0, 1.0);
          float off = length(p - a - d * t);
          float wide = mix(uWidths[i].x, uWidths[i].y, t);
          float soft = max(0.25, grain);
          float inside = (1.0 - smoothstep(wide, wide + soft, off)) * uWidths[i].z;
          cleared = max(cleared, inside);
          banks = max(banks, smoothstep(wide, wide + soft, off) * (1.0 - smoothstep(wide + 0.4, wide + 0.9 + soft, off)) * uWidths[i].z);
          float head = fract(uTime * 0.05 + float(i) * 0.31);
          run += inside * exp(-abs(t - head) * 34.0);
        }
        }
        color = mix(color, vec3(0.15, 0.118, 0.07) * (0.75 + 0.4 * gravel), cleared * 0.85);
        color *= 1.0 - 0.4 * banks;
        color += vec3(0.42, 0.29, 0.12) * run * 0.55;

        float level = vGround.y / 7.0;
        float width = max(fwidth(level), 1e-4);
        float line = 1.0 - smoothstep(0.6, 1.5, abs(fract(level + 0.5) - 0.5) / width);
        float relief = smoothstep(1.5, 5.0, abs(vGround.y)) * (1.0 - smoothstep(0.35, 0.8, width));
        color += vec3(0.16, 0.115, 0.05) * line * relief * 0.3;

        vec3 spill = texture2D(uGlow, p / uSpan + 0.5).rgb;
        color += spill * vec3(0.5, 0.36, 0.17) * (0.65 + 0.5 * pebbles);

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  material.uniforms.uTime = shared.time;
  material.uniforms.uGlow = { value: glowTexture() };
  material.uniforms.uEnds = { value: ends };
  material.uniforms.uWidths = { value: widths };
  return new Mesh(geometry, material);
}

function wakingBird(outline: Vector3[], shared: Shared): Site {
  const curve = new CatmullRomCurve3(outline, true, "centripetal");
  const uniforms = {
    uTime: shared.time,
    uLift: { value: 0 },
    uFade: { value: 0 },
    uDissolve: { value: 0 },
  };
  const mesh = new Mesh(
    new TubeGeometry(curve, 1500, 0.26, 5, true),
    new ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        uniform float uTime;
        uniform float uLift;
        varying float vAlong;
        varying float vWing;
        void main() {
          float lateral = 0.7071 * (position.x - position.z);
          float forward = -0.7071 * (position.x + position.z);
          float reach = max(abs(lateral) - 7.0, 0.0);
          float wing = smoothstep(0.0, 18.0, reach);
          float beat = uTime * 5.2 - reach * 0.035;
          float angle = (0.62 * sin(beat) + 0.16) * wing * smoothstep(0.0, 0.25, uLift);
          float side = sign(lateral);
          float spread = side * (min(abs(lateral), 7.0) + reach * cos(angle));
          float height = reach * sin(angle);
          forward += 0.18 * reach * cos(beat) * wing * uLift;

          float tail = smoothstep(-12.0, -60.0, forward);
          height += tail * tail * 5.0 * sin(uTime * 2.6) * uLift;

          float scale = mix(1.0, 0.5, smoothstep(0.0, 0.7, uLift));
          float tilt = 0.3 * smoothstep(0.05, 0.6, uLift);
          float ahead = (forward * cos(tilt) - height * sin(tilt)) * scale;
          float up = (forward * sin(tilt) + height * cos(tilt)) * scale;
          float across = spread * scale;

          vec3 at = vec3(
            0.7071 * (across - ahead),
            position.y + up + uLift * 25.0 + sin(uTime * 1.7) * 0.9 * uLift,
            0.7071 * (-across - ahead)
          );
          at.x += uLift * 6.0;
          at.z -= uLift * 34.0;
          vAlong = uv.x;
          vWing = wing;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(at, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform float uTime;
        uniform float uFade;
        uniform float uDissolve;
        varying float vAlong;
        varying float vWing;
        ${GLSL_NOISE}
        void main() {
          float crumble = noise(vec2(vAlong * 420.0, 3.0));
          if (crumble < uDissolve * 1.05) discard;
          float edge = 1.0 - smoothstep(0.0, 0.16, crumble - uDissolve);
          float shimmer = 0.75 + 0.25 * sin(vAlong * 260.0 - uTime * 6.0);
          vec3 color = mix(vec3(1.0, 0.8, 0.46), vec3(0.5, 1.0, 0.68), vWing * 0.4) * shimmer;
          color += vec3(1.0, 0.75, 0.4) * edge * step(0.001, uDissolve);
          gl_FragColor = vec4(color * uFade * 0.68, 1.0);
          #include <colorspace_fragment>
        }
      `,
      blending: AdditiveBlending,
      transparent: true,
      depthWrite: false,
    })
  );
  mesh.frustumCulled = false;
  const group = new Group();
  group.add(mesh);
  return {
    group,
    update(seconds) {
      const at = (seconds % WAKE_SECONDS) / WAKE_SECONDS;
      mesh.visible = at < 0.86;
      uniforms.uLift.value = smooth(0.06, 0.42, at);
      uniforms.uFade.value = smooth(0, 0.08, at);
      uniforms.uDissolve.value = smooth(0.62, 0.86, at);
    },
  };
}

function procession(outline: Vector3[], shared: Shared): Site {
  const curve = new CatmullRomCurve3(outline, true, "centripetal");
  const path = curve.getSpacedPoints(1600);
  const rand = seeded(31);
  const walkers = Array.from({ length: 33 }, (_, i) => ({
    lead: Math.floor(i / 11) / 3 + 0.1 + (i % 11) * 0.0019 + rand() * 0.0016,
    bob: rand() * 6.28,
  }));
  const lamps: Lamp[] = walkers.map(() => ({
    at: new Vector3(),
    size: 1.7,
    tint: [1.7, 0.95, 0.38],
    flicker: 0.5,
  }));
  const points = lampPoints(lamps, shared);
  const position = points.geometry.getAttribute("position");
  const group = new Group();
  group.add(points);
  const update = (seconds: number) => {
    walkers.forEach(({ lead, bob }, i) => {
      const at = ((lead + seconds * 0.0011) % 1) * 1600;
      const k = Math.floor(at);
      const a = path[k];
      const b = path[k + 1] ?? path[0];
      const t = at - k;
      position.setXYZ(
        i,
        mix(a.x, b.x, t),
        1.7 + 0.1 * Math.sin(seconds * 5 + bob),
        mix(a.z, b.z, t)
      );
    });
    position.needsUpdate = true;
  };
  update(0);
  return { group, update };
}

export async function buildPampa(shared: Shared, step: Step): Promise<Site> {
  const group = new Group();
  const outline = COLIBRI_POINTS.map(([x, y]) => new Vector3(x, 0.2, -y));

  group.add(buildGround(shared));
  await step();
  group.add(await glowingLine(outline, OCHRE, shared.time, 0.3, 3600, 1, step));
  await step();

  const bird = wakingBird(outline, shared);
  const walkers = procession(outline, shared);
  group.add(bird.group, walkers.group);
  await step();

  group.add(
    drift(
      (rand) => {
        const [x, y] =
          COLIBRI_POINTS[Math.floor(rand() * COLIBRI_POINTS.length)];
        return new Vector3(x + rand() - 0.5, 0.4, -y + rand() - 0.5);
      },
      {
        count: 420,
        rise: 26,
        sway: 3.2,
        wind: new Vector3(7, 0, -4),
        rate: 0.11,
        size: 0.3,
        tint: [1.5, 0.92, 0.38],
        seed: 91,
      },
      shared
    )
  );
  return {
    group,
    update(seconds) {
      bird.update?.(seconds);
      walkers.update?.(seconds);
    },
  };
}
