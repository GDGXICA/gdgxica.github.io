import {
  BufferGeometry,
  CanvasTexture,
  DoubleSide,
  Float32BufferAttribute,
  InstancedBufferAttribute,
  InstancedMesh,
  Matrix4,
  PlaneGeometry,
  Quaternion,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector3,
} from "three";
import { ARRIVAL_AZIMUTH, LAGOON_SCALE, oasisHeight } from "./ground";
import { seeded, type Shared } from "./kit";
import { MOON } from "./sky";

const towardCamera = (x: number, z: number) =>
  x * Math.sin(ARRIVAL_AZIMUTH) + z * Math.cos(ARRIVAL_AZIMUTH);

export function shorePoint(angle: number, k: number): [number, number] {
  return [
    Math.cos(angle) * 8 * LAGOON_SCALE * k,
    Math.sin(angle) * 17.5 * LAGOON_SCALE * k,
  ];
}

const PLANT_UNIFORMS = () =>
  UniformsUtils.merge([UniformsLib.fog, { uMoon: { value: MOON } }]);

const PLANT_LIGHT = /* glsl */ `
  vec3 plantLight(vec3 base, vec3 n, vec3 eye, float above, float warmth, vec3 tint, float sheen) {
    vec3 moon = normalize(uMoon);
    float back = pow(clamp(1.0 - abs(dot(n, eye)), 0.0, 1.0), 2.2) * clamp(dot(n, moon) * 0.5 + 0.6, 0.0, 1.0);
    float under = exp(-max(above, 0.0) * 0.2) * (0.45 + 0.55 * clamp(0.4 - n.y, 0.0, 1.0));
    vec3 color = base * (0.55 + 0.45 * n.y);
    color += vec3(0.07, 0.085, 0.12) * back * sheen;
    color += tint * under * warmth;
    return color;
  }
`;

function foliageTexture(): CanvasTexture {
  const size = 128;
  const rand = seeded(53);
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d")!;
  for (let i = 0; i < 150; i++) {
    const out = Math.sqrt(rand()) * 0.4 * size;
    const a = rand() * Math.PI * 2;
    const tone = Math.round(90 + rand() * 165);
    ctx.fillStyle = `rgb(${tone},${tone},${tone})`;
    ctx.beginPath();
    ctx.ellipse(
      size / 2 + Math.cos(a) * out,
      size / 2 + Math.sin(a) * out,
      7 + rand() * 5,
      2.4 + rand() * 2,
      rand() * Math.PI,
      0,
      Math.PI * 2
    );
    ctx.fill();
  }
  return new CanvasTexture(canvas);
}

export function buildTrees(shared: Shared): InstancedMesh {
  const rand = seeded(67);
  const spots: number[] = [];
  const domes: number[] = [];
  const looks: number[] = [];
  const at = new Vector3();
  for (let i = 0; i < 170; i++) {
    const [x, z] = shorePoint(rand() * Math.PI * 2, 1.36 + rand() * 1.05);
    const front = towardCamera(x, z);
    if (front > 26 && rand() < 0.86) continue;
    const ground = Math.max(0, oasisHeight(x, z));
    if (ground > 9) continue;
    const size = (front > 26 ? 1.9 : 2.7) + rand() * 2;
    const warmth = 0.3 + rand() * 0.9;
    const phase = rand() * 6.28;
    const leaves = Math.round(26 + size * 13);
    for (let l = 0; l < leaves; l++) {
      const turn = rand() * Math.PI * 2;
      const up = -0.45 + rand() * 1.45;
      const flat = Math.sqrt(Math.max(0, 1 - up * up));
      const lobe = 0.8 + 0.28 * Math.sin(turn * 3 + phase) + rand() * 0.16;
      at.set(Math.cos(turn) * flat, up, Math.sin(turn) * flat);
      spots.push(
        x + at.x * size * 1.25 * lobe,
        ground + size * 1.05 + at.y * size * 0.95 * lobe,
        z + at.z * size * 1.25 * lobe,
        size * (0.42 + rand() * 0.3)
      );
      domes.push(at.x, at.y, at.z);
      looks.push(ground, phase + l, warmth, rand());
    }
  }
  const geometry = new PlaneGeometry(1, 1);
  const attribute = (values: number[], width: number) =>
    new InstancedBufferAttribute(new Float32Array(values), width);
  geometry.setAttribute("aSpot", attribute(spots, 4));
  geometry.setAttribute("aDome", attribute(domes, 3));
  geometry.setAttribute("aLook", attribute(looks, 4));
  const material = new ShaderMaterial({
    uniforms: PLANT_UNIFORMS(),
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      attribute vec4 aSpot;
      attribute vec3 aDome;
      attribute vec4 aLook;
      uniform float uTime;
      varying vec3 vDome;
      varying vec3 vAt;
      varying vec2 vLeaf;
      varying vec3 vLook;
      void main() {
        float above = aSpot.y - aLook.x;
        vec3 at = aSpot.xyz;
        at.x += sin(uTime * 0.9 + at.z * 0.12 + at.x * 0.05) * 0.03 * above;
        at.y += sin(uTime * 2.1 + aLook.y) * 0.05;
        float turn = aLook.w * 6.283 + 0.12 * sin(uTime * 1.6 + aLook.y);
        vec2 corner = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * position.xy * aSpot.w * 2.0;
        vDome = aDome;
        vAt = at;
        vLeaf = uv;
        vLook = vec3(above, aLook.z, aLook.w);
        vec4 mvPosition = modelViewMatrix * vec4(at, 1.0);
        mvPosition.xy += corner;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform vec3 uMoon;
      uniform sampler2D uLeaf;
      varying vec3 vDome;
      varying vec3 vAt;
      varying vec2 vLeaf;
      varying vec3 vLook;
      ${PLANT_LIGHT}
      void main() {
        vec4 leaf = texture2D(uLeaf, vLeaf);
        if (leaf.a < 0.5) discard;
        vec3 n = normalize(vDome);
        vec3 eye = normalize(cameraPosition - vAt);
        vec3 base = mix(vec3(0.007, 0.014, 0.007), vec3(0.03, 0.046, 0.017), leaf.r * (0.5 + 0.5 * vLook.z));
        vec3 color = plantLight(base, n, eye, vLook.x, vLook.y * leaf.r, vec3(0.17, 0.1, 0.03), 0.24 * leaf.r);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  material.uniforms.uTime = shared.time;
  material.uniforms.uLeaf = { value: foliageTexture() };
  const mesh = new InstancedMesh(geometry, material, spots.length / 4);
  const still = new Matrix4();
  for (let i = 0; i < mesh.count; i++) mesh.setMatrixAt(i, still);
  mesh.frustumCulled = false;
  return mesh;
}

function palmGeometry(): BufferGeometry {
  const rand = seeded(23);
  const positions: number[] = [];
  const leaves: number[] = [];
  const index: number[] = [];
  const sides = 6;
  const rings = 7;
  for (let r = 0; r <= rings; r++) {
    const t = r / rings;
    const radius = 0.03 - 0.011 * t + (r % 2 ? 0.0025 : 0);
    for (let s = 0; s < sides; s++) {
      const a = (s / sides) * Math.PI * 2;
      positions.push(Math.cos(a) * radius, t, Math.sin(a) * radius);
      leaves.push(-1, 0);
      if (r < rings) {
        const k = r * sides + s;
        const next = r * sides + ((s + 1) % sides);
        index.push(k, k + sides, next, next, k + sides, next + sides);
      }
    }
  }
  const frond = (
    dir: number,
    reach: number,
    lift: number,
    droop: number,
    width: number
  ) => {
    const cuts = 8;
    const dx = Math.cos(dir);
    const dz = Math.sin(dir);
    for (let c = 0; c <= cuts; c++) {
      const s = c / cuts;
      const wide = width * Math.sin(Math.PI * (0.1 + 0.86 * s));
      const y = 0.985 + reach * (lift * s - droop * s * s);
      for (const side of [-1, 0, 1]) {
        positions.push(
          dx * reach * s - dz * wide * side,
          y - Math.abs(side) * wide * 0.5,
          dz * reach * s + dx * wide * side
        );
        leaves.push(s + 0.001, side);
        if (c < cuts && side < 1) {
          const k = positions.length / 3 - 1;
          index.push(k, k + 1, k + 3, k + 3, k + 1, k + 4);
        }
      }
    }
  };
  for (let f = 0; f < 17; f++) {
    const dir = f * 2.39996;
    const young = f < 5;
    frond(
      dir,
      (young ? 0.3 : 0.4) + rand() * 0.06,
      young ? 1.15 : 0.62 - rand() * 0.25,
      young ? 0.6 : 0.95 + rand() * 0.35,
      0.085
    );
  }
  for (let f = 0; f < 9; f++) {
    frond(f * 0.7 + rand() * 0.3, 0.13 + rand() * 0.04, -0.6, 1.3, 0.05);
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aLeaf", new Float32BufferAttribute(leaves, 2));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  return geometry;
}

export function buildPalms(shared: Shared): InstancedMesh {
  const rand = seeded(29);
  const matrices: Matrix4[] = [];
  const looks: number[] = [];
  const tints: number[] = [];
  const turn = new Quaternion();
  const up = new Vector3(0, 1, 0);
  const count = 78;
  for (let i = 0; i < count; i++) {
    const angle = (i / count) * Math.PI * 2 + rand() * 0.24;
    const [x, z] = shorePoint(angle, 1.2 + rand() * rand() * 0.75);
    const front = towardCamera(x, z);
    if (front > 34 && rand() < 0.6) continue;
    if (front < -20 && rand() < 0.35) continue;
    const height = 9 + rand() * 6.5;
    turn.setFromAxisAngle(up, rand() * 6.28);
    matrices.push(
      new Matrix4().compose(
        new Vector3(x, Math.max(0, oasisHeight(x, z)) - 0.1, z),
        turn,
        new Vector3(height * 0.95, height, height * 0.95)
      )
    );
    const lean = rand() * 6.28;
    const bend = 0.04 + rand() * 0.12;
    looks.push(Math.cos(lean) * bend, Math.sin(lean) * bend, rand() * 6.28);
    const lit = rand();
    if (lit < 0.14) tints.push(0.02, 0.15, 0.1);
    else if (lit < 0.6) tints.push(0.17, 0.1, 0.03);
    else tints.push(0.05, 0.034, 0.013);
  }
  const geometry = palmGeometry();
  geometry.setAttribute(
    "aLook",
    new InstancedBufferAttribute(new Float32Array(looks), 3)
  );
  geometry.setAttribute(
    "aTint",
    new InstancedBufferAttribute(new Float32Array(tints), 3)
  );
  const material = new ShaderMaterial({
    uniforms: PLANT_UNIFORMS(),
    fog: true,
    side: DoubleSide,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      attribute vec2 aLeaf;
      attribute vec3 aLook;
      attribute vec3 aTint;
      uniform float uTime;
      varying vec3 vNormal;
      varying vec3 vAt;
      varying vec3 vTint;
      varying vec3 vLeaf;
      void main() {
        vec3 p = position;
        float s = max(aLeaf.x, 0.0);
        float gust = sin(uTime * 1.1 + aLook.z) + 0.5 * sin(uTime * 2.3 + aLook.z * 2.0 + s * 3.0);
        p.xz += (aLook.xy + 0.008 * gust) * p.y * p.y;
        p.y += s * s * 0.022 * sin(uTime * 1.9 + aLook.z + atan(position.z, position.x) * 2.0);
        p.xz += s * s * 0.014 * gust;
        vec4 at = instanceMatrix * vec4(p, 1.0);
        vNormal = normalize(mat3(instanceMatrix) * normal);
        vAt = at.xyz;
        vTint = aTint;
        vLeaf = vec3(aLeaf, position.y);
        vec4 mvPosition = modelViewMatrix * at;
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform vec3 uMoon;
      varying vec3 vNormal;
      varying vec3 vAt;
      varying vec3 vTint;
      varying vec3 vLeaf;
      ${PLANT_LIGHT}
      void main() {
        vec3 n = normalize(vNormal);
        if (!gl_FrontFacing) n = -n;
        vec3 eye = normalize(cameraPosition - vAt);
        bool leaf = vLeaf.x > 0.0;
        float side = abs(vLeaf.y);
        if (leaf && side > 0.1 && fract(vLeaf.x * 17.0 - side * 1.7) > 0.58) discard;
        vec3 base = leaf
          ? mix(vec3(0.02, 0.04, 0.014), vec3(0.05, 0.085, 0.028), side) * (0.55 + 0.7 * vLeaf.x)
          : vec3(0.05, 0.034, 0.02) * (0.7 + 0.3 * sin(vLeaf.z * 90.0));
        float glow = leaf ? 0.95 * exp(-vLeaf.x * 1.9) : 1.5 * exp(-vLeaf.z * 1.6);
        vec3 color = plantLight(base, n, eye, 0.0, glow, vTint * 0.8, 0.6);
        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  material.uniforms.uTime = shared.time;
  const mesh = new InstancedMesh(geometry, material, matrices.length);
  matrices.forEach((matrix, i) => mesh.setMatrixAt(i, matrix));
  mesh.frustumCulled = false;
  return mesh;
}
