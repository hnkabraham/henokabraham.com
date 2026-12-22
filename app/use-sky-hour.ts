'use client';

import { useSyncExternalStore } from 'react';
import {
  SKY_COLORS,
  SKY_PARAM,
  cloudSprite,
  skyHour,
  skyPhoto,
  type SkyHour,
} from '@/lib/sky-hour';

const shown = (): SkyHour => {
  const { hour } = document.documentElement.dataset;
  return hour === 'dusk' || hour === 'night' ? hour : 'day';
};
const held = () => new URLSearchParams(location.search).has(SKY_PARAM);

const listeners = new Set<() => void>();
let changing = false;
// The server marked the page with the hour it was sent at. A tab left open,
// or brought back from the back/forward cache, moves on with the city: the
// new sky is fetched first, so it replaces the old one in a single step.
async function follow() {
  if (changing || held() || document.hidden) return;
  const next = skyHour();
  if (next === shown()) return;
  changing = true;
  await Promise.allSettled(
    [skyPhoto(next), cloudSprite(next)].map((src) => {
      const image = new Image();
      image.src = src;
      return image.decode();
    }),
  );
  changing = false;
  document.documentElement.dataset.hour = next;
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', SKY_COLORS[next]);
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  listeners.add(notify);
  const timer = setInterval(follow, 60_000);
  document.addEventListener('visibilitychange', follow);
  addEventListener('pageshow', follow);
  void follow();
  return () => {
    listeners.delete(notify);
    clearInterval(timer);
    document.removeEventListener('visibilitychange', follow);
    removeEventListener('pageshow', follow);
  };
}

/** The sky the page is showing: San Francisco's, and kept current. */
export const useSkyHour = () =>
  useSyncExternalStore(subscribe, shown, () => 'day' as const);
