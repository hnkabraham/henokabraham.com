// Exercise the real React effect with a fake WebGL boundary. In particular,
// a model parser or HDR request can complete after the user leaves the scene.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { transpileModule, ModuleKind, JsxEmit } from 'typescript';
import * as THREE from 'three';
const uri = (s) =>
  `data:text/javascript;base64,${Buffer.from(s).toString('base64')}`;
const source = await fs.readFile(
  new URL('../app/dreamliner-scene.tsx', import.meta.url),
  'utf8',
);
const js = transpileModule(source, {
  compilerOptions: { module: ModuleKind.ESNext, jsx: JsxEmit.ReactJSX },
}).outputText;
const pure = async (p, replacements = {}) => {
  let js = transpileModule(
    await fs.readFile(new URL(p, import.meta.url), 'utf8'),
    { compilerOptions: { module: ModuleKind.ESNext } },
  ).outputText;
  for (const [name, value] of Object.entries(replacements))
    js = js.replaceAll(`from '${name}'`, `from '${value}'`);
  return uri(js);
};
const engine = await pure('../lib/dreamliner-engine.ts');
const track = await pure('../lib/dreamliner-track.ts');
const refs = [];
const hooks = {
  useRef: (initial) => {
    const r = {
      current: initial === null ? globalThis.tourHarness.host : initial,
    };
    refs.push(r);
    return r;
  },
  useEffect: (effect) => globalThis.tourHarness.effects.push(effect),
};
const mock = uri(
  'export const useRef=(v)=>globalThis.tourHooks.useRef(v);export const useEffect=(f)=>globalThis.tourHooks.useEffect(f);',
);
const imports = {
  react: mock,
  'react/jsx-runtime': uri('export const jsx=()=>null;'),
  three: uri(
    `const t=globalThis.tourHarness.three;${Object.keys(THREE)
      .map((k) => `export const ${k}=t.${k};`)
      .join('')}`,
  ),
  // The scene imports its subset of three through lib/dreamliner-three.
  '@/lib/dreamliner-three': uri(
    `const t=globalThis.tourHarness.three;${Object.keys(THREE)
      .map((k) => `export const ${k}=t.${k};`)
      .join('')}`,
  ),
  'three/addons/loaders/GLTFLoader.js': uri(
    'export class GLTFLoader { setDRACOLoader(){return this;} parseAsync(){return globalThis.tourHarness.parse.promise;} }',
  ),
  'three/addons/loaders/DRACOLoader.js': uri(
    'export class DRACOLoader { setDecoderPath(){return this;} dispose(){globalThis.tourHarness.decoderDisposals=(globalThis.tourHarness.decoderDisposals||0)+1;} }',
  ),
  'three/addons/loaders/HDRLoader.js': uri(
    'export class HDRLoader { parse(){return {data:new Uint16Array(4),width:1,height:1,type:1016};} }',
  ),
  '@/lib/scene-assets': uri('export const sceneAsset=p=>p;'),
  '@/lib/abort': await pure('../lib/abort.ts'),
  '@/lib/dreamliner-tour': await pure('../lib/dreamliner-tour.ts'),
  '@/lib/dreamliner-engine': engine,
  '@/lib/dreamliner-track': track,
  '@/lib/dreamliner-contrails': await pure('../lib/dreamliner-contrails.ts', {
    './dreamliner-engine': engine,
    './dreamliner-track': track,
  }),
  '@/lib/dreamliner-vortices': await pure('../lib/dreamliner-vortices.ts', {
    './dreamliner-engine': engine,
    './dreamliner-track': track,
  }),
  '@/lib/dreamliner-cut': await pure('../lib/dreamliner-cut.ts', {
    './dreamliner-engine': engine,
  }),
  '@/lib/bay-performance': await pure('../lib/bay-performance.ts'),
  '@/lib/airframe-flex': uri(
    'export const addWingFlex=()=>{};export const addEngineFinish=()=>{};export const addDepthCut=()=>{};',
  ),
  '@/lib/bay-livery': uri(
    'export const addLivery=()=>{};export const createLiveryTexture=()=>null;',
  ),
  '@/lib/flight-metrics': uri('export const recordFlightMetric=()=>{};'),
  '@/lib/upload-ahead': await pure('../lib/upload-ahead.ts'),
  '@/lib/airframe-unfold': await pure('../lib/airframe-unfold.ts'),
  '@/lib/cloud-deck': await pure('../lib/cloud-deck.ts'),
  '@/lib/tour-light': await pure('../lib/tour-light.ts'),
  '@/lib/running-lights': await pure('../lib/running-lights.ts', {
    './dreamliner-engine': engine,
  }),
};
imports['@/lib/wing-sweep'] = await pure('../lib/wing-sweep.ts', {
  three: import.meta.resolve('three'),
  './dreamliner-cut': imports['@/lib/dreamliner-cut'],
  './dreamliner-tour': imports['@/lib/dreamliner-tour'],
});
let code = js;
for (const [key, value] of Object.entries(imports))
  code = code
    .replaceAll(`'${key}'`, `'${value}'`)
    .replaceAll(`"${key}"`, `"${value}"`);
globalThis.tourHooks = hooks;
const deferred = () => {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
};
const flush = async () => {
  for (let i = 0; i < 12; i++) await new Promise(setImmediate);
};
const saved = new Map();
function install(k, v) {
  if (!saved.has(k)) saved.set(k, globalThis[k]);
  globalThis[k] = v;
}
const frames = new Map();
let frameID = 0;
install('devicePixelRatio', 2);
install('requestAnimationFrame', (fn) => {
  frames.set(++frameID, fn);
  return frameID;
});
install('cancelAnimationFrame', (id) => frames.delete(id));
const windowEvents = new EventTarget();
const documentEvents = new EventTarget();
install('addEventListener', windowEvents.addEventListener.bind(windowEvents));
install(
  'removeEventListener',
  windowEvents.removeEventListener.bind(windowEvents),
);
install('document', {
  hidden: false,
  createElement: () => ({ getContext: () => null }),
  addEventListener: documentEvents.addEventListener.bind(documentEvents),
  removeEventListener: documentEvents.removeEventListener.bind(documentEvents),
});
install(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  },
);
install(
  'IntersectionObserver',
  class {
    observe() {}
    disconnect() {}
  },
);
let constructed = 0,
  draws = 0,
  released = 0;
// A real event target, so a lost context can be dispatched at the canvas.
const canvas = Object.assign(new EventTarget(), {
  remove() {},
  classList: { add() {} },
});
class Renderer {
  constructor() {
    constructed++;
    this.domElement = canvas;
    this.shadowMap = {};
    this.capabilities = { getMaxAnisotropy: () => 8 };
    this.info = { render: { triangles: 0, calls: 0 } };
  }
  setClearColor() {}
  setPixelRatio(r) {
    this.ratio = r;
  }
  getPixelRatio() {
    return this.ratio;
  }
  setSize() {}
  compile() {}
  render() {
    draws++;
  }
  dispose() {
    released++;
  }
}
class PMREM {
  fromEquirectangular() {
    return { texture: new THREE.Texture(), dispose() {} };
  }
  dispose() {}
}
const makeHarness = () => ({
  host: { dataset: {}, clientWidth: 390, clientHeight: 844, appendChild() {} },
  effects: [],
  parse: deferred(),
  modelFetch: deferred(),
  hdrFetch: deferred(),
  three: { ...THREE, WebGLRenderer: Renderer, PMREMGenerator: PMREM },
});
const tick = (now) => {
  const work = [...frames.values()];
  frames.clear();
  work.forEach((f) => f(now));
};
try {
  const { default: Scene } = await import(uri(code));
  for (const mode of ['reduced', 'unmount-fetch', 'unmount-parse', 'active']) {
    constructed = draws = released = 0;
    frames.clear();
    refs.length = 0;
    const h = (globalThis.tourHarness = makeHarness());
    install('fetch', (path) =>
      path.includes('.hdr') ? h.hdrFetch.promise : h.modelFetch.promise,
    );
    const statuses = [];
    const progress = { current: 0 };
    Scene({
      progress,
      reducedMotion: mode === 'reduced',
      onStatus: (s) => statuses.push(s),
    });
    const disposers = h.effects.map((f) => f()).filter(Boolean);
    const unmount = () => disposers.forEach((f) => f());
    await flush();
    if (mode === 'reduced') {
      assert.equal(constructed, 0);
      assert.deepEqual(statuses, ['ready']);
      continue;
    }
    assert.equal(constructed, 1);
    if (mode === 'unmount-fetch') unmount();
    h.modelFetch.resolve({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    await flush();
    if (mode === 'unmount-parse') unmount();
    const geometry = new THREE.BoxGeometry();
    const material = new THREE.MeshStandardMaterial();
    let freedGeometry = 0,
      freedMaterial = 0;
    geometry.addEventListener('dispose', () => freedGeometry++);
    material.addEventListener('dispose', () => freedMaterial++);
    const model = new THREE.Group();
    model.add(new THREE.Mesh(geometry, material));
    h.parse.resolve({ scene: model });
    h.hdrFetch.resolve({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    await flush();
    if (mode === 'unmount-fetch') {
      assert.equal(released, 1);
      assert.deepEqual(statuses, ['loading']);
      continue;
    }
    if (mode === 'unmount-parse') {
      assert.equal(freedGeometry, 1);
      assert.equal(freedMaterial, 1);
      assert.equal(released, 1);
      assert.deepEqual(statuses, ['loading']);
      continue;
    }
    assert.deepEqual(statuses, ['loading', 'ready']);
    tick(100);
    tick(116);
    assert.equal(draws, 0, 'Settled opening does not render the aircraft');
    assert.equal(frames.size, 0, 'Settled opening does not spin a RAF loop');
    // Reproduce the ordering where the renderer's RAF precedes the parent’s
    // progress update. One extra frame must pick up that very first scroll.
    windowEvents.dispatchEvent(new Event('scroll'));
    tick(200);
    progress.current = 0.12;
    tick(216);
    assert.ok(
      frames.size > 0,
      'The progress ref is picked up on the next frame',
    );
    tick(232);
    tick(248);
    assert.ok(draws > 0, 'The first scroll wakes a settled opening');
    // The modal changes the pause ref and wakes the existing renderer, without
    // tearing down or downloading the model again.
    const paused = refs[3],
      wake = refs[4];
    paused.current = true;
    wake.current();
    assert.equal(frames.size, 0, 'A project briefing pauses scheduled draws');
    const beforePause = draws;
    tick(264);
    assert.equal(draws, beforePause);
    paused.current = false;
    wake.current();
    tick(280);
    assert.ok(
      draws > beforePause,
      'Closing a project briefing resumes the same scene',
    );
    assert.equal(constructed, 1, 'A project briefing does not recreate WebGL');
    document.hidden = true;
    documentEvents.dispatchEvent(new Event('visibilitychange'));
    assert.equal(frames.size, 0, 'Hidden documents stop all scheduled draws');
    document.hidden = false;
    unmount();
    assert.equal(freedGeometry, 1);
    assert.equal(freedMaterial, 1);
    assert.equal(released, 1);
    assert.equal(frames.size, 0);
  }
  // A lost context is the browser reclaiming the GPU, not a failed asset:
  // with a parent to remount it, the scene frees itself and reports the
  // loss, never 'unavailable' (which would collapse the tour). Without one,
  // a loss is still the static-sky failure it always was.
  for (const remountable of [true, false]) {
    constructed = draws = released = 0;
    frames.clear();
    refs.length = 0;
    const h = (globalThis.tourHarness = makeHarness());
    install('fetch', (path) =>
      path.includes('.hdr') ? h.hdrFetch.promise : h.modelFetch.promise,
    );
    const statuses = [];
    let losses = 0;
    Scene({
      progress: { current: 0.4 },
      reducedMotion: false,
      // By night the aircraft's own lamps are built, and freed, as well.
      hour: 'night',
      onStatus: (s) => statuses.push(s),
      ...(remountable ? { onLost: () => losses++ } : {}),
    });
    const disposers = h.effects.map((f) => f()).filter(Boolean);
    await flush();
    h.modelFetch.resolve({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    await flush();
    h.parse.resolve({ scene: new THREE.Group() });
    h.hdrFetch.resolve({
      ok: true,
      arrayBuffer: async () => new ArrayBuffer(0),
    });
    await flush();
    assert.deepEqual(statuses, ['loading', 'ready']);
    const loss = new Event('webglcontextlost', { cancelable: true });
    canvas.dispatchEvent(loss);
    assert.ok(loss.defaultPrevented, 'A lost context asks to be restored');
    assert.equal(released, 1, 'A lost context frees the scene at once');
    assert.equal(frames.size, 0, 'A lost context stops scheduled draws');
    if (remountable) {
      assert.equal(losses, 1, 'The parent hears about the loss once');
      assert.deepEqual(
        statuses,
        ['loading', 'ready'],
        'A remountable loss never reports the scene unavailable',
      );
    } else assert.deepEqual(statuses, ['loading', 'ready', 'unavailable']);
    disposers.forEach((f) => f());
    assert.equal(released, 1, 'Unmounting after a loss frees nothing twice');
  }
  // Safari before 17.4 has no AbortSignal.any; the scenes' requests must
  // still combine their cancellation and timeout there, not throw.
  const { withTimeout } = await import(imports['@/lib/abort']);
  const native = Object.getOwnPropertyDescriptor(AbortSignal, 'any');
  try {
    for (const any of [native.value, undefined]) {
      Object.defineProperty(AbortSignal, 'any', { ...native, value: any });
      const owner = new AbortController();
      const signal = withTimeout(owner.signal, 60000);
      assert.equal(signal.aborted, false);
      owner.abort();
      assert.equal(signal.aborted, true, 'Cancelling aborts the request');
      const quick = withTimeout(new AbortController().signal, 5);
      await new Promise((resolve) => setTimeout(resolve, 40));
      assert.equal(quick.aborted, true, 'The timeout aborts the request');
      assert.equal(quick.reason?.name, 'TimeoutError');
    }
  } finally {
    Object.defineProperty(AbortSignal, 'any', native);
  }
  console.log(
    'Passed: reduced motion skips WebGL; unmount during fetch and parsing; late HDR completion; opening has no draws or idle RAF; first-scroll wake ordering; project modal pause/resume; hidden-document suspension; resources disposed once; a lost context frees the scene and hands the remount to its parent without collapsing the tour; requests cancel and time out without AbortSignal.any.',
  );
} finally {
  for (const [k, v] of saved) globalThis[k] = v;
  delete globalThis.tourHarness;
  delete globalThis.tourHooks;
}
