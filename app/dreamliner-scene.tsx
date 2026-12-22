'use client';
import { useEffect, useRef, type RefObject } from 'react';
import type {
  Material,
  Mesh,
  Sprite,
  SpriteMaterial,
  MeshStandardMaterial,
  Texture,
  WebGLRenderer,
} from 'three';
import { sceneAsset } from '@/lib/scene-assets';
import {
  sampleDreamlinerTour,
  tourAircraft,
  tourPixelRatio,
  tuningKey,
} from '@/lib/dreamliner-tour';
import {
  ENGINE_AXIS,
  EXHAUST_STATION,
  TURBINE_STATION,
  glowDisc,
  turbineRing,
  wingLift,
} from '@/lib/dreamliner-engine';
import {
  createFlightPerformance,
  createScrollPerformance,
  followFlightProgress,
} from '@/lib/bay-performance';
import { addDepthCut, addEngineFinish, addWingFlex } from '@/lib/airframe-flex';
import { addLivery, createLiveryTexture } from '@/lib/bay-livery';
import type { TextCut } from '@/lib/dreamliner-cut';
import { createWingSweep, createTailSweep } from '@/lib/wing-sweep';
import { CONTRAIL_SOURCES, createContrails } from '@/lib/dreamliner-contrails';
import { VORTEX_SOURCES, createVortices } from '@/lib/dreamliner-vortices';
import { createFlightTrack, type TrackSource } from '@/lib/dreamliner-track';
import { recordFlightMetric } from '@/lib/flight-metrics';
import { withTimeout } from '@/lib/abort';
import { uploadAhead } from '@/lib/upload-ahead';
import type { SkyHour } from '@/lib/sky-hour';
import { TOUR_LIGHT, type TourLight } from '@/lib/tour-light';
import { createRunningLights } from '@/lib/running-lights';

type Props = {
  progress: RefObject<number>;
  reducedMotion: boolean;
  paused?: boolean;
  /** The sky behind the aircraft, which it is lit to match. */
  hour?: SkyHour;
  /** The caption's glyph mask, for the wing to pass through the words. */
  cut?: RefObject<TextCut | null>;
  onFrame?: (
    progress: number,
    front: Float32Array,
    width: number,
    height: number,
    tail: Float32Array,
  ) => void;
  onStatus: (value: 'loading' | 'ready' | 'unavailable') => void;
  /**
   * The browser took the WebGL context back (memory pressure, a GPU reset, a
   * long stay in the background). Nothing failed to load, so the scene frees
   * itself and leaves the parent to mount a fresh one; without this callback
   * a lost context counts as a failure.
   */
  onLost?: () => void;
};

// The sky file is a photograph over open sea, so its lower half is dark
// water and a sun glint; the tour flies over a sunlit cloud deck. Below the
// horizon, fade the water to the white cloud band at the horizon, so the
// wing's underside and the belly catch cloud light as they would up there.
// After sunset the same sky is dimmed and tinted first, by whether a ray goes
// up, level or down to the deck.
function fillCloudDeck(
  { data, width, height }: { data?: unknown; width?: number; height?: number },
  utils: typeof import('three').DataUtils,
  tint?: TourLight['mirror']['tint'],
) {
  if (!(data instanceof Uint16Array || data instanceof Float32Array)) return;
  if (!width || !height) return;
  const half = data instanceof Uint16Array;
  const read = (i: number) => (half ? utils.fromHalfFloat(data[i]) : data[i]);
  const write = (i: number, v: number) => {
    data[i] = half ? utils.toHalfFloat(v) : v;
  };
  // Rows run top-down, from +90° at row 0 to −90° at the last.
  const elevation = (y: number) => (0.5 - (y + 0.5) / height) * Math.PI;
  if (tint)
    for (let y = 0; y < height; y++) {
      const e = elevation(y);
      const away = Math.min(1, Math.abs(e) / 0.5);
      const end = e > 0 ? tint.above : tint.below;
      for (let x = 0; x < width; x++)
        for (let c = 0; c < 3; c++) {
          const i = (y * width + x) * 4 + c;
          write(
            i,
            read(i) * (tint.horizon[c] + (end[c] - tint.horizon[c]) * away),
          );
        }
    }
  const band = [0, 0, 0];
  let n = 0;
  for (let y = 0; y < height; y++) {
    const e = elevation(y);
    if (e < 0 || e > 0.09) continue;
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) band[c] += read((y * width + x) * 4 + c);
    n += width;
  }
  if (!n) return;
  for (let y = 0; y < height; y++) {
    const e = elevation(y);
    if (e >= 0) continue;
    const t = Math.min(1, -e / 0.17),
      w = t * t * (3 - 2 * t);
    for (let x = 0; x < width; x++)
      for (let c = 0; c < 3; c++) {
        const i = (y * width + x) * 4 + c;
        write(i, read(i) * (1 - w) + (band[c] / n) * w);
      }
  }
}

export default function DreamlinerScene({
  progress,
  reducedMotion,
  paused = false,
  hour = 'day',
  cut,
  onFrame,
  onStatus,
  onLost,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const status = useRef(onStatus);
  const presentation = useRef(onFrame);
  useEffect(() => {
    presentation.current = onFrame;
  }, [onFrame]);
  const pausedRef = useRef(paused);
  const wakeRef = useRef<(() => void) | undefined>(undefined);
  const lostRef = useRef(onLost);
  useEffect(() => {
    pausedRef.current = paused;
    wakeRef.current?.();
  }, [paused]);
  useEffect(() => {
    status.current = onStatus;
  }, [onStatus]);
  useEffect(() => {
    lostRef.current = onLost;
  }, [onLost]);
  useEffect(() => {
    const element = host.current;
    if (!element) return;
    if (reducedMotion) {
      status.current('ready');
      return;
    }
    status.current('loading');
    const light = TOUR_LIGHT[hour];
    const controller = new AbortController();
    let disposed = false,
      frame = 0,
      visible = true,
      ready = false;
    let renderer: WebGLRenderer | undefined;
    const cleanups: (() => void)[] = [];
    const geometries = new Set<import('three').BufferGeometry>();
    const materials = new Set<Material>();
    const textures = new Set<Texture>();
    const release = () => {
      cancelAnimationFrame(frame);
      cleanups.splice(0).forEach((dispose) => dispose());
      geometries.forEach((g) => g.dispose());
      geometries.clear();
      materials.forEach((m) => m.dispose());
      materials.clear();
      textures.forEach((t) => t.dispose());
      textures.clear();
      if (renderer) {
        renderer.dispose();
        renderer.domElement.remove();
        renderer = undefined;
      }
    };
    const fail = () => {
      if (disposed) return;
      ready = false;
      disposed = true;
      controller.abort();
      release();
      recordFlightMetric('scene_asset_failure', 1);
      status.current('unavailable');
    };
    const start = async () => {
      const [T, { GLTFLoader }, { DRACOLoader }, { HDRLoader }] =
        await Promise.all([
          import('@/lib/dreamliner-three'),
          import('three/addons/loaders/GLTFLoader.js'),
          import('three/addons/loaders/DRACOLoader.js'),
          import('three/addons/loaders/HDRLoader.js'),
        ]);
      if (disposed) return;
      const r = (renderer = new T.WebGLRenderer({
        alpha: true,
        antialias: true,
        powerPreference: 'high-performance',
      }));
      r.setClearColor(0x000000, 0);
      r.outputColorSpace = T.SRGBColorSpace;
      r.toneMapping = T.AgXToneMapping;
      r.toneMappingExposure = light.exposure;
      r.shadowMap.enabled = true;
      r.shadowMap.type = T.PCFShadowMap;
      element.appendChild(r.domElement);
      const lost = (e: Event) => {
        e.preventDefault();
        if (!lostRef.current) return fail();
        if (disposed) return;
        ready = false;
        disposed = true;
        controller.abort();
        release();
        lostRef.current();
      };
      r.domElement.addEventListener('webglcontextlost', lost);
      cleanups.push(() =>
        r.domElement.removeEventListener('webglcontextlost', lost),
      );
      const scene = new T.Scene();
      const camera = new T.PerspectiveCamera(34, 1, 0.15, 1200);
      const aircraft = new T.Group();
      scene.add(aircraft);
      scene.add(
        new T.HemisphereLight(
          light.fill.sky,
          light.fill.deck,
          light.fill.intensity,
        ),
      );
      const sun = new T.DirectionalLight(light.key.color, light.key.intensity);
      const sunlightOffset = new T.Vector3(...light.key.from);
      sun.position.copy(sunlightOffset);
      sun.castShadow = true;
      sun.shadow.mapSize.set(2048, 2048);
      Object.assign(sun.shadow.camera, {
        left: -44,
        right: 44,
        top: 44,
        bottom: -44,
        near: 1,
        far: 200,
      });
      sun.shadow.bias = -0.00012;
      sun.shadow.normalBias = 0.04;
      scene.add(sun, sun.target);
      cleanups.push(() => sun.shadow.map?.dispose());
      const performanceControl = createFlightPerformance();
      const scrollPerformance = createScrollPerformance();
      let width = 1,
        height = 1,
        current = progress.current,
        previous = 0,
        elapsed = 0;
      let devReport = 0;
      let sweep: ReturnType<typeof createWingSweep> | undefined;
      let tailSweep: ReturnType<typeof createTailSweep> | undefined;
      let sweepSize = '';
      const resize = () => {
        if (disposed || !renderer) return;
        width = Math.max(1, element.clientWidth);
        height = Math.max(1, element.clientHeight);
        r.setPixelRatio(
          tourPixelRatio(
            width,
            height,
            devicePixelRatio,
            performanceControl.quality,
          ),
        );
        r.setSize(width, height, false);
        // The envelopes are baked from the tour, so a tuning change rebakes.
        const size = `${width}x${height}:${tuningKey()}`;
        if (size !== sweepSize) {
          sweep = createWingSweep(width, height);
          tailSweep = createTailSweep(width, height);
          sweepSize = size;
        }
        camera.aspect = width / height;
        camera.updateProjectionMatrix();
        element.dataset.pixelRatio = r.getPixelRatio().toFixed(2);
      };
      const observer = new ResizeObserver(resize);
      observer.observe(element);
      cleanups.push(() => observer.disconnect());
      resize();
      const fetchBytes = async (path: string) => {
        const response = await fetch(sceneAsset(path), {
          signal: withTimeout(controller.signal, 25000),
        });
        if (!response.ok) throw new Error('Aircraft asset unavailable');
        return response.arrayBuffer();
      };
      // HDR is optional: directional/hemisphere light remains a usable fallback,
      // so the aircraft never waits for it. Should it land after the scene is
      // ready, recompile once so the environment map is not built mid-frame.
      void fetchBytes('/scenery/daylight.hdr')
        .then((bytes) => {
          if (disposed) return;
          const data = new HDRLoader().parse(bytes);
          fillCloudDeck(data, T.DataUtils, light.mirror.tint);
          const texture = new T.DataTexture(
            data.data,
            data.width,
            data.height,
            T.RGBAFormat,
            data.type,
          );
          texture.mapping = T.EquirectangularReflectionMapping;
          // The loader returns rows top-down and asks for a flip on upload;
          // a raw DataTexture defaults to none, which put the sea overhead.
          texture.flipY = true;
          texture.needsUpdate = true;
          const pmrem = new T.PMREMGenerator(r);
          const environment = pmrem.fromEquirectangular(texture);
          scene.environment = environment.texture;
          scene.environmentIntensity = light.mirror.intensity;
          texture.dispose();
          pmrem.dispose();
          cleanups.push(() => environment.dispose());
          if (ready) r.compile(scene, camera);
        })
        .catch(() => {
          /* The aircraft also has ordinary direct and sky lighting. */
        });
      // A phone never resolves the 4096² maps, in either orientation, and
      // their GPU memory is what a phone reclaims first, so it takes the
      // 611 KB variant: the same Draco mesh under 2048² textures. A width
      // test alone sent a phone held sideways (844 × 390) the big one. The
      // wide model is 1.3 MB against 5.3 MB plain. The wasm decoder is
      // served beside the model; its workers end once parsed.
      const bytes = await fetchBytes(
        width < 800 || height < 500
          ? '/models/dreamliner-787-9-phone.glb'
          : '/models/dreamliner-787-9.glb',
      );
      if (disposed) return;
      const draco = new DRACOLoader().setDecoderPath(sceneAsset('/draco/'));
      const gltf = await new GLTFLoader()
        .setDRACOLoader(draco)
        .parseAsync(bytes, '')
        .finally(() => draco.dispose());
      // Parsing can finish after React has unmounted. Register resources before
      // testing the lifecycle so late completions are disposed as well.
      gltf.scene.traverse((node) => {
        const mesh = node as Mesh;
        if (!mesh.isMesh) return;
        geometries.add(mesh.geometry);
        for (const material of Array.isArray(mesh.material)
          ? mesh.material
          : [mesh.material]) {
          materials.add(material);
          Object.values(material).forEach((value) => {
            if (value instanceof T.Texture) textures.add(value);
          });
        }
      });
      if (disposed) {
        release();
        return;
      }
      const livery = createLiveryTexture();
      if (livery) textures.add(livery);
      const flex = { value: 0.45 };
      const heat = { value: 1 };
      const lamps = { value: light.lamps };
      let beaconLens: MeshStandardMaterial | undefined;
      // The caption's plane: the mask, where it sits in the framebuffer,
      // how far in front of the lens the text hangs, and whether it is on.
      const cutUniforms = {
        mask: { value: null as Texture | null },
        rect: { value: [0, 0, 1, 1] },
        depth: { value: 14 },
        on: { value: 0 },
      };
      let maskTexture: Texture | undefined,
        maskSize = '';
      const wingDepth = new T.MeshDepthMaterial({
        depthPacking: T.RGBADepthPacking,
      });
      addWingFlex(wingDepth, flex);
      materials.add(wingDepth);
      const fans: import('three').Group[] = [];
      gltf.scene.traverse((node) => {
        const mesh = node as Mesh;
        if (!mesh.isMesh) return;
        const original = mesh.material as import('three').MeshStandardMaterial;
        const finish = new T.MeshPhysicalMaterial();
        T.MeshStandardMaterial.prototype.copy.call(finish, original);
        finish.defines = { STANDARD: '', PHYSICAL: '' };
        const paint = ['skin', 'nacelle'].includes(original.name);
        finish.roughness = paint
          ? 0.3
          : original.name === 'glass'
            ? 0.15
            : 0.36;
        finish.metalness = paint ? 0.08 : original.name === 'glass' ? 0.4 : 0.7;
        finish.clearcoat = paint ? 0.75 : 0.15;
        finish.clearcoatRoughness = 0.18;
        finish.envMapIntensity = original.name.includes('fan') ? 1.8 : 1;
        if (finish.map)
          finish.map.anisotropy = Math.min(
            16,
            r.capabilities.getMaxAnisotropy(),
          );
        // The engines ride the flexed wing too, else the pylon would lift
        // off the nacelle at cruise flex. The fans cannot take the vertex
        // patch (their meshes turn on pivots, so an object-space lift would
        // turn with the blades); their pivots are raised in the loop instead.
        if (
          [
            'skin',
            'wing-metal',
            'chrome',
            'inlet',
            'nacelle',
            'engine-interior',
          ].includes(original.name)
        ) {
          addWingFlex(finish, flex);
          mesh.customDepthMaterial = wingDepth;
          if (livery && original.name === 'skin')
            addLivery(finish, livery, [0, 4.6, 0], lamps);
        }
        if (original.name === 'beacon') {
          finish.emissive.set(0xff1705);
          finish.emissiveIntensity = 0.3;
          beaconLens = finish;
        }
        // The flight deck's instruments, just enough to say someone is there.
        if (original.name === 'glass' && light.lamps) {
          finish.emissive.set(0xffb066);
          finish.emissiveIntensity = 0.05 * light.lamps;
        }
        if (original.name === 'engine-interior') addEngineFinish(finish, heat);
        // Every opaque surface can pass through the caption's plane; the
        // glass blends and would double its alpha.
        if (original.name !== 'glass') addDepthCut(finish, cutUniforms);
        mesh.material = finish;
        materials.add(finish);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        if (original.name.startsWith('fan-')) {
          const pivot = new T.Group();
          pivot.position.set(
            -7.5616,
            -1.12702,
            original.name === 'fan-port' ? 9.41336 : -9.41336,
          );
          // Delay reparenting until traversal completes.
          fans.push(pivot);
          pivot.userData.mesh = mesh;
        }
      });
      for (const pivot of fans) {
        const mesh = pivot.userData.mesh as Mesh;
        mesh.position.copy(pivot.position).negate();
        pivot.add(mesh);
        gltf.scene.add(pivot);
        delete pivot.userData.mesh;
      }
      // The tour opens looking up the port engine's tailpipe, and the GLB
      // has nothing there: its turbine stages were pruned with the rest of
      // the simulator-only interior. Each core nozzle gets a ring of turbine
      // blades on the fan's own shaft, dark metal with a dull ember, inside
      // the tempered-titanium nozzle that `addEngineFinish` paints, and a
      // faint warm haze at the lip that only shows from astern.
      const turbineGeometry = turbineRing(T);
      geometries.add(turbineGeometry);
      const turbineMaterial = new T.MeshStandardMaterial({
        vertexColors: true,
        color: 0x3a3532,
        metalness: 0.85,
        roughness: 0.45,
        emissive: 0xff5a10,
        emissiveIntensity: 0.3 * light.heat,
        side: T.DoubleSide,
      });
      addDepthCut(turbineMaterial, cutUniforms);
      materials.add(turbineMaterial);
      const halo = glowDisc(T);
      textures.add(halo);
      const turbines: import('three').Group[] = [];
      const glows: Sprite[] = [];
      for (const side of [1, -1]) {
        const turbine = new T.Group();
        turbine.position.set(
          TURBINE_STATION,
          ENGINE_AXIS.y,
          side * ENGINE_AXIS.z,
        );
        turbine.add(new T.Mesh(turbineGeometry, turbineMaterial));
        gltf.scene.add(turbine);
        turbines.push(turbine);
        const glowMaterial = new T.SpriteMaterial({
          map: halo,
          color: 0xff6a1c,
          transparent: true,
          opacity: 0,
          blending: T.AdditiveBlending,
          depthWrite: false,
          toneMapped: false,
        });
        materials.add(glowMaterial);
        const glow = new T.Sprite(glowMaterial);
        glow.position.set(EXHAUST_STATION, ENGINE_AXIS.y, side * ENGINE_AXIS.z);
        glow.scale.set(2.1, 2.1, 1);
        gltf.scene.add(glow);
        glows.push(glow);
      }
      const running = light.lamps ? createRunningLights(T, halo) : undefined;
      if (running) {
        running.materials.forEach((material) => materials.add(material));
        gltf.scene.add(...running.sprites);
      }
      // The wake: condensation trails aft of both engines and the vortices
      // off the wingtips, laid into the air along the track the aircraft has
      // flown, so they stay where they formed as it climbs and turns away.
      // They belong to the scene, not the aircraft; the loop roots them at
      // the airframe each frame.
      const track = createFlightTrack(tourAircraft);
      const contrails = createContrails(T);
      const vortices = createVortices(T);
      for (const part of [contrails, vortices]) {
        geometries.add(part.geometry);
        materials.add(part.material);
        part.uniforms.sun.value.copy(sunlightOffset).normalize();
        part.uniforms.lit.value.set(light.trail.lit);
        part.uniforms.shade.value.set(light.trail.shade);
        part.uniforms.haze.value.set(light.trail.haze);
        scene.add(part.mesh);
      }
      textures.add(contrails.noise);
      const nozzles = new Float32Array(6),
        tips = new Float32Array(6),
        source = new T.Vector3();
      /** Where the sources sit in the scene now, flexed wing and sway included. */
      const root = (
        sources: readonly TrackSource[],
        lift: number,
        out: Float32Array,
      ) =>
        sources.forEach(([x, y, z, perFlex], j) =>
          source
            .set(x, y + perFlex * lift, z)
            .applyMatrix4(gltf.scene.matrixWorld)
            .toArray(out, j * 3),
        );
      if (process.env.NODE_ENV !== 'production') {
        const handle = globalThis as typeof globalThis & {
          __wake?: unknown;
          __tourAircraftAt?: (progress: number) => number[];
        };
        handle.__wake = { contrails, vortices };
        // Where points spread evenly over the airframe's surface sit on
        // screen at a flight position, as x, y pairs in CSS pixels (NaN
        // behind the lens), with the lens and the aircraft where the tour
        // places them before the render loop's sways and drifts: a
        // recording paces itself by how fast the aircraft crosses the frame
        // (scripts/record-share-video.mjs). Spread by area, so the wing
        // counts for what it covers rather than for its few vertices beside
        // the engines' many; the fans and turbines are left out, since they
        // spin whether or not the aircraft moves. The points are taken, in
        // the aircraft's own frame, on first use, so only a recording pays.
        const spinning = new Set<unknown>([...fans, ...turbines]);
        const sample = () => {
          const triangles: [Mesh, number][] = [];
          const covered: number[] = [];
          let area = 0;
          const [a, b, c] = [new T.Vector3(), new T.Vector3(), new T.Vector3()];
          aircraft.updateMatrixWorld(true);
          gltf.scene.traverse((node) => {
            const mesh = node as Mesh;
            if (!mesh.isMesh || spinning.has(mesh.parent)) return;
            const position = mesh.geometry.getAttribute('position');
            const index = mesh.geometry.index;
            const corner = (k: number) => (index ? index.getX(k) : k);
            const at = (v: import('three').Vector3, k: number) =>
              v
                .fromBufferAttribute(position, corner(k))
                .applyMatrix4(mesh.matrixWorld);
            for (let k = 0; k + 2 < (index ?? position).count; k += 3) {
              at(a, k);
              area +=
                at(b, k + 1)
                  .sub(a)
                  .cross(at(c, k + 2).sub(a))
                  .length() / 2;
              triangles.push([mesh, corner(k)]);
              covered.push(area);
            }
          });
          return Array.from({ length: 1200 }, (_, n) => {
            const goal = ((n + 0.5) / 1200) * area;
            let low = 0,
              high = covered.length - 1;
            while (low < high) {
              const middle = (low + high) >> 1;
              if (covered[middle] < goal) low = middle + 1;
              else high = middle;
            }
            const [mesh, i] = triangles[low];
            return aircraft.worldToLocal(
              new T.Vector3()
                .fromBufferAttribute(mesh.geometry.getAttribute('position'), i)
                .applyMatrix4(mesh.matrixWorld),
            );
          });
        };
        let sampled: import('three').Vector3[] | undefined;
        const pose = new T.Group();
        pose.rotation.order = 'YXZ';
        const lens = new T.PerspectiveCamera(34, 1, 0.15, 1200);
        const point = new T.Vector3();
        handle.__tourAircraftAt = (progress) => {
          sampled ??= sample();
          const shot = sampleDreamlinerTour(progress, width / height);
          lens.aspect = width / height;
          lens.fov = shot.fov;
          lens.position.set(...shot.camera);
          lens.lookAt(...shot.target);
          lens.setViewOffset(
            width,
            height,
            width * shot.offsetX,
            height * shot.offsetY,
            width,
            height,
          );
          lens.updateProjectionMatrix();
          lens.updateMatrixWorld();
          pose.position.set(...shot.aircraft);
          pose.rotation.set(shot.bank, shot.heading, shot.pitch);
          pose.updateMatrixWorld();
          return sampled.flatMap((local) => {
            point.copy(local).applyMatrix4(pose.matrixWorld).project(lens);
            return Math.abs(point.z) > 1
              ? [NaN, NaN]
              : [((point.x + 1) / 2) * width, ((1 - point.y) / 2) * height];
          });
        };
        cleanups.push(() => {
          delete handle.__wake;
          delete handle.__tourAircraftAt;
        });
      }
      const toGlow = new T.Vector3();
      // Bank about the body axis after the heading, not the world's X.
      aircraft.rotation.order = 'YXZ';
      aircraft.add(gltf.scene);
      // Synchronous warm-up avoids an uncancellable driver poll after unmount.
      r.compile(scene, camera);
      if (disposed) return;
      ready = true;
      // The opening is CSS-only, so the aircraft is first drawn when the
      // visitor starts to scroll. Its 4096² maps go up beforehand, in idle
      // strips, rather than stalling that first frame for a third of a
      // second.
      const uploads = uploadAhead(T, r, textures);
      cleanups.push(uploads.cancel);
      let lastShown = false;
      let wakeFrames = 0;
      const render = (now: number) => {
        frame = 0;
        if (
          disposed ||
          !renderer ||
          !ready ||
          !visible ||
          document.hidden ||
          pausedRef.current
        )
          return;
        const dt = Math.min(0.05, previous ? (now - previous) / 1000 : 1 / 60);
        previous = now;
        const before = current;
        current = followFlightProgress(current, progress.current, dt);
        const shot = sampleDreamlinerTour(current, width / height);
        elapsed += dt;
        // A lens that is carried rather than bolted down. Four slow drifts on
        // frequencies that never line up, so the frame never quite repeats:
        // the aim wanders by an angle, which reads whether the wing is
        // overhead or the aircraft is half a mile out; the lens itself by a
        // few centimetres, which only reads while it is near; and the focal
        // length breathes a fraction of a degree. All of it is well under the
        // depth cut's own softness, so the seams through the words hold.
        const sway = (rate: number, phase: number) =>
          Math.sin(elapsed * rate + phase);
        const yaw = sway(0.53, 0) * 0.62 + sway(0.91, 2.2) * 0.28;
        const pitch = sway(0.47, 1.4) * 0.58 + sway(0.79, 4.1) * 0.24;
        camera.position.set(
          shot.camera[0] + sway(0.41, 3.3) * 0.09,
          shot.camera[1] + pitch * 0.11,
          shot.camera[2] + yaw * 0.13,
        );
        // An angle, so the wander is the same size on screen at any range.
        const reach =
          Math.hypot(
            shot.target[0] - shot.camera[0],
            shot.target[1] - shot.camera[1],
            shot.target[2] - shot.camera[2],
          ) * 0.008;
        camera.lookAt(
          shot.target[0] + yaw * reach * 0.4,
          shot.target[1] + pitch * reach,
          shot.target[2] + yaw * reach,
        );
        camera.rotateZ(sway(0.37, 5.2) * 0.0026);
        camera.fov = shot.fov * (1 + sway(0.29, 0.7) * 0.005);
        camera.setViewOffset(
          width,
          height,
          width * shot.offsetX,
          height * shot.offsetY,
          width,
          height,
        );
        camera.updateProjectionMatrix();
        aircraft.visible = shot.visible;
        aircraft.position.set(...shot.aircraft);
        aircraft.position.y += Math.sin(elapsed * 0.65) * 0.08;
        aircraft.rotation.x = shot.bank + Math.sin(elapsed * 0.4) * 0.003;
        aircraft.rotation.y = shot.heading;
        aircraft.rotation.z = shot.pitch;
        // The wing breathes slowly and, once loaded up, flutters a little.
        flex.value =
          shot.flex +
          Math.sin(elapsed * 0.8) * 0.06 +
          Math.sin(elapsed * 2.9) * 0.02 * shot.flex;
        // The low-pressure turbine drives the fan on one shaft, so they turn together.
        const spin = (elapsed * 11) % (Math.PI * 2);
        for (const fan of fans) fan.rotation.x = spin;
        for (const turbine of turbines) turbine.rotation.x = spin;
        for (const part of [...fans, ...turbines, ...glows])
          part.position.y =
            ENGINE_AXIS.y +
            wingLift(part.position.x, part.position.z, flex.value);
        heat.value =
          1.05 +
          Math.sin(elapsed * 31) * 0.07 +
          Math.sin(elapsed * 17.3) * 0.05;
        turbineMaterial.emissiveIntensity = 0.3 * heat.value * light.heat;
        if (running) {
          const away = camera.position.distanceTo(aircraft.position);
          running.update(elapsed, flex.value, away, light.lamps);
          if (beaconLens)
            beaconLens.emissiveIntensity =
              0.3 + 2.5 * running.sprites[5].material.opacity;
        }
        aircraft.updateMatrixWorld();
        root(CONTRAIL_SOURCES, flex.value, nozzles);
        root(VORTEX_SOURCES, flex.value, tips);
        contrails.update(track, current, nozzles, flex.value, elapsed);
        vortices.update(
          track,
          current,
          tips,
          flex.value,
          elapsed,
          r.domElement.height,
        );
        contrails.mesh.visible = vortices.mesh.visible = shot.visible;
        for (const glow of glows) {
          // The haze is only convincing looking up the tailpipe: fade it by
          // how far the lens sits off the exhaust axis (+X is astern).
          glow.getWorldPosition(toGlow).sub(camera.position);
          const astern = -toGlow.x / (toGlow.length() || 1);
          (glow.material as SpriteMaterial).opacity =
            Math.max(0, Math.min(1, (astern - 0.55) / 0.3)) *
            0.1 *
            heat.value *
            light.heat;
        }
        sun.target.position.copy(aircraft.position);
        sun.position.copy(aircraft.position).add(sunlightOffset);
        const shown = shot.visible;
        if (sweep && tailSweep)
          presentation.current?.(
            current,
            sweep(current),
            width,
            height,
            tailSweep(current),
          );
        // The caption's mask follows its layout; the aircraft's shader hides
        // its far side behind the letters while the text is attached.
        const ratio = r.getPixelRatio();
        const box =
          shown && cut?.current
            ? cut.current.refresh(width, height, ratio)
            : null;
        if (box && cut?.current?.canvas) {
          const source = cut.current.canvas;
          // Each chapter's caption is its own size, and the mask canvas is
          // resized with it. A texture cannot be re-uploaded into storage
          // allocated for the old size, so it is replaced when that changes.
          if (maskSize !== `${source.width}x${source.height}`) {
            maskTexture?.dispose();
            if (maskTexture) textures.delete(maskTexture);
            const texture = new T.CanvasTexture(source);
            texture.minFilter = texture.magFilter = T.LinearFilter;
            texture.generateMipmaps = false;
            textures.add(texture);
            maskTexture = texture;
            maskSize = `${source.width}x${source.height}`;
            cutUniforms.mask.value = texture;
          } else if (box.redrawn && maskTexture) maskTexture.needsUpdate = true;
          // The drawing buffer rounds its size down at fractional ratios;
          // use its actual height for the mask's top-to-bottom conversion.
          cutUniforms.rect.value = [
            box.left * ratio,
            r.domElement.height - (box.top + box.height) * ratio,
            box.width * ratio,
            box.height * ratio,
          ];
          cutUniforms.depth.value = shot.cutDepth;
          cutUniforms.on.value = 1;
        } else cutUniforms.on.value = 0;
        // The opening remains CSS-only; clear once when scrolling back to it.
        if (shown && uploads.pending) uploads.finish();
        if (shown || lastShown) r.render(scene, camera);
        lastShown = shown;
        if (shown) {
          const sample = performanceControl.sample(now);
          if (sample?.changed) {
            // Shadows go with the light, not the renderer's switch: turning
            // that off after the materials have compiled leaves every one of
            // them reading the last shadow map through a frozen light matrix.
            // The light's flag changes the lights hash, so they recompile
            // once without the lookups, and the map is freed until it returns.
            const shadows = sample.quality > 0;
            if (sun.castShadow !== shadows) {
              sun.castShadow = shadows;
              if (!shadows) {
                sun.shadow.map?.dispose();
                sun.shadow.map = null;
              }
            }
            resize();
          }
          if (sample) {
            recordFlightMetric('scene_fps', sample.fps);
            if (process.env.NODE_ENV !== 'production') {
              element.dataset.fps = sample.fps.toFixed(1);
              element.dataset.frameP95 = sample.p95.toFixed(1);
            }
          }
          const scrolling = scrollPerformance.sample(
            now,
            current,
            Math.abs(current - before) > 0.000015,
          );
          if (scrolling) {
            recordFlightMetric('scene_scroll_fps', scrolling.fps);
            recordFlightMetric('scene_scroll_p95_ms', scrolling.p95);
            recordFlightMetric('scene_scroll_jank_pct', scrolling.jank);
          }
        } else {
          performanceControl.reset();
          scrollPerformance.reset();
        }
        if (process.env.NODE_ENV !== 'production' && now - devReport > 400) {
          element.dataset.tourProgress = current.toFixed(4);
          element.dataset.triangles = String(r.info.render.triangles);
          element.dataset.drawCalls = String(r.info.render.calls);
          element.dataset.aircraftVisible = String(shown);
          element.dataset.quality = String(performanceControl.quality);
          element.dataset.cut = box
            ? `${box.left},${box.top},${box.width},${box.height}`
            : '';
          devReport = now;
        }
        // No RAF while the opening is settled or the scene is off screen.
        wakeFrames = Math.max(0, wakeFrames - 1);
        if (
          shown ||
          wakeFrames > 0 ||
          Math.abs(current - progress.current) > 0.00001
        )
          frame = requestAnimationFrame(render);
      };
      const wake = () => {
        if (!visible || document.hidden || pausedRef.current) {
          cancelAnimationFrame(frame);
          frame = 0;
          previous = 0;
          performanceControl.reset();
          scrollPerformance.reset();
          return;
        }
        // Allow the parent’s scroll RAF to update the progress ref first.
        wakeFrames = 2;
        if (!frame) frame = requestAnimationFrame(render);
      };
      wakeRef.current = wake;
      cleanups.push(() => {
        wakeRef.current = undefined;
      });
      const visibility = new IntersectionObserver(([entry]) => {
        visible = entry.isIntersecting;
        wake();
      });
      visibility.observe(element);
      addEventListener('scroll', wake, { passive: true });
      addEventListener('resize', wake);
      document.addEventListener('visibilitychange', wake);
      cleanups.push(() => {
        visibility.disconnect();
        removeEventListener('scroll', wake);
        removeEventListener('resize', wake);
        document.removeEventListener('visibilitychange', wake);
      });
      r.domElement.classList.add('is-ready');
      status.current('ready');
      wake();
    };
    void start().catch(fail);
    return () => {
      disposed = true;
      controller.abort();
      release();
    };
  }, [progress, reducedMotion, cut, hour]);
  return (
    <div
      className="bay-canvas dreamliner-canvas"
      ref={host}
      aria-hidden="true"
    />
  );
}
