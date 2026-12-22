'use client';

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowUpRight, Plane, Play, Square } from 'lucide-react';
import { flightAtlas } from './flight-atlas';
import { mapPoint, routePath } from '@/lib/personal-flight-log';
import { countryFlag, countryName } from '@/lib/flight-atlas';
import { flightReplay } from '@/lib/flight-replay';

const number = (n: number) => n.toLocaleString('en-US');
// A row of toggles is one Tab stop; the arrow keys, Home and End move along
// it, as in a toolbar, so the 27 marks don't each cost a Tab.
function moveAlong(event: KeyboardEvent<HTMLButtonElement>, index: number) {
  const buttons = [
    ...(event.currentTarget.closest('[role="toolbar"]')?.querySelectorAll('button') ?? []),
  ];
  const last = buttons.length - 1;
  const next =
    event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? index === last
        ? 0
        : index + 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
        ? index === 0
          ? last
          : index - 1
        : event.key === 'Home'
          ? 0
          : event.key === 'End'
            ? last
            : null;
  if (next === null) return;
  event.preventDefault();
  buttons[next]?.focus();
}
const compact = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
});

const total = (value: number) =>
  value >= 10000 ? compact.format(value) : number(value);

// Replay: a year a step, and a moment at the end before the log is itself
// again. The counters and the arcs both finish inside a step.
const STEP_MS = 1350,
  LAST_STEP_MS = 2200,
  COUNT_MS = 1000;
// Simple view and reduced motion still get the years, one after another,
// with nothing drawn or counted in between.
const still = () =>
  matchMedia('(prefers-reduced-motion: reduce)').matches ||
  document.documentElement.dataset.simpleView === 'true';

/** A total that counts up from the last one it reached. */
function RunningTotal({ from, to }: { from: number; to: number }) {
  const [value, setValue] = useState(from);
  useEffect(() => {
    let frame = 0;
    const started = performance.now();
    const tick = (now: number) => {
      const t = still() ? 1 : Math.min(1, (now - started) / COUNT_MS);
      setValue(Math.round(from + (to - from) * (1 - (1 - t) ** 3)));
      if (t < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [from, to]);
  return total(value);
}

export default function AviationLogbook({ mapFlags = false }: { mapFlags?: boolean }) {
  // An SVG's pictures can't be lazy, and in the page's markup the map's
  // twelve flags would download ahead of the opening, so they get their
  // addresses once the map is a screen or two away.
  const map = useRef<SVGSVGElement>(null);
  const [flags, setFlags] = useState(mapFlags);
  useEffect(() => {
    if (!map.current) return;
    const approach = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        approach.disconnect();
        setFlags(true);
      },
      { rootMargin: '1200px 0px' },
    );
    approach.observe(map.current);
    return () => approach.disconnect();
  }, []);
  const [year, setYear] = useState('all');
  const [country, setCountry] = useState<string | null>(null);
  const [airline, setAirline] = useState<string | null>(null);
  // The year the replay has reached, counting from the oldest; null is the
  // log as usual. It plays over the all-time view, whose marks keep their
  // places and appear as their year comes round, so nothing shifts.
  const [step, setStep] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const { years } = flightAtlas;
  const replay = useMemo(() => flightReplay(flightAtlas), []);
  useEffect(() => {
    if (step === null) return;
    const last = step === replay.years.length - 1;
    const timer = setTimeout(
      () => {
        setStep(last ? null : step + 1);
        if (last) setAnnouncement('Replay finished.');
      },
      last ? LAST_STEP_MS : STEP_MS,
    );
    return () => clearTimeout(timer);
  }, [step, replay]);
  const toggleReplay = () => {
    setYear('all');
    setCountry(null);
    setAirline(null);
    setStep(step === null ? 0 : null);
    setAnnouncement(
      step === null
        ? `Replaying ${replay.years[0]} to ${replay.years.at(-1)}.`
        : 'Replay stopped.',
    );
  };
  // ' is-ahead' until the replay reaches a mark's first year, ' is-new' in it.
  const arrival = (kind: keyof typeof replay.first, key: string) => {
    if (step === null) return '';
    const first = replay.first[kind].get(key) ?? 0;
    return first > step ? ' is-ahead' : first === step ? ' is-new' : '';
  };
  const period = flightAtlas.periods[year] ?? flightAtlas.periods.all;
  const { stats } = period;
  const airports = useMemo(
    () => period.airportCodes.map((code) => flightAtlas.airports[code]),
    [period],
  );
  const countries = period.countryCodes;
  const selectedAirline = period.airlines.find((item) => item.code === airline);
  // Which mark in each row takes the row's Tab stop: the last one focused.
  const [flagStop, setFlagStop] = useState(0);
  const [airlineStop, setAirlineStop] = useState(0);
  const routes = useMemo(
    () =>
      period.routes.map(([from, to]) => {
        const route = {
          from: flightAtlas.airports[from],
          to: flightAtlas.airports[to],
        };
        return { ...route, key: `${from}:${to}`, path: routePath(route) };
      })
      // A return to the departure airport is a flight with no arc to draw.
      .filter((route) => route.path),
    [period],
  );
  // Stagger nearby international labels, keeping the dense Europe cluster legible.
  const labels = useMemo(() => {
    const occupied: { x: number; y: number }[] = [];
    return airports
      .filter((a) => a.country !== 'US')
      .sort((a, b) => b.latitude - a.latitude)
      .map((airport) => {
        const [x, y] = mapPoint(airport);
        const candidates = [
          [12, -32],
          [-82, -32],
          [12, 10],
          [-82, 10],
          [-35, -65],
          [12, 44],
          [-82, 44],
          [47, -65],
          [-117, -65],
          [47, -98],
          [-117, -98],
        ];
        const spots = candidates.map(([dx, dy]) => ({
          x: Math.max(2, Math.min(928, x + dx)),
          y: Math.max(2, Math.min(468, y + dy)),
        }));
        const spot =
          spots.find((p) =>
            occupied.every(
              (o) => Math.abs(p.x - o.x) >= 76 || Math.abs(p.y - o.y) >= 34,
            ),
          ) ?? spots[0];
        occupied.push(spot);
        return { airport, x, y, labelX: spot.x, labelY: spot.y };
      });
  }, [airports]);
  return (
    <section
      className="aviation-logbook"
      id="logbook"
      aria-labelledby="logbook-title"
    >
      <div className="logbook-heading">
        <div className="terminal-section-label">
          <span className="section-marker">03</span>
          <div>
            <p className="eyebrow">AWAY FROM THE KEYBOARD</p>
            <h2 id="logbook-title">My flight log.</h2>
          </div>
        </div>
        {years.length > 1 && (
          <button
            type="button"
            className="logbook-replay"
            onClick={toggleReplay}
          >
            {step === null ? <Play size={15} /> : <Square size={13} />}
            {step === null ? 'Replay' : 'Stop'}
          </button>
        )}
        <output className="sr-only">{announcement}</output>
        {years.length > 1 && (
          <label className="logbook-filter">
            Year{' '}
            <select
              value={year}
              onChange={(e) => {
                setStep(null);
                setYear(e.target.value);
                setCountry(null);
                setAirline(null);
              }}
            >
              <option value="all">All flights</option>
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="logbook-mark">
          <Plane size={17} /> FLIGHTY · {years.at(-1)}–{years[0]} · AS OF{' '}
          {flightAtlas.imported}
        </span>
      </div>
      <figure className="logbook-atlas">
        <figcaption className="sr-only">
          {stats.flights} flights connecting {stats.airports} airports across{' '}
          {stats.countries} countries and regions. International airports are
          labeled with their country flags. Airports on the map:{' '}
          {airports
            .map(
              (airport) =>
                `${airport.code} ${airport.city || airport.name}, ${countryName(airport.country)}`,
            )
            .join('; ')}
          .
        </figcaption>
        {/* The land is an <img> under the map, not an SVG <image> in it: an
            <img> can wait until the visitor scrolls near, where an SVG
            image loads with the page. Both are 2:1 and centred, so the
            routes land where they did. */}
        {/* oxlint-disable-next-line next/no-img-element */}
        <img
          className="logbook-land"
          src="/images/flight-log-world.svg"
          alt=""
          width={1000}
          height={500}
          loading="lazy"
          decoding="async"
        />
        {/* An inline map with live route paths cannot be an <img>; its airports are named in the caption above. */}
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role */}
        <svg role="img" aria-label="Travel route map with international destination flags"
          viewBox="0 0 1000 500"
          className="logbook-map"
          ref={map}
        >
          <defs>
            <pattern
              id="logbook-grid"
              width="83.333"
              height="83.333"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M83.333 0H0V83.333"
                fill="none"
                stroke="#c0dbea"
                strokeOpacity=".07"
                strokeWidth=".7"
              />
            </pattern>
            <clipPath id="logbook-flag-circle">
              <circle cx="14" cy="14" r="13" />
            </clipPath>
          </defs>
          <rect width="1000" height="500" fill="url(#logbook-grid)" />
          {routes.map((route) => (
            <path
              key={route.key}
              d={route.path}
              // One dash as long as the arc, so the replay can draw it.
              pathLength={step === null ? undefined : 1}
              className={`logbook-route${country ? (route.from.country === country || route.to.country === country ? ' selected' : ' muted') : ''}${arrival('route', route.key)}${step !== null && replay.flown[step].has(route.key) ? ' is-flown' : ''}`}
            />
          ))}
          {airports.map((airport) => {
            const [x, y] = mapPoint(airport);
            return (
              <g
                key={airport.code}
                transform={`translate(${x},${y})`}
                className={`logbook-airport${country === airport.country ? ' selected' : ''}${arrival('airport', airport.code)}`}
              >
                <title>{`${airport.code} · ${airport.city || airport.name} · ${countryName(airport.country)}`}</title>
                <circle r={country === airport.country ? 4 : 2.6} />
              </g>
            );
          })}
          {labels.map(({ airport, x, y, labelX, labelY }) => (
            <g
              key={airport.code}
              className={`logbook-destination${country && country !== airport.country ? ' muted' : ''}${arrival('airport', airport.code)}`}
            >
              <title>{`${airport.code} · ${airport.city || airport.name} · ${countryName(airport.country)}`}</title>
              <path
                d={`M${x},${y}L${labelX + 14},${labelY + 14}`}
                className="logbook-label-line"
              />
              <g transform={`translate(${labelX},${labelY})`}>
                <circle cx="14" cy="14" r="14" fill="#102c3e" />
                <image
                  href={flags ? countryFlag(airport.country) : undefined}
                  width="28"
                  height="28"
                  clipPath="url(#logbook-flag-circle)"
                />
                <text x="33" y="19">
                  {airport.code}
                </text>
              </g>
            </g>
          ))}
        </svg>
        {step !== null && (
          <span className="logbook-year" aria-hidden="true">
            {replay.years[step]}
          </span>
        )}
        <span className="logbook-map-credit">
          <a
            href="https://www.naturalearthdata.com/about/terms-of-use/"
            target="_blank"
            rel="noopener noreferrer"
          >
            Natural Earth <ArrowUpRight size={10} />
          </a>
          <a
            href="/credits/flight-log"
            target="_blank"
            rel="noopener noreferrer"
          >
            Data &amp; marks <ArrowUpRight size={10} />
          </a>
        </span>
      </figure>
      <dl className="logbook-stats">
        {(
          [
            ['Flights', 'flights'],
            ['Airports', 'airports'],
            ['Countries / regions', 'countries'],
            ['Est. route miles', 'miles'],
          ] as const
        ).map(([label, key]) => {
          const value = stats[key];
          return (
            <div key={label}>
              <dd title={number(value)} aria-label={number(value)}>
                {step === null ? (
                  total(value)
                ) : (
                  <RunningTotal
                    from={replay.totals[step - 1]?.[key] ?? 0}
                    to={replay.totals[step][key]}
                  />
                )}
              </dd>
              <dt>{label}</dt>
            </div>
          );
        })}
      </dl>
      <div className="logbook-passport">
        <div
          className="logbook-flags"
          role="toolbar"
          aria-label="Visited countries and regions"
        >
          {countries.map((code, index) => (
            <div key={code}>
              <button
                type="button"
                className={`logbook-country${arrival('country', code)}`}
                aria-label={countryName(code)}
                aria-pressed={country === code}
                tabIndex={
                  index === Math.min(flagStop, countries.length - 1) ? 0 : -1
                }
                onFocus={() => setFlagStop(index)}
                onKeyDown={(event) => moveAlong(event, index)}
                title={countryName(code)}
                onClick={() => {
                  setStep(null);
                  setCountry(country === code ? null : code);
                }}
              >
                {/* A 44 px local SVG mark gains nothing from next/image, and the atlas check renders this view outside the framework. */}
                {/* oxlint-disable-next-line next/no-img-element */}
                <img
                  src={countryFlag(code)}
                  alt=""
                  width="44"
                  height="44"
                  loading="lazy"
                  decoding="async"
                />
              </button>
            </div>
          ))}
        </div>
        <p className="logbook-country-name" aria-live="polite">
          {country ? countryName(country) : '\u00a0'}
        </p>
      </div>
      <div className="logbook-carriers">
        <div
          className="logbook-airlines"
          role="toolbar"
          aria-label="Airlines flown, ordered by flight count"
        >
          {period.airlines.map((item, index) => {
            const brand = flightAtlas.airlines[item.code];
            return (
              <div key={item.code}>
                <button
                  type="button"
                  className={`logbook-airline${arrival('airline', item.code)}`}
                  data-airline={item.code}
                  aria-label={`${brand.name} · ${item.flights} ${item.flights === 1 ? 'flight' : 'flights'}`}
                  aria-pressed={airline === item.code}
                  tabIndex={
                    index === Math.min(airlineStop, period.airlines.length - 1)
                      ? 0
                      : -1
                  }
                  onFocus={() => setAirlineStop(index)}
                  onKeyDown={(event) => moveAlong(event, index)}
                  title={brand.name}
                  onClick={() => {
                    setStep(null);
                    setAirline(airline === item.code ? null : item.code);
                  }}
                >
                  {/* oxlint-disable-next-line next/no-img-element */}
                  <img
                    src={brand.logo}
                    alt=""
                    width="48"
                    height="48"
                    loading="lazy"
                    decoding="async"
                  />
                </button>
              </div>
            );
          })}
        </div>
        <p className="logbook-airline-caption" aria-live="polite">
          {selectedAirline
            ? `${flightAtlas.airlines[selectedAirline.code].name} · ${selectedAirline.flights} ${selectedAirline.flights === 1 ? 'flight' : 'flights'}`
            : `${period.airlines.length} airlines`}
        </p>
      </div>
    </section>
  );
}
