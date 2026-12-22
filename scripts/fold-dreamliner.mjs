// Store what the aircraft has two of only once.
//
// Inside its cowling the starboard engine mirrors the port one, and the
// starboard fan is a copy of the port fan, so the shipped model keeps the port
// side of each and says
// in `extras.twin` how the other comes back: lib/airframe-unfold.ts rebuilds
// it as the scene loads. The port side is what the tour flies up to. Every
// other mesh and all the textures are copied byte for byte.
//
// Usage: node scripts/fold-dreamliner.mjs
//   reads  archive/models/dreamliner-787-9-full.glb (scripts/compress-dreamliner.mjs)
//   writes public/models/dreamliner-787-9.glb
// then: node scripts/repack-draco.mjs public/models/dreamliner-787-9.glb
//       python3 scripts/prepare-dreamliner-phone.py
import { readFile, writeFile } from 'node:fs/promises';
import draco from 'draco3dgltf';

const path = (file) => new URL(`../${file}`, import.meta.url);
// Not the nacelles: their shapes mirror, but each side has its own paint.
const MIRRORED = ['engine-interior', 'inlet'];
// From one engine's axis to the other's.
const FAN_SPACING = -2 * 9.41336;

const source = await readFile(path('archive/models/dreamliner-787-9-full.glb'));
const jsonLength = source.readUInt32LE(12);
const doc = JSON.parse(source.subarray(20, 20 + jsonLength).toString());
const binary = source.subarray(28 + jsonLength);
const view = (index) => {
  const { byteOffset = 0, byteLength } = doc.bufferViews[index];
  return binary.subarray(byteOffset, byteOffset + byteLength);
};
const views = doc.bufferViews.map((_, index) => view(index));
const D = await draco.createDecoderModule();
const E = await draco.createEncoderModule();

/** The faces wholly on the port side (+Z), with only the vertices they use. */
function portSide(primitive) {
  const extension = primitive.extensions.KHR_draco_mesh_compression;
  const bytes = views[extension.bufferView];
  const decoder = new D.Decoder();
  const buffer = new D.DecoderBuffer();
  buffer.Init(new Int8Array(bytes), bytes.length);
  const mesh = new D.Mesh();
  decoder.DecodeBufferToMesh(buffer, mesh);
  const attributes = Object.fromEntries(
    Object.entries(extension.attributes).map(([name, id]) => {
      const values = new D.DracoFloat32Array();
      decoder.GetAttributeFloatForAllPoints(
        mesh,
        decoder.GetAttributeByUniqueId(mesh, id),
        values,
      );
      return [
        name,
        Float32Array.from({ length: values.size() }, (_, i) =>
          values.GetValue(i),
        ),
      ];
    }),
  );
  const seen = new Map();
  const faces = [];
  const corner = new D.DracoInt32Array();
  for (let i = 0; i < mesh.num_faces(); i++) {
    decoder.GetFaceFromMesh(mesh, i, corner);
    const face = [0, 1, 2].map((c) => corner.GetValue(c));
    const sides = face.map((v) => Math.sign(attributes.POSITION[v * 3 + 2]));
    if (new Set(sides).size !== 1 || !sides[0])
      throw new Error('A face crosses the centreline');
    if (sides[0] < 0) continue;
    for (const v of face) {
      if (!seen.has(v)) seen.set(v, seen.size);
      faces.push(seen.get(v));
    }
  }
  const kept = [...seen.keys()];
  return {
    faces: Uint32Array.from(faces),
    count: kept.length,
    attributes: Object.fromEntries(
      Object.entries(attributes).map(([name, values]) => {
        const size = name === 'TEXCOORD_0' ? 2 : 3;
        return [
          name,
          Float32Array.from(
            kept.flatMap((v) => [...values.subarray(v * size, (v + 1) * size)]),
          ),
        ];
      }),
    ),
  };
}

function encode({ faces, count, attributes }) {
  const builder = new E.MeshBuilder();
  const mesh = new E.Mesh();
  const encoder = new E.Encoder();
  builder.AddFacesToMesh(mesh, faces.length / 3, faces);
  const ids = {};
  for (const [name, type, size] of [
    ['POSITION', E.POSITION, 3],
    ['NORMAL', E.NORMAL, 3],
    ['TEXCOORD_0', E.TEX_COORD, 2],
  ])
    ids[name] = builder.AddFloatAttributeToMesh(
      mesh,
      type,
      count,
      size,
      attributes[name],
    );
  // One engine is 7 m long, so 14 bits is 0.4 mm: what the full model's 16
  // bits are across the two of them.
  encoder.SetAttributeQuantization(E.POSITION, 14);
  encoder.SetAttributeQuantization(E.NORMAL, 10);
  encoder.SetAttributeQuantization(E.TEX_COORD, 12);
  encoder.SetEncodingMethod(E.MESH_EDGEBREAKER_ENCODING);
  encoder.SetSpeedOptions(0, 0);
  const out = new E.DracoInt8Array();
  const length = encoder.EncodeMeshToDracoBuffer(mesh, out);
  if (!length) throw new Error('Draco could not encode a mesh');
  const bytes = Buffer.from(
    Int8Array.from({ length }, (_, i) => out.GetValue(i)).buffer,
  );
  return { bytes, ids };
}

for (const mesh of doc.meshes) {
  if (!MIRRORED.includes(mesh.name)) continue;
  const [primitive] = mesh.primitives;
  const half = portSide(primitive);
  const { bytes, ids } = encode(half);
  const extension = primitive.extensions.KHR_draco_mesh_compression;
  console.log(
    `${mesh.name}: ${views[extension.bufferView].length} -> ${bytes.length} bytes`,
  );
  views[extension.bufferView] = bytes;
  extension.attributes = ids;
  mesh.extras = { twin: { mirror: true } };
  for (const [name, index] of Object.entries(primitive.attributes)) {
    const accessor = doc.accessors[index];
    accessor.count = half.count;
    if (name !== 'POSITION') continue;
    for (const c of [0, 1, 2]) {
      const line = half.attributes.POSITION.filter((_, i) => i % 3 === c);
      accessor.min[c] = line.reduce((a, b) => Math.min(a, b));
      accessor.max[c] = line.reduce((a, b) => Math.max(a, b));
    }
  }
  doc.accessors[primitive.indices].count = half.faces.length;
}

// The starboard fan goes; the port one says how far away its copy is.
const port = doc.meshes.find((mesh) => mesh.name === 'fan-port');
port.extras = { twin: { name: 'fan-starboard', z: FAN_SPACING } };
const starboard = doc.meshes.findIndex((mesh) => mesh.name === 'fan-starboard');
const [fan] = doc.meshes[starboard].primitives;
/** Takes items out of one of the document's lists; returns the index map. */
const remove = (list, gone) => {
  const map = list.map((_, i) => i - gone.filter((g) => g < i).length);
  for (const index of [...gone].sort((a, b) => b - a)) list.splice(index, 1);
  return map;
};
const node = doc.nodes.findIndex((n) => n.mesh === starboard);
const nodes = remove(doc.nodes, [node]);
const meshes = remove(doc.meshes, [starboard]);
const materials = remove(doc.materials, [fan.material]);
const accessors = remove(doc.accessors, [
  fan.indices,
  ...Object.values(fan.attributes),
]);
const fanView = fan.extensions.KHR_draco_mesh_compression.bufferView;
const bufferViews = remove(doc.bufferViews, [fanView]);
views.splice(fanView, 1);
for (const scene of doc.scenes)
  scene.nodes = scene.nodes.filter((n) => n !== node).map((n) => nodes[n]);
for (const n of doc.nodes) {
  if (n.children) throw new Error('Expected a flat list of nodes');
  n.mesh = meshes[n.mesh];
}
for (const image of doc.images)
  image.bufferView = bufferViews[image.bufferView];
for (const { primitives } of doc.meshes)
  for (const primitive of primitives) {
    primitive.material = materials[primitive.material];
    primitive.indices = accessors[primitive.indices];
    for (const name of Object.keys(primitive.attributes))
      primitive.attributes[name] = accessors[primitive.attributes[name]];
    const extension = primitive.extensions.KHR_draco_mesh_compression;
    extension.bufferView = bufferViews[extension.bufferView];
  }
if (doc.accessors.some((accessor) => accessor.bufferView !== undefined))
  throw new Error('Expected every accessor to be Draco-compressed');

let offset = 0;
const parts = views.map((bytes, index) => {
  Object.assign(doc.bufferViews[index], {
    byteOffset: offset,
    byteLength: bytes.length,
  });
  const padded = Buffer.concat([
    bytes,
    Buffer.alloc((4 - (bytes.length % 4)) % 4),
  ]);
  offset += padded.length;
  return padded;
});
doc.buffers[0].byteLength = offset;
const json = Buffer.from(JSON.stringify(doc));
const text = Buffer.concat([
  json,
  Buffer.alloc((4 - (json.length % 4)) % 4, 32),
]);
const head = Buffer.alloc(20);
head.write('glTF', 0);
head.writeUInt32LE(2, 4);
head.writeUInt32LE(28 + text.length + offset, 8);
head.writeUInt32LE(text.length, 12);
head.write('JSON', 16);
const chunk = Buffer.alloc(8);
chunk.writeUInt32LE(offset, 0);
chunk.write('BIN\0', 4);
const out = Buffer.concat([head, text, chunk, ...parts]);
await writeFile(path('public/models/dreamliner-787-9.glb'), out);
console.log(`dreamliner-787-9.glb: ${source.length} -> ${out.length} bytes`);
