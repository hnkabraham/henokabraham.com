import type { BufferAttribute, Material, Mesh, Object3D } from 'three';

// The aircraft's file holds one engine and one fan (scripts/fold-dreamliner.mjs):
// the inside of the starboard engine mirrors the port one, and the starboard
// fan is a copy of the port fan. A mesh whose `extras.twin` says so gets its other side back
// here, before anything else looks at the model.
type Twin =
  /** The mirror image across the centreline, in the same mesh. */
  | { mirror: true }
  /** A copy, as a mesh of this name, this far along Z. */
  | { mirror?: undefined; name: string; z: number };
type Three = { BufferAttribute: typeof BufferAttribute };

/** The same surface on both sides: each vertex again at −Z, faces reversed. */
function mirror(T: Three, { geometry }: Mesh) {
  const { index } = geometry;
  if (!index) return;
  const { count } = geometry.attributes.position;
  for (const [name, side] of Object.entries(geometry.attributes)) {
    const { itemSize } = side;
    const across = name === 'position' || name === 'normal' ? 2 : -1;
    const both = new Float32Array(count * itemSize * 2);
    for (let i = 0; i < count; i++)
      for (let c = 0; c < itemSize; c++) {
        const value = side.getComponent(i, c);
        both[i * itemSize + c] = value;
        both[(count + i) * itemSize + c] = c === across ? -value : value;
      }
    geometry.setAttribute(name, new T.BufferAttribute(both, itemSize));
  }
  const half = index.array;
  const faces = new Uint32Array(half.length * 2);
  faces.set(half);
  for (let i = 0; i < half.length; i += 3) {
    faces[half.length + i] = half[i] + count;
    faces[half.length + i + 1] = half[i + 2] + count;
    faces[half.length + i + 2] = half[i + 1] + count;
  }
  geometry.setIndex(new T.BufferAttribute(faces, 1));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
}

export function unfoldAirframe(T: Three, model: Object3D) {
  const folded: Mesh[] = [];
  model.traverse((node) => {
    if (node.userData.twin) folded.push(node as Mesh);
  });
  for (const mesh of folded) {
    const twin = mesh.userData.twin as Twin;
    if (twin.mirror) {
      mirror(T, mesh);
      continue;
    }
    const other = mesh.clone();
    other.name = twin.name;
    other.geometry = mesh.geometry.clone().translate(0, 0, twin.z);
    // The scene knows its parts by their material's name.
    other.material = (mesh.material as Material).clone();
    other.material.name = twin.name;
    mesh.parent?.add(other);
  }
}
