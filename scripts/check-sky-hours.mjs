// The opening follows San Francisco's sky: which hour it is, that each hour
// has its pictures, and that the aircraft is lit to match.
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { transpileModule, ModuleKind } from 'typescript';
const read = (path) => fs.readFile(new URL(path, import.meta.url), 'utf8');
const uri = (text) =>
  `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`;
const load = async (path, replacements = {}) => {
  let code = transpileModule(await read(path), {
    compilerOptions: { module: ModuleKind.ESNext },
  }).outputText;
  for (const [from, to] of Object.entries(replacements))
    code = code.replaceAll(`from '${from}'`, `from '${to}'`);
  return uri(code);
};
const { skyHour, skyPhoto, cloudSprite, SKY_COLORS, SKY_SCRIPT } = await import(
  await load('../lib/sky-hour.ts', {
    './sun-position.js': import.meta.resolve('../lib/sun-position.js'),
  })
);

// Published San Francisco times: on 11 October 2026 the sun sets at 6:38 pm
// and rises at 7:15 am; on 21 December it sets at 4:54 pm.
for (const [time, hour] of [
  ['2026-10-11T13:00:00-07:00', 'day'],
  ['2026-10-11T18:00:00-07:00', 'day'],
  ['2026-10-11T18:38:00-07:00', 'dusk'],
  ['2026-10-11T19:30:00-07:00', 'night'],
  ['2026-10-12T00:30:00-07:00', 'night'],
  ['2026-10-12T07:15:00-07:00', 'dusk'],
  ['2026-10-12T08:30:00-07:00', 'day'],
  ['2026-12-21T16:54:00-08:00', 'dusk'],
  ['2026-12-21T18:00:00-08:00', 'night'],
  ['2026-06-21T20:00:00-07:00', 'day'],
])
  assert.equal(skyHour(new Date(time)), hour, `${time} is ${hour}`);
// Every day of a year has each hour, in order, and a dusk that lasts.
for (let day = 0; day < 365; day++) {
  const noon = Date.UTC(2026, 0, 1, 20) + day * 86400000;
  const seen = [];
  let dusk = 0;
  for (let minute = 0; minute < 720; minute += 2) {
    const hour = skyHour(noon + minute * 60000);
    if (hour === 'dusk') dusk += 2;
    if (seen.at(-1) !== hour) seen.push(hour);
  }
  assert.deepEqual(seen, ['day', 'dusk', 'night'], `day ${day}`);
  assert.ok(dusk >= 40 && dusk <= 64, `dusk lasts ${dusk} min on day ${day}`);
}

// ?sky= holds an hour, and nothing else gets onto the page through it.
for (const [search, expected] of [
  ['?sky=night', 'night'],
  ['?project=downshift&sky=dusk', 'dusk'],
  ['', 'day'],
  ['?sky=midnight', 'day'],
  ['?sky=night%22%3E', 'day'],
]) {
  const document = { documentElement: { dataset: { hour: 'day' } } };
  vm.runInNewContext(SKY_SCRIPT, {
    location: { search },
    document,
    URLSearchParams,
  });
  assert.equal(document.documentElement.dataset.hour, expected, search);
}

// The server decides the hour, for the page and for what it preloads.
const [layout, worker, css, journey] = await Promise.all(
  [
    '../app/layout.tsx',
    '../worker.ts',
    '../app/sky-hours.css',
    '../app/bay-departure.css',
  ].map(read),
);
assert.match(layout, /const hour = skyHour\(\);/);
assert.match(layout, /data-hour=\{hour\}/);
assert.match(layout, /themeColor: SKY_COLORS\[skyHour\(\)\]/);
assert.match(
  layout,
  /\[skyPhoto\(hour\), cloudSprite\(hour\)\]\.map[^]*?rel="preload"[^]*?type="image\/avif"/,
  'The page preloads the sky for its hour, as AVIF with its type',
);
// Cloudflare replays the Link header to the next visitor, whatever the hour.
assert.match(worker, /hintsForAnyHour\(sent\.headers\.get\('link'\) \?\? ''\)/);
{
  const { hintsForAnyHour } = await import(await load('../lib/early-hints.ts'));
  const font =
    '</fonts/a.woff2>; rel=preload; as="font"; crossorigin="anonymous"; type="font/woff2"';
  const style = '</_next/static/css/a.css>; rel=preload; as="style"';
  const sky =
    '</images/cruise-sky.avif>; rel=preload; as="image"; type="image/avif"; fetchpriority="high"';
  const bare = '</images/cloud-sprite.avif>; rel=preload; as=image';
  assert.equal(
    hintsForAnyHour([font, sky, style, bare].join(', ')),
    `${font}, ${style}`,
  );
  assert.equal(hintsForAnyHour(sky), '');
  assert.equal(hintsForAnyHour(''), '');
}
const size = async (file) =>
  (await fs.stat(new URL(`../public${file}`, import.meta.url))).size;
for (const hour of ['day', 'dusk', 'night']) {
  assert.match(SKY_COLORS[hour], /^#[0-9a-f]{6}$/);
  const sheet = hour === 'day' ? journey : css;
  for (const file of [skyPhoto(hour), cloudSprite(hour)]) {
    assert.ok(sheet.includes(`url('${file}') type('image/avif')`), file);
    assert.ok((await size(file)) < 70_000, `${file} stays under 70 KB`);
  }
}
const suffix = '-(?:dusk|night)';
const named = [
  ...css.matchAll(
    new RegExp(`/images/([a-z-]+${suffix})\\.(avif|jpg|png)`, 'g'),
  ),
];
const files = new Set(named.map(([, name, kind]) => `${name}.${kind}`));
assert.equal(files.size, 16, 'four pictures, two hours, two formats');
for (const file of files) await size(`/images/${file}`);

// By day the tour is lit exactly as it always was, with no lamps on.
const { TOUR_LIGHT } = await import(await load('../lib/tour-light.ts'));
assert.deepEqual(TOUR_LIGHT.day, {
  exposure: 1.1,
  fill: { sky: 0xcbe8ff, deck: 0x7c8f9c, intensity: 1.15 },
  key: { color: 0xfff4dc, intensity: 3.5, from: [-45, 75, 50] },
  mirror: { intensity: 1.25 },
  trail: { lit: '#ffffff', shade: '#c3cfdb', haze: '#cddcea' },
  lamps: 0,
  heat: 1,
});
const engine = await load('../lib/dreamliner-engine.ts');
const { LAMPS } = await import(
  await load('../lib/running-lights.ts', { './dreamliner-engine': engine })
);
const [port, starboard] = LAMPS;
assert.ok(port.at[2] > 0 && port.color === 0xff2412, 'red to port, +Z');
assert.ok(
  starboard.at[2] < 0 && starboard.color === 0x1cff74,
  'green opposite',
);
// The lamps sit on the aircraft: the beacons on the model's own two lenses,
// the rest at the ends of its wings and tail.
const glb = await fs.readFile(
  new URL('../public/models/dreamliner-787-9.glb', import.meta.url),
);
const gltf = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
const bounds = (name) => {
  const [part] = gltf.meshes.find((m) => m.name === name).primitives;
  return gltf.accessors[part.attributes.POSITION];
};
const near = (a, b) => Math.abs(a - b) < 0.25;
const [lens, skin, chrome] = ['beacon', 'skin', 'chrome'].map(bounds);
const beacons = LAMPS.slice(5).map(({ at }) => at);
assert.ok(near(beacons[0][0], lens.min[0]) && near(beacons[0][1], lens.max[1]));
assert.ok(near(beacons[1][0], lens.max[0]) && near(beacons[1][1], lens.min[1]));
assert.ok(
  near(LAMPS[2].at[2], skin.max[2]) && near(LAMPS[3].at[2], skin.min[2]),
);
assert.ok(
  near(LAMPS[4].at[0], chrome.max[0]),
  'the tail strobe is on the cone',
);
// Taken together, the lamps never flash more than three times in any second
// (WCAG 2.3.1).
const starts = [];
for (let frame = 1; frame < 60 * 20; frame++) {
  const rises = LAMPS.map(({ glow }) => {
    const [before, now] = [glow((frame - 1) / 60), glow(frame / 60)];
    assert.ok(now >= 0 && now <= 1);
    return now - before;
  });
  if (Math.max(...rises) > 0.1) starts.push(frame / 60);
}
assert.ok(starts.length > 20, 'the strobes and beacons do flash');
for (const start of starts)
  assert.ok(starts.filter((t) => t >= start && t < start + 1).length <= 3);
console.log(
  'Passed: the sky follows San Francisco through a year, the server marks and preloads the right one, each hour has its pictures, daylight is unchanged, and the lamps sit on the aircraft and flash no more than three times a second.',
);
