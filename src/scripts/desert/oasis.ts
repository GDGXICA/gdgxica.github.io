import {
  BufferGeometry,
  Float32BufferAttribute,
  Group,
  Mesh,
  PlaneGeometry,
  ShaderMaterial,
  Shape,
  ShapeGeometry,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
  type PerspectiveCamera,
} from "three";
import { Reflector } from "three/examples/jsm/objects/Reflector.js";
import { buildBuggies } from "./buggies";
import {
  crestRadius,
  farHeight,
  LAGOON,
  LAGOON_SCALE,
  outerCrestRadius,
  sandHeight,
} from "./ground";
import {
  GLSL_NOISE,
  glowingLine,
  mix,
  type Shared,
  SHORE,
  type Site,
  smooth,
  type Step,
  STILL_LAYER,
} from "./kit";
import { buildPalms, buildTrees } from "./plants";
import { MOON } from "./sky";
import { buildTown, FIRE } from "./town";

const LAKE_RADII = () => new Vector2(8 * LAGOON_SCALE, 18 * LAGOON_SCALE);
const MIRROR = { width: 768, height: 512 };

function buildFarSand(): Mesh {
  const steps = 170;
  const size = 2600;
  const geometry = new PlaneGeometry(size, size, steps, steps);
  geometry.rotateX(-Math.PI / 2);
  const position = geometry.getAttribute("position");
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i);
    const z = position.getZ(i);
    const hollow = 1 - smooth(262, 296, Math.hypot(x, z));
    position.setY(i, farHeight(x, z) - 0.05 - 40 * hollow);
  }
  geometry.computeVertexNormals();
  const mesh = new Mesh(
    geometry,
    new ShaderMaterial({
      uniforms: UniformsUtils.merge([
        UniformsLib.fog,
        { uMoon: { value: MOON } },
      ]),
      fog: true,
      vertexShader: /* glsl */ `
        #include <fog_pars_vertex>
        varying vec3 vNormal;
        void main() {
          vNormal = normal;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }
      `,
      fragmentShader: /* glsl */ `
        #include <fog_pars_fragment>
        uniform vec3 uMoon;
        varying vec3 vNormal;
        void main() {
          float lit = smoothstep(-0.05, 0.6, dot(normalize(vNormal), uMoon));
          gl_FragColor = vec4(vec3(0.032, 0.027, 0.023) * (0.55 + 0.9 * lit), 1.0);
          #include <colorspace_fragment>
          #include <fog_fragment>
        }
      `,
    })
  );
  mesh.layers.set(STILL_LAYER);
  return mesh;
}

function sandGeometry(): BufferGeometry {
  const spokes = 400;
  const spans = [12, 36, 12, 26, 14];
  const rings = spans.reduce((sum, count) => sum + count, 0);
  const positions: number[] = [];
  const index: number[] = [];
  for (let s = 0; s <= spokes; s++) {
    const a = (s / spokes) * Math.PI * 2;
    const stretch = Math.hypot(Math.cos(a), 0.82 * Math.sin(a));
    const end = 316 * stretch;
    const crest = crestRadius(a);
    const stops = [
      0,
      62,
      crest,
      crest + 18,
      Math.min(outerCrestRadius(a), end - 16),
      end,
    ];
    spans.forEach((count, k) => {
      for (let n = k === 0 ? 0 : 1; n <= count; n++) {
        const reach = mix(stops[k], stops[k + 1], n / count) / stretch;
        const x = Math.cos(a) * reach;
        const z = Math.sin(a) * reach;
        positions.push(x, sandHeight(x, z), z);
      }
    });
    if (s === spokes) continue;
    const row = s * (rings + 1);
    for (let r = 0; r < rings; r++) {
      const k = row + r;
      const next = k + rings + 1;
      index.push(k, next, k + 1, k + 1, next, next + 1);
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setIndex(index);
  geometry.computeVertexNormals();
  const normal = geometry.getAttribute("normal");
  const last = spokes * (rings + 1);
  const seam = new Vector3();
  const other = new Vector3();
  for (let r = 0; r <= rings; r++) {
    seam.fromBufferAttribute(normal, r);
    seam.add(other.fromBufferAttribute(normal, last + r)).normalize();
    normal.setXYZ(r, seam.x, seam.y, seam.z);
    normal.setXYZ(last + r, seam.x, seam.y, seam.z);
  }
  return geometry;
}

function buildSand(shared: Shared): Mesh {
  const geometry = sandGeometry();

  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([
      UniformsLib.fog,
      {
        uLake: { value: LAKE_RADII() },
        uMoon: { value: MOON },
        uFire: { value: new Vector2(FIRE.x, FIRE.z) },
      },
    ]),
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      varying vec3 vNormal;
      varying vec3 vAt;
      void main() {
        vNormal = normal;
        vAt = position;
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
      uniform vec2 uFire;
      varying vec3 vNormal;
      varying vec3 vAt;
      ${GLSL_NOISE}
      void main() {
        vec2 p = vAt.xz;
        float grain = max(length(dFdx(p)), length(dFdy(p)));
        float near = 1.0 - smoothstep(0.1, 0.42, grain);
        vec3 n = normalize(vNormal);

        float bend = noise(p * 0.04) * 8.0 + noise(p * 0.13) * 2.0;
        float r1 = sin(dot(p, vec2(0.916, 0.4)) * 2.6 + bend);
        float r2 = sin(dot(p, vec2(0.196, 0.98)) * 3.4 + bend * 1.3);
        float ripple = mix(r1, r2, smoothstep(0.35, 0.75, noise(p * 0.02 + 3.1)));
        float flatness = smoothstep(0.55, 0.95, n.y);
        vec3 bumped = normalize(n + vec3(0.916, 0.0, 0.4) * ripple * 0.13 * near * flatness);

        float face = dot(bumped, uMoon);
        float lit = smoothstep(-0.12, 0.62, face);
        float graze = pow(clamp(1.0 - n.y, 0.0, 1.0), 1.3) * smoothstep(0.0, 0.4, face);
        float patchy = noise(p * 0.015 + 7.0);
        vec3 sand = mix(vec3(0.066, 0.05, 0.031), vec3(0.08, 0.055, 0.032), patchy);
        vec3 color = sand * (vec3(0.17, 0.2, 0.32) + vec3(1.32, 1.24, 1.12) * lit);
        color += vec3(0.13, 0.14, 0.165) * graze;
        color *= 1.0 + 0.12 * ripple * flatness * near;

        float d = length(p / uLake);
        float walk = smoothstep(1.03, 1.07, d) * (1.0 - smoothstep(1.24, 1.3, d));
        color = mix(color, vec3(0.1, 0.082, 0.056), walk * 0.6);
        float wet = 1.0 - smoothstep(0.96, 1.08, d);
        color = mix(color, vec3(0.011, 0.013, 0.014), wet * 0.8);
        float town = exp(-max(d - 1.1, 0.0) * 1.5);
        color += vec3(0.105, 0.062, 0.022) * town * (0.55 + 0.45 * noise(p * 0.35));

        float flame = 0.8 + 0.2 * sin(uTime * 8.3) * sin(uTime * 5.1);
        color += vec3(0.62, 0.24, 0.055) * exp(-length(p - uFire) * 0.2) * flame;

        float rise = vAt.y / 3.0;
        float thin = max(fwidth(rise), 1e-4);
        float minor = 1.0 - smoothstep(0.5, 1.4, abs(fract(rise + 0.5) - 0.5) / thin);
        float major = 1.0 - smoothstep(0.7, 1.8, abs(fract(rise / 5.0 + 0.5) - 0.5) * 5.0 / thin);
        float drawn = smoothstep(4.0, 7.0, vAt.y) * (1.0 - smoothstep(0.3, 0.75, thin));
        color += vec3(0.115, 0.08, 0.034) * (minor * 0.2 + major * 0.75) * drawn;

        vec2 cell = floor(p * 0.9);
        float seed = hash(cell + 17.0);
        vec2 local = fract(p * 0.9) - 0.5 - (vec2(hash(cell + 3.0), hash(cell + 5.0)) - 0.5) * 0.6;
        float speck = smoothstep(0.1, 0.0, length(local));
        float twinkle = 0.5 + 0.5 * sin(uTime * 2.2 + seed * 60.0);
        color += vec3(0.32, 0.29, 0.22) * step(0.985, seed) * speck * twinkle * lit * near;

        gl_FragColor = vec4(color, 1.0);
        #include <colorspace_fragment>
        #include <fog_fragment>
      }
    `,
  });
  material.uniforms.uTime = shared.time;
  return new Mesh(geometry, material);
}

function buildWater(shared: Shared): Reflector {
  const shape = new Shape(
    LAGOON.map(([x, z]) => new Vector2(x * LAGOON_SCALE, -z * LAGOON_SCALE))
  );
  const water = new Reflector(new ShapeGeometry(shape, 32), {
    textureWidth: MIRROR.width,
    textureHeight: MIRROR.height,
    multisample: 0,
    clipBias: 0.02,
    shader: {
      name: "Lagoon",
      uniforms: {
        color: { value: null },
        tDiffuse: { value: null },
        textureMatrix: { value: null },
        uTime: { value: 0 },
        uLake: { value: LAKE_RADII() },
        uMoon: { value: MOON },
      },
      vertexShader: /* glsl */ `
        uniform mat4 textureMatrix;
        varying vec4 vMirror;
        varying vec2 vPos;
        varying vec3 vWorld;
        void main() {
          vPos = vec2(position.x, -position.y);
          vMirror = textureMatrix * vec4(position, 1.0);
          vec4 world = modelMatrix * vec4(position, 1.0);
          vWorld = world.xyz;
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D tDiffuse;
        uniform vec3 color;
        uniform float uTime;
        uniform vec2 uLake;
        uniform vec3 uMoon;
        varying vec4 vMirror;
        varying vec2 vPos;
        varying vec3 vWorld;
        ${GLSL_NOISE}
        void main() {
          vec3 toEye = normalize(cameraPosition - vWorld);
          float slope = noise(vPos * vec2(0.55, 0.9) + vec2(uTime * 0.18, -uTime * 0.3)) - 0.5;
          float chop = noise(vPos * 1.9 + vec2(-uTime * 0.5, uTime * 0.38)) - 0.5;
          float fine = noise(vPos * 4.2 + uTime * 0.8) - 0.5;
          float wave = slope * 0.55 + chop * 0.3 + fine * 0.15;

          vec2 uv = vMirror.xy / vMirror.w;
          uv.x += wave * 0.011;
          vec3 mirror = vec3(0.0);
          float total = 0.0;
          for (int i = -3; i <= 3; i++) {
            float k = float(i);
            float weight = 1.0 - abs(k) * 0.2;
            vec2 smear = vec2(chop * 0.0025 * k, k * 0.011 + wave * 0.035);
            mirror += texture2D(tDiffuse, uv + smear).rgb * weight;
            total += weight;
          }
          mirror /= total;

          float still = noise(vPos * 0.12 + vec2(uTime * 0.05, -uTime * 0.03));
          vec3 depth = mix(vec3(0.004, 0.015, 0.02), vec3(0.008, 0.032, 0.034), still);
          float fresnel = 0.42 + 0.58 * pow(1.0 - clamp(toEye.y, 0.0, 1.0), 2.6);
          vec3 tone = depth * (1.0 - fresnel * 0.5) + mirror * fresnel * 1.5;

          float facing = smoothstep(0.1, 0.7, dot(normalize(-toEye.xz), normalize(uMoon.xz)));
          vec2 g = vPos - vec2(uLake.x * 0.2, uLake.y * 0.05);
          float path = exp(-(g.x * g.x * 0.03 + g.y * g.y * 0.0018));
          float glint = smoothstep(0.17, 0.34, wave + 0.12 * path);
          tone += vec3(0.75, 0.74, 0.68) * path * glint * facing * 0.55;

          float d = length(vPos / uLake);
          float foam = smoothstep(0.88, 0.99, d) * (0.4 + 0.6 * noise(vPos * 0.7 + uTime * 0.25));
          tone += vec3(0.05, 0.052, 0.046) * foam + color * 0.0;

          gl_FragColor = vec4(tone, 1.0);
          #include <colorspace_fragment>
        }
      `,
    },
  });
  const material = water.material as ShaderMaterial;
  material.uniforms.uTime = shared.time;
  water.rotation.x = -Math.PI / 2;
  water.position.y = 0.04;

  const mirrorScene = water.onBeforeRender;
  water.onBeforeRender = function (renderer, scene, camera, ...rest) {
    water.getReflectionCamera(camera as PerspectiveCamera).layers.set(0);
    const height = shared.height.value;
    shared.height.value = MIRROR.height;
    mirrorScene.call(water, renderer, scene, camera, ...rest);
    shared.height.value = height;
  };
  return water;
}

export async function buildOasis(shared: Shared, step: Step): Promise<Site> {
  const group = new Group();
  group.add(buildFarSand());
  await step();
  group.add(buildSand(shared));
  await step();

  const water = buildWater(shared);
  group.add(water);
  await step();

  group.add(buildTrees(shared), buildPalms(shared));
  await step();
  const town = buildTown(shared);
  group.add(town.group);
  await step();

  group.add(
    await glowingLine(
      LAGOON.map(
        ([x, z]) => new Vector3(x * LAGOON_SCALE, 0.2, z * LAGOON_SCALE)
      ),
      SHORE,
      shared.time,
      0.16,
      900,
      0.5,
      step
    )
  );
  await step();

  const buggies = buildBuggies(7);
  group.add(buggies.group);
  return {
    group,
    update(seconds) {
      buggies.update?.(seconds);
      town.update?.(seconds);
    },
    dispose: () => water.dispose(),
  };
}
