import {
  Color,
  FogExp2,
  type Mesh,
  PerspectiveCamera,
  type PointsMaterial,
  Scene,
  type ShaderMaterial,
  Vector2,
  WebGLRenderer,
} from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { FXAAPass } from "three/examples/jsm/postprocessing/FXAAPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { ARRIVAL_AZIMUTH, sandHeight } from "./desert/ground";
import { mix, type Shared, type Site, smooth, STILL_LAYER } from "./desert/kit";
import { buildOasis } from "./desert/oasis";
import { buildPampa } from "./desert/pampa";
import { buildSky, MOON } from "./desert/sky";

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

const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const NIGHT = new Color("#070b16");
const HAZE = new Color().setRGB(0.0075, 0.0115, 0.025);
const LANDING = { pitch: (11.5 * Math.PI) / 180, distance: 168, look: 9 };

const MOON_RISE = Math.tan(
  Math.asin(MOON.y) +
    Math.atan2(
      LANDING.distance * Math.sin(LANDING.pitch) - LANDING.look,
      LANDING.distance * Math.cos(LANDING.pitch)
    )
);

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
  const shared: Shared = {
    time: { value: START_SECONDS },
    height: { value: 900 },
  };
  const { time } = shared;
  const { group: sky, moon } = buildSky(shared);
  scene.add(sky);

  const camera = new PerspectiveCamera(38, 1, 0.5, 1700);
  camera.layers.enable(STILL_LAYER);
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
      ground * Math.sin(view.azimuth),
      home.distance * Math.sin(pitch),
      ground * Math.cos(view.azimuth)
    );
    camera.lookAt(0, home.look, 0);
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
    shared.height.value = height * ratio;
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
    site?.update?.(time.value);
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
    const built =
      place === "colibri"
        ? await buildPampa(shared, step)
        : await buildOasis(shared, step);
    scene.add(built.group);
    built.update?.(time.value);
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
      site?.dispose?.();
      composer.passes.forEach((pass) => pass.dispose());
      composer.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
