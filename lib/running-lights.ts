import type { AdditiveBlending, Sprite, SpriteMaterial, Texture } from 'three';
import { wingLift } from './dreamliner-engine';

// The aircraft's own lights after sunset, in the model's axes (nose −X, up
// +Y, port +Z): red on the port wingtip and green on the starboard, white
// strobes beside them and at the tail, and a red beacon above and below the
// fuselage. Where a lamp sits on a wing, it rides the wing's bend. The places
// are measured from the model's mesh: its two beacon lenses, the leading and
// trailing corners of each wingtip, and the end of the tail cone.
type Lamp = {
  at: [number, number, number];
  color: number;
  /** Metres across, up close. */
  size: number;
  /** Brightness, 0 to 1, by the clock in seconds. */
  glow: (time: number) => number;
};
/** A flash that starts at once and dies away over about `fade` seconds. */
const flash = (since: number, fade: number) =>
  since < 0 ? 0 : Math.exp(-since / fade);
const steady = () => 0.95;
// Two quick flashes, then a pause: under three a second, however many are in
// view, since the three strobes fire together (WCAG 2.3.1).
const strobe = (time: number) => {
  const t = time % 1.6;
  return Math.max(flash(t, 0.05), flash(t - 0.42, 0.05));
};
// Both beacons together, between the strobes: the model's two lenses share a
// material, so they can only brighten as one.
const beacon = (time: number) => flash((time + 0.8) % 1.6, 0.16) * 0.9;

export const LAMPS: Lamp[] = [
  { at: [12.3, 3.76, 29.25], color: 0xff2412, size: 0.9, glow: steady },
  { at: [12.3, 3.76, -29.25], color: 0x1cff74, size: 0.9, glow: steady },
  { at: [13.75, 3.92, 29.77], color: 0xeaf2ff, size: 2.6, glow: strobe },
  { at: [13.75, 3.92, -29.77], color: 0xeaf2ff, size: 2.6, glow: strobe },
  { at: [33.05, 2.4, 0], color: 0xeaf2ff, size: 2, glow: strobe },
  { at: [-17.04, 4.5, 0], color: 0xff1c08, size: 1.7, glow: beacon },
  { at: [-10.31, -1.69, 0], color: 0xff1c08, size: 1.7, glow: beacon },
];
// Seen from half a mile a lamp is still a point of light, not nothing.
const FAR_SIZE = 0.0085;

export function createRunningLights(
  T: {
    Sprite: typeof Sprite;
    SpriteMaterial: typeof SpriteMaterial;
    AdditiveBlending: typeof AdditiveBlending;
  },
  halo: Texture,
) {
  const sprites = LAMPS.map(({ color }) => {
    const sprite = new T.Sprite(
      new T.SpriteMaterial({
        map: halo,
        color,
        transparent: true,
        blending: T.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    );
    return sprite;
  });
  return {
    sprites,
    materials: sprites.map((sprite) => sprite.material),
    /** `distance` is from the lens to the aircraft. */
    update(time: number, flex: number, distance: number, level: number) {
      LAMPS.forEach(({ at: [x, y, z], size, glow }, i) => {
        const sprite = sprites[i];
        sprite.position.set(x, y + wingLift(x, z, flex), z);
        sprite.material.opacity = glow(time) * level;
        sprite.scale.setScalar(size + distance * FAR_SIZE);
      });
    },
  };
}
