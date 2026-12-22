import * as T from 'three';

/**
 * The soft light around the lamps after dark, all of it in one additive
 * draw: the phone's night view is at its limit of 60. Each lamp is a quad
 * that turns to the camera and stands `lift` metres toward it, so the lamp's
 * own housing doesn't cut the glow but anything nearer still hides it.
 *
 * A lamp: `at` (world), `size` across, `lift`, `color`, `core` and `halo` as
 * [power, gain] of a falloff from the middle (a higher power is narrower),
 * `group`, the index in `strength` that switches it, and `ahead` for one that
 * only shines forward and fades as it turns away.
 */
export function createLampGlow(lamps) {
  const attributes = {
    position: [3, []],
    corner: [2, []],
    span: [2, []],
    falloff: [4, []],
    tint: [3, []],
    ahead: [3, []],
    group: [1, []],
  };
  const index = [];
  lamps.forEach((lamp, i) => {
    for (const corner of [
      [-1, -1],
      [1, -1],
      [1, 1],
      [-1, 1],
    ]) {
      attributes.position[1].push(...lamp.at.toArray());
      attributes.corner[1].push(...corner);
      attributes.span[1].push(lamp.size / 2, lamp.lift);
      attributes.falloff[1].push(...lamp.core, ...lamp.halo);
      attributes.tint[1].push(...new T.Color(lamp.color).toArray());
      attributes.ahead[1].push(...(lamp.ahead?.toArray() ?? [0, 0, 0]));
      attributes.group[1].push(lamp.group);
    }
    index.push(...[0, 1, 2, 0, 2, 3].map((n) => i * 4 + n));
  });
  const geometry = new T.BufferGeometry();
  for (const [name, [size, values]] of Object.entries(attributes))
    geometry.setAttribute(name, new T.Float32BufferAttribute(values, size));
  geometry.setIndex(index);
  const glow = new T.Mesh(
    geometry,
    new T.ShaderMaterial({
      uniforms: { strength: { value: new T.Vector2() } },
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      toneMapped: false,
      vertexShader: `attribute vec2 corner, span; attribute vec4 falloff;
        attribute vec3 tint, ahead; attribute float group;
        uniform vec2 strength;
        varying vec2 vCorner; varying vec4 vFalloff; varying vec3 vTint;
        void main() {
          vec4 at = modelMatrix * vec4(position, 1.0);
          vec3 toEye = normalize(cameraPosition - at.xyz);
          float facing = dot(ahead, ahead) > 0.0
            ? smoothstep(0.1, 1.0, dot(toEye, ahead)) : 1.0;
          vCorner = corner;
          vFalloff = falloff;
          vTint = tint * facing * (group < 0.5 ? strength.x : strength.y);
          vec4 mv = viewMatrix * vec4(at.xyz + toEye * span.y, 1.0);
          mv.xy += corner * span.x;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `varying vec2 vCorner; varying vec4 vFalloff; varying vec3 vTint;
        void main() {
          // How squarely a ball of light this size would face the eye here.
          float f = sqrt(max(1.0 - dot(vCorner, vCorner), 0.0));
          gl_FragColor = vec4(vTint * (pow(f, vFalloff.x) * vFalloff.y + pow(f, vFalloff.z) * vFalloff.w), 1.0);
          #include <colorspace_fragment>
        }`,
    }),
  );
  glow.name = 'Lamp glow';
  glow.frustumCulled = false;
  return glow;
}
