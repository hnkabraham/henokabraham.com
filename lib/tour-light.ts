import type { SkyHour } from './sky-hour';

/** How the tour is lit against each of the opening's three skies. */
export type TourLight = {
  exposure: number;
  /** Fill from the sky above and the cloud deck below. */
  fill: { sky: number; deck: number; intensity: number };
  /** The one light that casts shadows: the sun, or by night the Moon. */
  key: { color: number; intensity: number; from: [number, number, number] };
  /** What the paint mirrors: the daylight sky, dimmed and tinted by where a
   * ray goes. By day it is used as it is. */
  mirror: {
    intensity: number;
    tint?: { above: number[]; horizon: number[]; below: number[] };
  };
  /** The contrails' lit side, shaded side and distant haze. */
  trail: { lit: string; shade: string; haze: string };
  /** 0 to 1: cabin windows, the fin's floodlights, and the running lights. */
  lamps: number;
  /** How far the engines' heat outshines what is around it. */
  heat: number;
};

export const TOUR_LIGHT: Record<SkyHour, TourLight> = {
  day: {
    exposure: 1.1,
    fill: { sky: 0xcbe8ff, deck: 0x7c8f9c, intensity: 1.15 },
    key: { color: 0xfff4dc, intensity: 3.5, from: [-45, 75, 50] },
    mirror: { intensity: 1.25 },
    trail: { lit: '#ffffff', shade: '#c3cfdb', haze: '#cddcea' },
    lamps: 0,
    heat: 1,
  },
  dusk: {
    exposure: 1.05,
    fill: { sky: 0x6f7fb0, deck: 0x8a6470, intensity: 0.85 },
    key: { color: 0xff9a5a, intensity: 3.1, from: [-62, 26, 56] },
    mirror: {
      intensity: 1,
      tint: {
        above: [0.2, 0.25, 0.46],
        horizon: [1.05, 0.62, 0.42],
        below: [0.4, 0.29, 0.34],
      },
    },
    trail: { lit: '#f6b897', shade: '#6d6286', haze: '#c08f8f' },
    lamps: 1,
    heat: 1.5,
  },
  night: {
    exposure: 1.15,
    fill: { sky: 0x3a4d80, deck: 0x2c2b3c, intensity: 0.2 },
    key: { color: 0xa9bdf0, intensity: 0.5, from: [-45, 75, 50] },
    mirror: {
      intensity: 1,
      tint: {
        above: [0.012, 0.02, 0.045],
        horizon: [0.045, 0.055, 0.095],
        below: [0.03, 0.03, 0.048],
      },
    },
    trail: { lit: '#56648c', shade: '#182139', haze: '#2b3753' },
    lamps: 1,
    heat: 2,
  },
};
