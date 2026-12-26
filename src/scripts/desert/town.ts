import {
  BoxGeometry,
  BufferGeometry,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  InstancedBufferAttribute,
  InstancedMesh,
  LatheGeometry,
  Matrix4,
  MeshBasicMaterial,
  Quaternion,
  ShaderMaterial,
  UniformsLib,
  UniformsUtils,
  Vector2,
  Vector3,
} from "three";
import { crestPoint, LAGOON, LAGOON_SCALE, oasisHeight } from "./ground";
import {
  drift,
  GLSL_NOISE,
  type Lamp,
  lampPoints,
  lineSet,
  mix,
  seeded,
  type Shared,
  type Site,
  STILL_LAYER,
} from "./kit";
import { shorePoint } from "./plants";

export const FIRE = new Vector3(20, 0, 89);

const UP = new Vector3(0, 1, 0);

function buildHouses(shared: Shared): InstancedMesh {
  const rand = seeded(113);
  const matrices: Matrix4[] = [];
  const looks: number[] = [];
  const taken: { x: number; z: number; r: number }[] = [];
  const turn = new Quaternion();
  for (let i = 0; i < 420 && matrices.length < 58; i++) {
    const angle = -Math.PI * (0.06 + rand() * 0.98);
    const [x, z] = shorePoint(angle, 1.5 + rand() * 0.85);
    const width = 8 + rand() * 8;
    const depth = 6 + rand() * 4;
    const r = Math.max(width, depth) * 0.56;
    const ground = Math.max(0, oasisHeight(x, z));
    if (ground > 7) continue;
    if (taken.some((t) => Math.hypot(t.x - x, t.z - z) < t.r + r)) continue;
    taken.push({ x, z, r });
    const floors = 1 + Math.floor(rand() * 3.2);
    const height = floors * 2.7 + 1.4;
    turn.setFromAxisAngle(UP, -angle + (rand() - 0.5) * 0.3);
    matrices.push(
      new Matrix4().compose(
        new Vector3(x, ground - 1, z),
        turn,
        new Vector3(depth, height, width)
      )
    );
    looks.push(depth, height, width, rand());
  }
  const geometry = new BoxGeometry(1, 1, 1);
  geometry.translate(0, 0.5, 0);
  geometry.setAttribute(
    "aLook",
    new InstancedBufferAttribute(new Float32Array(looks), 4)
  );
  const material = new ShaderMaterial({
    uniforms: UniformsUtils.merge([UniformsLib.fog, {}]),
    fog: true,
    vertexShader: /* glsl */ `
      #include <fog_pars_vertex>
      attribute vec4 aLook;
      varying vec3 vFace;
      varying vec3 vSpot;
      varying vec2 vLook;
      void main() {
        vFace = normal;
        vSpot = position * aLook.xyz - vec3(0.0, 1.0, 0.0);
        vLook = aLook.yw;
        vec4 mvPosition = modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        #include <fog_vertex>
      }
    `,
    fragmentShader: /* glsl */ `
      #include <fog_pars_fragment>
      uniform float uTime;
      varying vec3 vFace;
      varying vec3 vSpot;
      varying vec2 vLook;
      ${GLSL_NOISE}
      void main() {
        float seed = vLook.y;
        float roof = step(0.5, vFace.y);
        float along = abs(vFace.x) > 0.5 ? vSpot.z : vSpot.x;
        vec2 cell = vec2(along / 1.7 + seed * 3.0, vSpot.y / 2.7);
        vec2 id = floor(cell);
        vec2 f = fract(cell);
        float pane = step(0.24, f.x) * step(f.x, 0.76) * step(0.26, f.y) * step(f.y, 0.76);
        pane *= step(vSpot.y, vLook.x - 1.5) * (1.0 - roof);
        float h = hash(id + vec2(seed * 91.0, vFace.x * 5.0 + vFace.z * 9.0));
        float slow = noise(vec2(uTime * 0.05 + h * 60.0, h * 17.0));
        float lit = smoothstep(0.36, 0.42, h * 0.75 + slow * 0.35);

        vec3 paint = mix(vec3(0.95, 0.72, 0.46), vec3(0.8, 0.82, 0.86), step(0.62, seed));
        paint = mix(paint, vec3(0.85, 0.42, 0.26), step(0.86, seed));
        float street = exp(-max(vSpot.y, 0.0) * 0.42);
        vec3 color = paint * (vec3(0.012, 0.014, 0.022) + vec3(0.19, 0.115, 0.045) * street);
        color = mix(color, vec3(0.016, 0.018, 0.026), roof);

        vec3 lamp = mix(vec3(1.25, 0.72, 0.28), vec3(1.1, 0.95, 0.68), step(0.6, fract(h * 7.0)));
        lamp = mix(lamp, vec3(0.2, 0.72, 0.95), step(0.94, fract(h * 13.0)));
        color = mix(color, lamp * (0.55 + 0.45 * fract(h * 29.0)), pane * lit);
        color = mix(color, vec3(0.012, 0.016, 0.026), pane * (1.0 - lit) * 0.8);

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

function promenade(shared: Shared): Group {
  const group = new Group();
  const rand = seeded(77);
  const iron = lineSet();
  const posts = lineSet();
  const lamps: Lamp[] = [];
  const at = (t: number, k: number, y: number) => {
    const s = (((t % 1) + 1) % 1) * LAGOON.length;
    const i = Math.floor(s);
    const [x0, z0] = LAGOON[i];
    const [x1, z1] = LAGOON[(i + 1) % LAGOON.length];
    return new Vector3(
      mix(x0, x1, s - i) * LAGOON_SCALE * k,
      y,
      mix(z0, z1, s - i) * LAGOON_SCALE * k
    );
  };
  const balusters = 220;
  for (let i = 0; i < balusters; i++) {
    const t = i / balusters;
    const next = (i + 1) / balusters;
    iron.add(at(t, 1.1, 0), at(t, 1.1, 1));
    iron.add(at(t, 1.1, 1), at(next, 1.1, 1));
    iron.add(at(t, 1.1, 0.25), at(next, 1.1, 0.25));
  }
  const count = 30;
  const tops: Vector3[] = [];
  for (let i = 0; i < count; i++) {
    const t = i / count;
    const foot = at(t, 1.17, 0);
    const top = at(t, 1.17, 4.4);
    const head = at(t, 1.13, 4.6);
    tops.push(top);
    posts.add(foot, top);
    posts.add(top, head);
    lamps.push({
      at: head,
      size: 4.4,
      tint: i % 7 === 3 ? [1.25, 1.35, 1.5] : [1.7, 1.02, 0.42],
    });
  }
  const bulbs = 9;
  tops.forEach((from, i) => {
    const to = tops[(i + 1) % count];
    if (from.z > 26) return;
    for (let b = 1; b < bulbs; b++) {
      const t = b / bulbs;
      const spot = from.clone().lerp(to, t);
      spot.y -= 4 * 1.1 * t * (1 - t);
      lamps.push({
        at: spot,
        size: 1.5,
        tint: [1.25, 0.78, 0.36],
        flicker: 0.12,
      });
    }
  });
  for (let i = 0; i < 46; i++) {
    const [x, z] = shorePoint(-Math.PI * rand(), 1.35 + rand() * 0.9);
    const ground = oasisHeight(x, z);
    if (ground > 8) continue;
    lamps.push({
      at: new Vector3(x, Math.max(0, ground) + 1.2 + rand() * 2.6, z),
      size: 2.6 + rand() * 2.6,
      tint: rand() < 0.12 ? [0.3, 0.9, 1.1] : [1.4, 0.8, 0.32],
    });
  }

  const mastX = 47;
  const mastZ = -86;
  const base = Math.max(0, oasisHeight(mastX, mastZ));
  const tall = 34;
  const corner = (y: number, i: number) => {
    const w = 1.1 * (1 - (0.75 * y) / tall);
    const a = (i / 3) * Math.PI * 2;
    return new Vector3(
      mastX + Math.cos(a) * w,
      base + y,
      mastZ + Math.sin(a) * w
    );
  };
  for (let y = 0; y < tall; y += 2) {
    for (let i = 0; i < 3; i++) {
      posts.add(corner(y, i), corner(y + 2, i));
      posts.add(corner(y, i), corner(y + 2, i + 1));
    }
  }
  for (const y of [tall * 0.5, tall]) {
    lamps.push({
      at: new Vector3(mastX, base + y + 0.4, mastZ),
      size: 5.5,
      tint: [1.9, 0.14, 0.08],
      blink: true,
    });
  }

  group.add(
    iron.build("#8d7a56", 0.6),
    posts.build("#6f6a62", 0.75),
    lampPoints(lamps, shared)
  );
  return group;
}

function boatGeometry(): BufferGeometry {
  const positions: number[] = [];
  const parts: number[] = [];
  const quad = (
    a: number[],
    b: number[],
    c: number[],
    d: number[],
    part: number
  ) => {
    positions.push(...a, ...b, ...c, ...a, ...c, ...d);
    for (let i = 0; i < 6; i++) parts.push(part);
  };
  const stations = 7;
  const rib = (i: number, rim: boolean) => {
    const t = (i / stations) * 2 - 1;
    const wide = 0.95 * Math.pow(1 - Math.pow(Math.abs(t), 2.6), 0.6);
    return {
      x: t * (rim ? 2.6 : 2.2),
      y: rim ? 0.75 + 0.35 * t * t : -0.1,
      w: rim ? wide : wide * 0.6,
    };
  };
  for (let i = 0; i < stations; i++) {
    const [a, b] = [rib(i, true), rib(i + 1, true)];
    const [c, d] = [rib(i, false), rib(i + 1, false)];
    for (const side of [-1, 1]) {
      quad(
        [a.x, a.y, a.w * side],
        [b.x, b.y, b.w * side],
        [d.x, d.y, d.w * side],
        [c.x, c.y, c.w * side],
        0
      );
    }
    quad(
      [a.x, 0.35, a.w * 0.85],
      [b.x, 0.35, b.w * 0.85],
      [b.x, 0.35, -b.w * 0.85],
      [a.x, 0.35, -a.w * 0.85],
      1
    );
  }
  quad([-1.5, 2.5, -1], [1.5, 2.5, -1], [1.5, 2.75, 0], [-1.5, 2.75, 0], 2);
  quad([-1.5, 2.75, 0], [1.5, 2.75, 0], [1.5, 2.5, 1], [-1.5, 2.5, 1], 2);
  for (const x of [-1.4, 1.4]) {
    for (const z of [-0.8, 0.8]) {
      quad(
        [x - 0.05, 0.6, z],
        [x + 0.05, 0.6, z],
        [x + 0.05, 2.5, z],
        [x - 0.05, 2.5, z],
        1
      );
    }
  }
  const geometry = new BufferGeometry();
  geometry.setAttribute("position", new Float32BufferAttribute(positions, 3));
  geometry.setAttribute("aPart", new Float32BufferAttribute(parts, 1));
  geometry.computeVertexNormals();
  return geometry;
}

function buildBoats(shared: Shared): Site {
  const rand = seeded(19);
  const paints = [
    "#c8352b",
    "#2f6fd6",
    "#e0a526",
    "#2f9a58",
    "#d9d5c8",
    "#c8352b",
    "#2f6fd6",
  ];
  const boats = paints.map((paint, i) => ({
    paint: new Color(paint),
    x: (rand() - 0.5) * 16,
    z: -38 + i * 12.5,
    reach: 3.5 + rand() * 3,
    pace: 0.05 + rand() * 0.05,
    phase: rand() * 6.28,
  }));
  const geometry = boatGeometry();
  const tints = boats.flatMap(({ paint }) => [paint.r, paint.g, paint.b]);
  geometry.setAttribute(
    "aTint",
    new InstancedBufferAttribute(new Float32Array(tints), 3)
  );
  const mesh = new InstancedMesh(
    geometry,
    new ShaderMaterial({
      side: DoubleSide,
      vertexShader: /* glsl */ `
        attribute float aPart;
        attribute vec3 aTint;
        varying vec3 vPaint;
        varying float vGlow;
        void main() {
          vPaint = aPart < 0.5 ? aTint : (aPart < 1.5 ? vec3(0.3, 0.2, 0.12) : mix(aTint, vec3(0.9), 0.35));
          vGlow = exp(-length(position - vec3(0.0, 1.9, 0.0)) * 0.55);
          gl_Position = projectionMatrix * modelViewMatrix * instanceMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        varying vec3 vPaint;
        varying float vGlow;
        void main() {
          vec3 color = vPaint * (vec3(0.05, 0.055, 0.075) + vec3(1.0, 0.68, 0.34) * vGlow * 0.95);
          gl_FragColor = vec4(color, 1.0);
          #include <colorspace_fragment>
        }
      `,
    }),
    boats.length
  );
  mesh.frustumCulled = false;
  const lanterns = lampPoints(
    boats.map(() => ({
      at: new Vector3(),
      size: 4.2,
      tint: [1.7, 1.05, 0.46],
      flicker: 0.22,
    })),
    shared
  );
  const lantern = lanterns.geometry.getAttribute("position");
  const matrix = new Matrix4();
  const at = new Vector3();
  const turn = new Quaternion();
  const roll = new Quaternion();
  const ahead = new Vector3(1, 0, 0);
  const scale = new Vector3(1.25, 1.25, 1.25);
  const update = (seconds: number) => {
    boats.forEach(({ x, z, reach, pace, phase }, i) => {
      const a = seconds * pace + phase;
      at.set(
        x + Math.cos(a) * reach,
        0.08 + 0.09 * Math.sin(seconds * 1.4 + phase),
        z + Math.sin(a) * reach
      );
      turn.setFromAxisAngle(UP, -a - Math.PI / 2);
      roll.setFromAxisAngle(ahead, 0.05 * Math.sin(seconds * 1.1 + phase));
      matrix.compose(at, turn.multiply(roll), scale);
      mesh.setMatrixAt(i, matrix);
      lantern.setXYZ(i, at.x, at.y + 2.7, at.z);
    });
    mesh.instanceMatrix.needsUpdate = true;
    lantern.needsUpdate = true;
  };
  update(0);
  const group = new Group();
  group.add(mesh, lanterns);
  return { group, update };
}

function personGeometry(): BufferGeometry {
  const profile = [
    [0.12, 0],
    [0.17, 0.75],
    [0.25, 1.15],
    [0.22, 1.36],
    [0.07, 1.42],
    [0.14, 1.52],
    [0.14, 1.66],
    [0, 1.76],
  ].map(([x, y]) => new Vector2(x, y));
  return new LatheGeometry(profile, 7);
}

function buildPeople(shared: Shared): Site {
  const rand = seeded(47);
  const group = new Group();
  const seats = 9;
  const hikers = Array.from({ length: 13 }, (_, i) => ({
    lead: i * 0.032 + rand() * 0.012 + (i > 6 ? 0.28 : 0),
    bob: rand() * 6.28,
  }));
  const strollers = 34;
  const people = new InstancedMesh(
    personGeometry(),
    new MeshBasicMaterial({ color: "#171210" }),
    seats + hikers.length + strollers
  );
  people.frustumCulled = false;
  const matrix = new Matrix4();
  const stand = (i: number, x: number, y: number, z: number, tall = 1) => {
    matrix.makeScale(1, tall, 1).setPosition(x, y, z);
    people.setMatrixAt(i, matrix);
  };

  const floor = oasisHeight(FIRE.x, FIRE.z);
  for (let i = 0; i < seats; i++) {
    const a = (i / seats) * Math.PI * 2 + rand() * 0.3;
    const x = FIRE.x + Math.cos(a) * (3.4 + rand());
    const z = FIRE.z + Math.sin(a) * (3.4 + rand());
    stand(i, x, oasisHeight(x, z), z, rand() < 0.5 ? 0.66 : 1);
  }
  for (let i = 0; i < strollers; i++) {
    const [x, z] = shorePoint(rand() * 6.28, 1.22 + rand() * 0.1);
    stand(seats + hikers.length + i, x, 0, z, 0.9 + rand() * 0.15);
  }

  const torches = lampPoints(
    hikers.map(() => ({
      at: new Vector3(),
      size: 3.4,
      tint: [1.5, 1.45, 1.25],
      flicker: 0.15,
    })),
    shared
  );
  const torch = torches.geometry.getAttribute("position");
  const update = (seconds: number) => {
    hikers.forEach(({ lead, bob }, i) => {
      const t = (lead + seconds * 0.0035) % 1;
      const [x, z] = crestPoint(mix(-2.75, -1.25, t));
      const y = oasisHeight(x, z);
      stand(seats + i, x, y, z, 1.25);
      torch.setXYZ(i, x, y + 1.9 + 0.12 * Math.sin(seconds * 4 + bob), z);
    });
    people.instanceMatrix.needsUpdate = true;
    torch.needsUpdate = true;
  };
  update(0);

  const flames = lampPoints(
    [0, 1, 2, 3].map((i) => ({
      at: new Vector3(
        FIRE.x + Math.cos(i * 1.7) * 0.4,
        floor + 0.6 + i * 0.45,
        FIRE.z + Math.sin(i * 1.7) * 0.4
      ),
      size: 5 - i * 0.8,
      tint: [2, 0.8 - i * 0.06, 0.2],
      flicker: 0.6,
    })),
    shared
  );
  const logs = lineSet();
  for (let i = 0; i < 5; i++) {
    const a = i * 1.26;
    logs.add(
      new Vector3(FIRE.x + Math.cos(a), floor + 0.1, FIRE.z + Math.sin(a)),
      new Vector3(FIRE.x, floor + 0.9, FIRE.z)
    );
  }
  group.add(
    people,
    torches,
    flames,
    logs.build("#8a4a20", 0.9),
    drift(
      (next) =>
        new Vector3(
          FIRE.x + (next() - 0.5) * 1.6,
          floor + 0.6,
          FIRE.z + (next() - 0.5) * 1.6
        ),
      {
        count: 70,
        rise: 15,
        sway: 2,
        wind: new Vector3(3, 0, -1),
        rate: 0.34,
        size: 0.5,
        tint: [2, 0.95, 0.3],
        seed: 5,
      },
      shared
    )
  );
  return { group, update };
}

export function buildTown(shared: Shared): Site {
  const group = new Group();
  const boats = buildBoats(shared);
  const people = buildPeople(shared);
  const sand = drift(
    (rand) => {
      const [x, z] = crestPoint(rand() * Math.PI * 2);
      const out = 1 + (rand() - 0.5) * 0.03;
      return new Vector3(x * out, oasisHeight(x * out, z * out) + 0.3, z * out);
    },
    {
      count: 1100,
      rise: 3.5,
      sway: 1.6,
      wind: new Vector3(24, -2.5, 7),
      rate: 0.24,
      size: 0.6,
      tint: [0.21, 0.19, 0.17],
      seed: 83,
    },
    shared
  );
  sand.layers.set(STILL_LAYER);
  group.add(
    buildHouses(shared),
    promenade(shared),
    boats.group,
    people.group,
    sand
  );
  return {
    group,
    update(seconds) {
      boats.update?.(seconds);
      people.update?.(seconds);
    },
  };
}
