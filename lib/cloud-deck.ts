import type { DataUtils } from 'three';
import type { TourLight } from './tour-light';

type Sky = { data?: unknown; width?: number; height?: number };
type Texels = Uint16Array | Float32Array;
const isTexels = (data: unknown): data is Texels =>
  data instanceof Uint16Array || data instanceof Float32Array;

/**
 * The sky file stops just below the horizon, where the cloud deck takes over
 * (scripts/prepare-daylight-hdr.py --crop). Gives it its lower rows again, for
 * fillCloudDeck to paint.
 */
export function wholeSky<T extends Sky>(sky: T): T {
  const { data, width, height } = sky;
  if (!isTexels(data) || !width || !height || height >= width / 2) return sky;
  const Texel = data.constructor as new (length: number) => Texels;
  const full = new Texel(width * (width / 2) * 4);
  full.set(data);
  return { ...sky, data: full, height: width / 2 };
}

// The sky file is a photograph over open sea, so its lower half is dark
// water and a sun glint; the tour flies over a sunlit cloud deck. Below the
// horizon, fade the water to the white cloud band at the horizon, so the
// wing's underside and the belly catch cloud light as they would up there.
// After sunset the same sky is dimmed and tinted first, by whether a ray goes
// up, level or down to the deck.
export function fillCloudDeck(
  { data, width, height }: Sky,
  utils: typeof DataUtils,
  tint?: TourLight['mirror']['tint'],
) {
  if (!isTexels(data) || !width || !height) return;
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
