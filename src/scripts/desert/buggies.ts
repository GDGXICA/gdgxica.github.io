import {
  AdditiveBlending,
  BufferGeometry,
  CanvasTexture,
  Color,
  ConeGeometry,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  LineBasicMaterial,
  LineSegments,
  Mesh,
  Points,
  PointsMaterial,
  ShaderMaterial,
  Vector3,
} from "three";
import { oasisHeight } from "./ground";
import { lineSet, seeded, type Site, STILL_LAYER } from "./kit";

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

export function buildBuggies(count: number): Site {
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

  group.traverse((object) => object.layers.set(STILL_LAYER));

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
