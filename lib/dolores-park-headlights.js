import * as T from 'three';

// The GT350's lamps after sunset, drawn from the model it already has: the
// low beams on the road, and the lenses, light bars, amber markers and
// three-bar tail lamps lit in place. Nothing here is downloaded.
//
// Positions are the car's own metres (nose +Z, up +Y), measured from the lamp
// meshes in garage-gt350r.glb: a projector lens each side, 72 mm across, with
// three light bars inboard of it.
const LENS = { x: 0.766, y: 0.668, z: 1.96, radius: 0.036 };
const BEAM = {
  color: '#fff1dc',
  intensity: 7,
  // A real low beam throws most of its light far ahead and little at its own
  // feet, so the road reads evenly lit. A plain cone does the opposite; a
  // softer distance falloff than the inverse square stands in for the lens.
  decay: 0.7,
  angle: 0.72,
  penumbra: 1,
  aim: 9, // Metres ahead of the lens where the middle of the beam lands.
  toeOut: 0.2, // Metres each beam's middle drifts outward by there.
};
const LIT_EXPOSURE = 1.45; // The exposure the lenses' colours are set for.
const FLARE = { size: 0.62, lift: 0.22, core: [180, 1.5], halo: [7, 0.2] };

/**
 * `holder` is the placed car from createParkCar. Returns the beams, to add to
 * the scene when they are first needed, the flares for the scene's lamp glow
 * (dolores-park-glow.js), and `set`, which takes 0 (off) to 1 for all of it
 * and the frame's exposure. The beams belong in the scene, not in the holder:
 * the reflection probe hides the car, and a light hidden with it would change
 * every shader's light count.
 */
export function createHeadlights(holder) {
  const lit = { value: 0 };
  holder.updateMatrixWorld(true);
  const world = (x, y, z) => holder.localToWorld(new T.Vector3(x, y, z));

  const amber = [];
  holder.traverse((o) => {
    if (!o.isMesh) return;
    if (o.material.name === 'ORANGE') amber.push(o.material);
    if (!/LightA/.test(o.material.name)) return;
    // One material and texture cover every lamp housing, so where a point is
    // on the car says which lamp it belongs to.
    o.material.onBeforeCompile = (shader) => {
      shader.uniforms.carLamps = lit;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vCar;')
        .replace(
          '#include <begin_vertex>',
          '#include <begin_vertex>\nvCar = position;',
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float carLamps;\nvarying vec3 vCar;',
        )
        .replace(
          '#include <emissivemap_fragment>',
          `#include <emissivemap_fragment>
          float housing = step(1.7, vCar.z) * step(0.55, vCar.y);
          float tail = step(vCar.z, -1.95) * step(0.7, vCar.y);
          float white = smoothstep(0.25, 0.75, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
          float lens = smoothstep(${LENS.radius}, ${LENS.radius * 0.8}, length(vec2(abs(vCar.x) - ${LENS.x}, vCar.y - ${LENS.y})));
          float bars = white * step(abs(vCar.x), 0.7);
          totalEmissiveRadiance += carLamps * (
            housing * vec3(1.0, 0.95, 0.86) * (lens * 9.0 + bars * 1.6)
            + tail * vec3(1.0, 0.02, 0.008) * (0.2 + 0.7 * white));`,
        );
    };
    o.material.customProgramCacheKey = () => 'garage-car-lamps/v1';
    o.material.needsUpdate = true;
  });

  const beams = [-1, 1].map((side) => {
    const beam = new T.SpotLight(
      BEAM.color,
      0,
      0,
      BEAM.angle,
      BEAM.penumbra,
      BEAM.decay,
    );
    beam.position.copy(world(side * LENS.x, LENS.y, LENS.z + 0.1));
    beam.target.position.copy(
      world(side * (LENS.x + BEAM.toeOut), 0, LENS.z + BEAM.aim),
    );
    return beam;
  });

  // For createLampGlow: a flare on each lens, for eyes the beam reaches.
  const ahead = world(0, 0, 1)
    .sub(world(0, 0, 0))
    .normalize();
  const flares = [-1, 1].map((side) => ({
    at: world(side * LENS.x, LENS.y, LENS.z),
    color: BEAM.color,
    ahead,
    ...FLARE,
  }));

  return {
    flares,
    lights: beams.flatMap((beam) => [beam, beam.target]),
    set(next, exposure) {
      // The lenses keep the colour they have at dusk: at the night's exposure,
      // twice as open, the amber and red would wash out to cream and pink.
      lit.value = (next * LIT_EXPOSURE) / exposure;
      for (const beam of beams) beam.intensity = BEAM.intensity * next;
      for (const material of amber) {
        material.emissive.set('#ff6a08');
        material.emissiveIntensity = 0.6 * lit.value;
      }
    },
  };
}
