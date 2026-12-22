import type { FlightAtlas } from './flight-atlas';

type Totals = FlightAtlas['periods'][string]['stats'];

/**
 * The all-time flight log as it grew, a step a year from the oldest. It is
 * worked out from the yearly summaries the page already has, so it says no
 * more about any one flight than they do: which year a route, airport,
 * country or airline first appears in, and the running totals.
 */
export function flightReplay(atlas: FlightAtlas) {
  const years = [...atlas.years].sort();
  const first = {
    route: new Map<string, number>(),
    airport: new Map<string, number>(),
    country: new Map<string, number>(),
    airline: new Map<string, number>(),
  };
  const note = (seen: Map<string, number>, keys: string[], step: number) => {
    for (const key of keys) if (!seen.has(key)) seen.set(key, step);
  };
  const flown: Set<string>[] = [];
  const totals: Totals[] = [];
  let flights = 0,
    miles = 0;
  years.forEach((year, step) => {
    const period = atlas.periods[year];
    const routes = period.routes.map((route) => route.join(':'));
    flown.push(new Set(routes));
    note(first.route, routes, step);
    note(first.airport, period.airportCodes, step);
    note(first.country, period.countryCodes, step);
    note(
      first.airline,
      period.airlines.map((item) => item.code),
      step,
    );
    flights += period.stats.flights;
    miles += period.stats.miles;
    totals.push({
      flights,
      airports: first.airport.size,
      countries: first.country.size,
      miles,
    });
  });
  // Each year's miles are rounded, so their sum can miss the all-time figure
  // by a mile or two; the last step is that figure.
  if (totals.length) totals[totals.length - 1] = atlas.periods.all.stats;
  return { years, first, flown, totals };
}
