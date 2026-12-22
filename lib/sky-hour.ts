import { solarPosition } from './sun-position.js';

/** The three skies the site has: over the tour, the 404 page and the Garage. */
export type SkyHour = 'day' | 'dusk' | 'night';

/**
 * Which one San Francisco is under: daylight, dusk (and dawn) while the sun
 * is within 3° above the horizon and 6° below it, about fifty minutes, or
 * night.
 */
export function skyHour(time: Date | number = Date.now()): SkyHour {
  const { elevation } = solarPosition(time);
  return elevation > 3 ? 'day' : elevation > -6 ? 'dusk' : 'night';
}

/** The top of each sky, for Android's toolbar (theme-color). */
export const SKY_COLORS: Record<SkyHour, string> = {
  day: '#6398cf',
  dusk: '#2a3c66',
  night: '#081022',
};

/** The opening's photograph at each hour, as the stylesheet names it. */
export const skyPhoto = (hour: SkyHour) =>
  `/images/cruise-sky${hour === 'day' ? '' : `-${hour}`}.avif`;
export const cloudSprite = (hour: SkyHour) =>
  `/images/cloud-sprite${hour === 'day' ? '' : `-${hour}`}.avif`;

/** `?sky=day`, `dusk` or `night` holds the page at that hour, to look at one
 * without waiting for it. */
export const SKY_PARAM = 'sky';

/**
 * Applies that choice before the first paint. The hour itself needs no
 * script: the page is rendered on every request, so the server marks <html>
 * with it (app/layout.tsx) and hints the right photograph (worker.ts).
 */
export const SKY_SCRIPT = `(()=>{const h=new URLSearchParams(location.search).get(${JSON.stringify(SKY_PARAM)});if(/^(day|dusk|night)$/.test(h))document.documentElement.dataset.hour=h})()`;
