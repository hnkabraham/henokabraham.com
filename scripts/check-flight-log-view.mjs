import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { transpileModule, ModuleKind, JsxEmit, ScriptTarget } from 'typescript';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
const uri = (text) =>
  `data:text/javascript;base64,${Buffer.from(text).toString('base64')}`;
const compile = async (path) =>
  transpileModule(await readFile(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: {
      module: ModuleKind.ESNext,
      target: ScriptTarget.ES2022,
      jsx: JsxEmit.ReactJSX,
    },
  }).outputText;
const atlas = uri(await compile('../app/flight-atlas.ts'));
const geometry = uri(await compile('../lib/personal-flight-log.ts'));
const helpers = uri(await compile('../lib/flight-atlas.ts'));
const replaySource = uri(await compile('../lib/flight-replay.ts'));
const { flightAtlas } = await import(atlas);
const { countryFlag } = await import(helpers);
const { personalFlights } = await import(
  uri(await compile('./data/personal-flights.ts'))
);
const { flightLogStats } = await import(geometry);
for (const [year, period] of Object.entries(flightAtlas.periods)) {
  const flights = personalFlights.filter(
    (f) => year === 'all' || f.date.startsWith(year),
  );
  assert.deepEqual(
    period.stats,
    flightLogStats(flights),
    `${year} retains its exact aggregate totals`,
  );
  assert.deepEqual(
    new Set(period.airportCodes),
    new Set(flights.flatMap((f) => [f.from.code, f.to.code])),
  );
  assert.deepEqual(
    new Set(period.routes.map((route) => route.join(':'))),
    new Set(flights.map((f) => `${f.from.code}:${f.to.code}`)),
  );
  const carrierCounts = new Map();
  for (const flight of flights) {
    const code = flight.flightNumber.slice(0, 2);
    carrierCounts.set(code, (carrierCounts.get(code) || 0) + 1);
  }
  assert.deepEqual(
    new Map(period.airlines.map((item) => [item.code, item.flights])),
    carrierCounts,
  );
  assert.equal(
    period.airlines.reduce((total, item) => total + item.flights, 0),
    period.stats.flights,
  );
  assert.ok(
    period.airlines.every(
      (item, i) => i === 0 || item.flights <= period.airlines[i - 1].flights,
    ),
  );
  assert.deepEqual(Object.keys(period).sort(), [
    'airlines',
    'airportCodes',
    'countryCodes',
    'routes',
    'stats',
  ]);
}
assert.deepEqual(
  flightAtlas.periods.all.countryCodes,
  [
    'US',
    'CA',
    'GB',
    'IE',
    'MX',
    'CO',
    'DK',
    'NL',
    'AR',
    'JP',
    'CH',
    'PF',
    'KR',
  ],
  'Flags follow first visits, independently verified against chronological CSV rows',
);
// The replay adds the years up. Checked against the records themselves: at
// each step, exactly what had been flown by the end of that year.
const { flightReplay } = await import(replaySource);
const replay = flightReplay(flightAtlas);
assert.deepEqual(replay.years, flightAtlas.years.toSorted());
replay.years.forEach((year, step) => {
  const flown = personalFlights.filter((f) => f.date.slice(0, 4) <= year);
  const reached = (seen) =>
    new Set([...seen].filter(([, first]) => first <= step).map(([key]) => key));
  assert.deepEqual(
    reached(replay.first.route),
    new Set(flown.map((f) => `${f.from.code}:${f.to.code}`)),
    `Replay routes by ${year}`,
  );
  assert.deepEqual(
    reached(replay.first.airport),
    new Set(flown.flatMap((f) => [f.from.code, f.to.code])),
  );
  assert.deepEqual(
    reached(replay.first.country),
    new Set(flown.flatMap((f) => [f.from.country, f.to.country])),
  );
  assert.deepEqual(
    reached(replay.first.airline),
    new Set(flown.map((f) => f.flightNumber.slice(0, 2))),
  );
  const { miles, ...counts } = flightLogStats(flown);
  const { miles: shown, ...totals } = replay.totals[step];
  assert.deepEqual(totals, counts, `Replay totals by ${year}`);
  assert.ok(Math.abs(shown - miles) <= replay.years.length, 'rounded miles');
});
assert.deepEqual(replay.totals.at(-1), flightAtlas.periods.all.stats);
const serialized = JSON.stringify(flightAtlas);
assert.ok(
  !/flightNumber|aircraft|scheduledTo|flight-|\d{4}-\d{2}-\d{2}/.test(
    serialized,
  ),
  'Published data has no exact flights',
);
const imports = {
  react: import.meta.resolve('react'),
  'react/jsx-runtime': import.meta.resolve('react/jsx-runtime'),
  'lucide-react': import.meta.resolve('lucide-react'),
  './flight-atlas': atlas,
  '@/lib/personal-flight-log': geometry,
  '@/lib/flight-atlas': helpers,
  '@/lib/flight-replay': replaySource,
};
let code = await compile('../app/aviation-logbook.tsx');
for (const [from, to] of Object.entries(imports))
  code = code
    .replaceAll(`from '${from}'`, `from '${to}'`)
    .replaceAll(`from "${from}"`, `from "${to}"`);
const { default: View } = await import(uri(code));
const html = renderToStaticMarkup(createElement(View, { mapFlags: true }));
// As served, the map holds back its flags: an SVG can't load them lazily.
assert.ok(
  !/<image[^>]*href=/.test(renderToStaticMarkup(createElement(View))),
  "the map's flags wait until it is near",
);
const count = (pattern) => (html.match(pattern) ?? []).length;
assert.equal(count(/<option /g), flightAtlas.years.length + 1);
// A return to the departure airport is a flight with no arc to draw.
assert.equal(
  count(/class="logbook-route"/g),
  flightAtlas.periods.all.routes.filter(([from, to]) => from !== to).length,
);
assert.ok(
  flightAtlas.periods.all.routes.some(([from, to]) => from === to),
  'The self-route case is exercised by the data',
);
assert.equal(
  count(/class="logbook-country"/g),
  flightAtlas.periods.all.stats.countries,
);
assert.equal(count(/class="logbook-airline"/g), 14);
assert.equal(flightAtlas.periods.all.airlines[0].code, 'UA');
assert.equal(flightAtlas.periods.all.airlines[0].flights, 225);
for (const { code } of flightAtlas.periods.all.airlines) {
  const brand = flightAtlas.airlines[code];
  assert.ok(html.includes(`src="${brand.logo}"`));
  const asset = await readFile(
    new URL('../public' + brand.logo, import.meta.url),
  );
  assert.ok(asset.length > 100);
  assert.ok(
    brand.logo.endsWith('.svg')
      ? asset.toString().includes('<svg')
      : asset
          .subarray(0, 8)
          .equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
  );
}
const international = Object.values(flightAtlas.airports).filter(
  (a) => a.country !== 'US',
);
assert.equal(count(/class="logbook-destination"/g), international.length);
for (const airport of international) {
  assert.ok(html.includes(`href="${countryFlag(airport.country)}"`));
  assert.ok(html.includes(`>${airport.code}</text>`));
}
assert.ok(
  !/logbook-flight-list|logbook-pass-route|logbook-pagination|<time |Flight history pages|NaN|Infinity/.test(
    html,
  ),
);
for (const flight of personalFlights)
  assert.ok(!html.includes(flight.id) && !html.includes(flight.date));
for (const country of new Set(
  Object.values(flightAtlas.airports).map((a) => a.country),
)) {
  const file = await readFile(
    new URL(`../public${countryFlag(country)}`, import.meta.url),
  );
  if (countryFlag(country).endsWith('.webp')) {
    assert.equal(file.toString('latin1', 8, 12), 'WEBP');
    continue;
  }
  const svg = file.toString();
  assert.ok(svg.includes('<svg'));
  assert.ok(!/<script|<foreignObject|onload=/.test(svg));
}
// The component emits international callouts with leader lines. Catch collisions
// in the densest all-time view without a browser or screenshot dependency.
const positions = [
  ...html.matchAll(
    /class="logbook-destination"><title>.*?<\/title><path[^>]*><\/path><g transform="translate\(([^,]+),([^)]+)\)"/g,
  ),
].map((m) => [+m[1], +m[2]]);
assert.equal(positions.length, international.length);
for (let i = 0; i < positions.length; i++)
  for (let j = i + 1; j < positions.length; j++) {
    const [x, y] = positions[i],
      [a, b] = positions[j];
    assert.ok(
      Math.abs(x - a) >= 70 || Math.abs(y - b) >= 28,
      `Destination labels ${i} and ${j} must not overlap`,
    );
  }
if (process.argv.includes('--built')) {
  let checked = 0;
  async function scan(root) {
    for (const entry of await readdir(root, { withFileTypes: true })) {
      const path = new URL(entry.name + (entry.isDirectory() ? '/' : ''), root);
      if (entry.isDirectory()) await scan(path);
      else if (/\.(js|json|map|html)$/.test(entry.name)) {
        const contents = await readFile(path, 'utf8');
        for (const flight of personalFlights)
          assert.ok(
            !contents.includes(flight.id),
            `Individual flight found in ${path.pathname}`,
          );
        assert.ok(
          !contents.includes('flightNumber:'),
          `Flight detail fields found in ${path.pathname}`,
        );
        checked++;
      }
    }
  }
  await scan(new URL('../dist/client/', import.meta.url));
  assert.ok(checked > 0);
  console.log(
    `Built privacy check: ${checked} public files contain no individual flight IDs.`,
  );
}
console.log(
  `Passed: 12 reconciled summary periods, ${flightAtlas.periods.all.stats.countries} country flags, ${international.length} international map labels, 14 airline logos and reconciled carrier totals, no flight details. Rendered log: ${Buffer.byteLength(html).toLocaleString()} bytes.`,
);
