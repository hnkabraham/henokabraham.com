// Makes a Draco model smaller without changing what it decodes to.
//
// Each mesh is encoded again on the grid it was first quantised to, so every
// position, normal, colour and texture coordinate comes back on the same step
// of it, and the smallest result is kept. Two things make it smaller:
// corners that share a value are merged before encoding, and texture
// coordinates may be declared generic. Draco predicts a texture coordinate as
// if the surface were unwrapped, which costs 13 bits a corner on the park's
// houses, where nearly every one is 0 or 1. Loaders find an attribute by its
// id, not its type.
//
// Nothing is written unless every triangle, with all its corners' values, is
// in both files: normals the same to the bit, the rest on the same step. Blended materials are left as they were: the order of
// their triangles shows.
//
// Usage: node scripts/repack-draco.mjs <model.glb> [...]
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import draco from 'draco3dgltf';

const D = await draco.createDecoderModule();
const E = await draco.createEncoderModule();
const DRACO = 'KHR_draco_mesh_compression';

function open(bytes, transformed = true) {
  const decoder = new D.Decoder();
  if (!transformed)
    for (const type of [D.POSITION, D.NORMAL, D.TEX_COORD, D.COLOR, D.GENERIC])
      decoder.SkipAttributeTransform(type);
  const buffer = new D.DecoderBuffer();
  buffer.Init(new Int8Array(bytes), bytes.length);
  const mesh = new D.Mesh();
  if (!decoder.DecodeBufferToMesh(buffer, mesh).ok())
    throw new Error('Not a Draco mesh');
  return { decoder, mesh };
}

/** The grid an attribute was quantised to, if it was. */
function grid({ decoder, mesh }, id, size) {
  const attribute = decoder.GetAttributeByUniqueId(mesh, id);
  const box = new D.AttributeQuantizationTransform();
  if (box.InitFromAttribute(attribute))
    return {
      bits: box.quantization_bits(),
      origin: Array.from({ length: size }, (_, i) => box.min_value(i)),
      range: box.range(),
    };
  const sphere = new D.AttributeOctahedronTransform();
  return sphere.InitFromAttribute(attribute)
    ? { bits: sphere.quantization_bits() }
    : {};
}

function decode(bytes, ids) {
  const model = open(bytes);
  const raw = open(bytes, false);
  const { decoder, mesh } = model;
  const attributes = Object.entries(ids).map(([name, id]) => {
    const attribute = decoder.GetAttributeByUniqueId(mesh, id);
    const values = new D.DracoFloat32Array();
    decoder.GetAttributeFloatForAllPoints(mesh, attribute, values);
    const size = attribute.num_components();
    return {
      name,
      size,
      type: attribute.data_type(),
      ...grid(raw, id, size),
      values: Float32Array.from({ length: values.size() }, (_, i) =>
        values.GetValue(i),
      ),
    };
  });
  const faces = new Uint32Array(mesh.num_faces() * 3);
  const corner = new D.DracoInt32Array();
  for (let i = 0; i < mesh.num_faces(); i++) {
    decoder.GetFaceFromMesh(mesh, i, corner);
    for (let c = 0; c < 3; c++) faces[i * 3 + c] = corner.GetValue(c);
  }
  return { faces, points: mesh.num_points(), attributes };
}

function encode({ faces, points, attributes }, genericUV) {
  const builder = new E.MeshBuilder();
  const mesh = new E.Mesh();
  builder.AddFacesToMesh(mesh, faces.length / 3, faces);
  const kinds = {
    POSITION: E.POSITION,
    NORMAL: E.NORMAL,
    TEXCOORD_0: genericUV ? E.GENERIC : E.TEX_COORD,
    COLOR_0: E.COLOR,
  };
  const ids = {};
  for (const { name, size, type, values } of attributes) {
    const kind = kinds[name] ?? E.GENERIC;
    if (type === D.DT_UINT8)
      ids[name] = builder.AddUInt8Attribute(
        mesh,
        kind,
        points,
        size,
        Uint8Array.from(values, Math.round),
      );
    else if (type === D.DT_UINT16)
      ids[name] = builder.AddUInt16Attribute(
        mesh,
        kind,
        points,
        size,
        Uint16Array.from(values, Math.round),
      );
    else if (type === D.DT_FLOAT32)
      ids[name] = builder.AddFloatAttributeToMesh(
        mesh,
        kind,
        points,
        size,
        values,
      );
    else throw new Error(`Unexpected data type in ${name}`);
  }
  const encoder = new E.ExpertEncoder(mesh);
  encoder.SetEncodingMethod(E.MESH_EDGEBREAKER_ENCODING);
  encoder.SetSpeedOptions(0, 0);
  for (const { name, size, bits, origin, range } of attributes)
    if (origin)
      encoder.SetAttributeExplicitQuantization(
        ids[name],
        bits,
        size,
        origin,
        range,
      );
    else if (bits) encoder.SetAttributeQuantization(ids[name], bits);
  const out = new E.DracoInt8Array();
  const length = encoder.EncodeToDracoBuffer(true, out);
  return {
    ids,
    bytes: Buffer.from(
      Int8Array.from({ length }, (_, i) => out.GetValue(i)).buffer,
    ),
  };
}

/**
 * Every triangle with its corners' values, in no order but winding. Values on
 * a grid are given as steps of `like`'s, the model it is compared with.
 */
function surface({ faces, attributes }, like) {
  const sorted = [...attributes].sort((a, b) => (a.name < b.name ? -1 : 1));
  const corner = (v) =>
    sorted
      .map(({ name, size, values }) => {
        const { origin, range, bits } = like.attributes.find(
          (attribute) => attribute.name === name,
        );
        return Array.from({ length: size }, (_, i) => {
          const value = values[v * size + i];
          // −0 and 0 are the same place.
          if (!origin) return value + 0;
          const step = ((value - origin[i]) / range) * (2 ** bits - 1);
          const nearest = Math.round(step);
          // A 32-bit float's own rounding, far from the origin, is some 3%
          // of a step.
          if (Math.abs(step - nearest) > 0.25)
            throw new Error(`${name} is off its grid`);
          return nearest + 0;
        });
      })
      .join('|');
  const triangles = [];
  for (let i = 0; i < faces.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((n) => corner(faces[i + n]));
    triangles.push([a + b + c, b + c + a, c + a + b].sort()[0]);
  }
  return createHash('sha256').update(triangles.sort().join('\n')).digest('hex');
}

async function repack(file) {
  const source = await readFile(file);
  const jsonLength = source.readUInt32LE(12);
  const doc = JSON.parse(source.toString('utf8', 20, 20 + jsonLength));
  const binary = source.subarray(28 + jsonLength);
  const views = doc.bufferViews.map(({ byteOffset = 0, byteLength }) =>
    binary.subarray(byteOffset, byteOffset + byteLength),
  );
  const uses = new Map();
  for (const { primitives } of doc.meshes)
    for (const { extensions } of primitives) {
      const view = extensions?.[DRACO]?.bufferView;
      if (view !== undefined) uses.set(view, (uses.get(view) ?? 0) + 1);
    }
  let before = 0;
  let after = 0;
  for (const { primitives } of doc.meshes)
    for (const primitive of primitives) {
      const extension = primitive.extensions?.[DRACO];
      if (!extension || uses.get(extension.bufferView) > 1) continue;
      if (doc.materials[primitive.material]?.alphaMode === 'BLEND') continue;
      const was = views[extension.bufferView];
      const mesh = decode(was, extension.attributes);
      const same = surface(mesh, mesh);
      let best = { bytes: was };
      for (const genericUV of [false, true]) {
        const next = encode(mesh, genericUV);
        if (!next.bytes.length || next.bytes.length >= best.bytes.length)
          continue;
        const back = decode(next.bytes, next.ids);
        if (surface(back, mesh) === same)
          best = { ...next, points: back.points };
      }
      before += was.length;
      after += best.bytes.length;
      if (!best.ids) continue;
      views[extension.bufferView] = best.bytes;
      extension.attributes = best.ids;
      for (const accessor of Object.values(primitive.attributes))
        doc.accessors[accessor].count = best.points;
    }
  let offset = 0;
  const parts = views.map((bytes, index) => {
    doc.bufferViews[index].byteOffset = offset;
    doc.bufferViews[index].byteLength = bytes.length;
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
    Buffer.alloc((4 - (json.length % 4)) % 4, ' '),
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
  if (out.length < source.length) await writeFile(file, out);
  console.log(
    `${file}: ${source.length.toLocaleString()} -> ${Math.min(out.length, source.length).toLocaleString()} bytes (geometry ${before.toLocaleString()} -> ${after.toLocaleString()})`,
  );
}

const files = process.argv.slice(2);
if (!files.length)
  throw new Error('Usage: node scripts/repack-draco.mjs <model.glb> [...]');
for (const file of files) await repack(file);
