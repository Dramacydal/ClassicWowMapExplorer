import { arr, firstTrackValue, keyList, standSequence, trackKeys, type Keys, type UvMotion } from './m2Tracks';
/** Blending modes shared by M2 and WMO materials. */
export const Blend = {
	Opaque: 0,
	AlphaKey: 1,
	Alpha: 2,
	NoAlphaAdd: 3,
	Add: 4,
	Mod: 5,
	Mod2x: 6,
	BlendAdd: 7,
} as const;

export const M2_MATERIAL_UNLIT = 0x1;
export const M2_MATERIAL_UNFOGGED = 0x2;
export const M2_MATERIAL_TWO_SIDED = 0x4;
export const M2_MATERIAL_NO_DEPTH_WRITE = 0x10;

const TEXTURE_WRAP_X = 0x1;
const TEXTURE_WRAP_Y = 0x2;

export interface M2Texture {
	/** 0 = hard-coded file; other types are filled in at runtime (skins, capes, ...). */
	type: number;
	fdid: number;
	wrapX: boolean;
	wrapY: boolean;
}

export interface M2File {
	version: number;
	/** The whole file and the offset of its MD20 header, for reading animation tracks. */
	bytes: Uint8Array;
	md20: number;
	/** 48-byte vertex records. */
	vertices: Uint8Array;
	vertexCount: number;
	textures: M2Texture[];
	materials: { flags: number; blend: number }[];
	textureCombos: number[];
	/** Static opacity per transparency slot (first key of the first animation), 0-1. */
	transparency: number[];
	/** Static colour alpha per colour slot, 0-1. */
	colorAlpha: number[];
	/** Static colour per colour slot (RGB 0-1). */
	colorRgb: [number, number, number][];
	/** Where those three change with time (as transparency, colorAlpha and colorRgb are indexed). */
	transparencyKeys: (Keys | undefined)[];
	colorAlphaKeys: (Keys | undefined)[];
	colorRgbKeys: (Keys | undefined)[];
	/** Per texture-transform combo: steady UV scroll in texture units per second (scrolling fire, water). */
	uvScroll: ([number, number] | null)[];
	/** Where a combo's transform is more than a steady scroll (uvScroll is then null). */
	uvMotion: (UvMotion | undefined)[];
	skinFdids: number[];
	/** Sequences kept in .anim files of their own (AFID): AnimationData ID, variation, file. */
	animFiles: { id: number; sub: number; fdid: number }[];
	/** The .skel file holding the bones and sequences (SKID), or 0 when the model has its own. */
	skelFdid: number;
	bounds: { min: [number, number, number]; max: [number, number, number]; radius: number };
	/** The simple mesh the game collides with (tree trunks, rocks, logs), in model space; empty for grass and the like. */
	collision: { positions: Float32Array; indices: Uint16Array };
}

export interface M2Batch {
	/** Geoset ID of the batch's submesh (group * 100 + variant). */
	geoset: number;
	indexStart: number;
	indexCount: number;
	materialIndex: number;
	textureComboIndex: number;
	textureCount: number;
	/** Names the batch's shaders (see m2Shaders). */
	shaderId: number;
	transparencyIndex: number;
	/** Index into textureTransformCombos, or 0xffff for none. */
	uvAnimationIndex: number;
	colorIndex: number;
	priorityPlane: number;
	flags: number;
}

export interface M2Skin {
	/** Skin vertex -> model vertex. */
	vertexLookup: Uint16Array;
	/** Triangles, indexing vertexLookup. */
	indices: Uint16Array;
	batches: M2Batch[];
}

const decoder = new TextDecoder();

/**
 * Parses a chunked (MD21) M2 model: static geometry, textures and materials, and of the animation how each batch's
 * opacity, colour and texture coordinates go over the Stand sequence (bones are m2Pose's).
 */
export function parseM2(bytes: Uint8Array): M2File {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let md20 = -1;
	let skinFdids: number[] = [];
	let textureFdids: number[] = [];
	let animFiles: M2File['animFiles'] = [];
	let skelFdid = 0;
	for (let p = 0; p + 8 <= bytes.length;) {
		const id = decoder.decode(bytes.subarray(p, p + 4));
		const size = view.getUint32(p + 4, true);
		const data = p + 8;
		if (id === 'MD21') md20 = data;
		else if (id === 'SFID') skinFdids = Array.from({ length: size / 4 }, (_, i) => view.getUint32(data + i * 4, true));
		else if (id === 'AFID') {
			animFiles = Array.from({ length: size / 8 }, (_, i) => ({
				id: view.getUint16(data + i * 8, true),
				sub: view.getUint16(data + i * 8 + 2, true),
				fdid: view.getUint32(data + i * 8 + 4, true),
			})).filter((a) => a.fdid);
		} else if (id === 'TXID') textureFdids = Array.from({ length: size / 4 }, (_, i) => view.getUint32(data + i * 4, true));
		else if (id === 'SKID' && size >= 4) skelFdid = view.getUint32(data, true);
		p = data + size;
	}
	if (md20 < 0) {
		if (decoder.decode(bytes.subarray(0, 4)) !== 'MD20') throw new Error('Not an M2 model');
		md20 = 0;
	}
	const b = md20;
	const version = view.getUint32(b + 4, true);
	const vertices = arr(view, b, 0x3c);
	const skinCount = view.getUint32(b + 0x44, true);
	const colors = arr(view, b, 0x48);
	const textures = arr(view, b, 0x50);
	const weights = arr(view, b, 0x58);
	const materials = arr(view, b, 0x70);
	const textureCombos = arr(view, b, 0x80);
	const weightCombos = arr(view, b, 0x90);
	const f = (o: number) => view.getFloat32(b + o, true);

	const texList: M2Texture[] = [];
	for (let i = 0; i < textures.count; i++) {
		const o = b + textures.offset + i * 16;
		const flags = view.getUint32(o + 4, true);
		texList.push({ type: view.getUint32(o, true), fdid: textureFdids[i] ?? 0, wrapX: !!(flags & TEXTURE_WRAP_X), wrapY: !!(flags & TEXTURE_WRAP_Y) });
	}
	const matList = Array.from({ length: materials.count }, (_, i) => ({
		flags: view.getUint16(b + materials.offset + i * 4, true),
		blend: view.getUint16(b + materials.offset + i * 4 + 2, true),
	}));
	const stand = standSequence(view, b);
	const combos = Array.from({ length: textureCombos.count }, (_, i) => view.getUint16(b + textureCombos.offset + i * 2, true));

	// Texture weights: M2Track<fixed16> (20 bytes each), looked up through the weight combos.
	const weightValues = Array.from({ length: weights.count }, (_, i) =>
		firstTrackValue(view, b, weights.offset + i * 20, stand, (at) => view.getInt16(at, true) / 32767) ?? 1);
	const transparency = Array.from({ length: weightCombos.count }, (_, i) => weightValues[view.getUint16(b + weightCombos.offset + i * 2, true)] ?? 1);
	const fixed = (at: number) => [view.getInt16(at, true) / 32767];
	const weightKeys = Array.from({ length: weights.count }, (_, i) => trackKeys(view, b, weights.offset + i * 20, stand, 2, 1, fixed));
	const transparencyKeys = Array.from({ length: weightCombos.count }, (_, i) => weightKeys[view.getUint16(b + weightCombos.offset + i * 2, true)]);
	const colorAlphaKeys = Array.from({ length: colors.count }, (_, i) => trackKeys(view, b, colors.offset + i * 40 + 20, stand, 2, 1, fixed));
	const colorRgbKeys = Array.from({ length: colors.count }, (_, i) =>
		trackKeys(view, b, colors.offset + i * 40, stand, 12, 3, (at) => [0, 4, 8].map((c) => view.getFloat32(at + c, true))));
	// Texture transforms (60 bytes: translation, rotation, scale tracks), looked up through the combos.
	// Only steady scrolling is kept: the translation's change from first to last key, per second.
	const transforms = arr(view, b, 0x60);
	const transformCombos = arr(view, b, 0x98);
	const scrollOf = (i: number): [number, number] | null => {
		if (i >= transforms.count) return null;
		const track = b + transforms.offset + i * 60;
		const times = arr(view, b, track - b + 4);
		const values = arr(view, b, track - b + 12);
		if (!times.count || !values.count) return null;
		const list = keyList(view, b, track - b, stand, Math.min(times.count, values.count)) * 8;
		const t = arr(view, b, times.offset + list);
		const v = arr(view, b, values.offset + list);
		const n = Math.min(t.count, v.count);
		if (n < 2) return null;
		const t0 = view.getUint32(b + t.offset, true), t1 = view.getUint32(b + t.offset + (n - 1) * 4, true);
		if (t1 <= t0) return null;
		const x = (k: number) => view.getFloat32(b + v.offset + k * 12, true);
		const y = (k: number) => view.getFloat32(b + v.offset + k * 12 + 4, true);
		const perSecond = 1000 / (t1 - t0);
		return [(x(n - 1) - x(0)) * perSecond, (y(n - 1) - y(0)) * perSecond];
	};
	const floats = (count: number) => (at: number) => Array.from({ length: count }, (_, c) => view.getFloat32(at + c * 4, true));
	/** A transform a steady scroll can't stand for: it turns, stretches, or moves other than by whole textures at a steady rate. */
	const motionOf = (i: number): UvMotion | undefined => {
		if (i >= transforms.count) return undefined;
		const track = transforms.offset + i * 60;
		const move = trackKeys(view, b, track, stand, 12, 3, floats(3), [0, 0, 0]);
		const turn = trackKeys(view, b, track + 20, stand, 16, 4, floats(4), [0, 0, 0, 1]);
		const size = trackKeys(view, b, track + 40, stand, 12, 3, floats(3), [1, 1, 1]);
		const steady = !move || (move.times.length === 2 && !move.step && move.times[0] === 0 && Math.abs(move.times[1] - move.duration) < 0.05
			&& [0, 1].every((c) => Math.abs(move.values[3 + c] - move.values[c] - Math.round(move.values[3 + c] - move.values[c])) < 0.02));
		return turn || size || !steady ? { move, turn, size } : undefined;
	};
	const uvMotion = Array.from({ length: transformCombos.count }, (_, i) => motionOf(view.getUint16(b + transformCombos.offset + i * 2, true)));
	const uvScroll = Array.from({ length: transformCombos.count }, (_, i) => (uvMotion[i] ? null : scrollOf(view.getUint16(b + transformCombos.offset + i * 2, true))));

	// Collision: triangles (uint16 vertex indices) over vertices of their own, after the collision bounds.
	const collisionIndices = arr(view, b, 0xd8);
	const collisionVertices = arr(view, b, 0xe0);
	const indicesFit = collisionIndices.offset + collisionIndices.count * 2 <= bytes.length - b;
	const verticesFit = collisionVertices.offset + collisionVertices.count * 12 <= bytes.length - b;
	const collision = indicesFit && verticesFit && collisionIndices.count >= 3 && collisionVertices.count >= 3
		? {
			positions: Float32Array.from({ length: collisionVertices.count * 3 }, (_, i) => view.getFloat32(b + collisionVertices.offset + i * 4, true)),
			indices: Uint16Array.from({ length: collisionIndices.count - (collisionIndices.count % 3) }, (_, i) => view.getUint16(b + collisionIndices.offset + i * 2, true)),
		}
		: { positions: new Float32Array(0), indices: new Uint16Array(0) };

	// Colours: M2Color = color track (vec3) + alpha track (fixed16), 40 bytes.
	const colorAlpha = Array.from({ length: colors.count }, (_, i) =>
		firstTrackValue(view, b, colors.offset + i * 40 + 20, stand, (at) => view.getInt16(at, true) / 32767) ?? 1);
	// A colour with lists for several sequences and no key in Stand's is black to the client (MoP Classic), not white, so
	// an additive layer keyed only for another sequence stays unseen. Not where sequence 0 stands in for a Stand not here.
	const seqs = arr(view, b, 0x1c);
	const atStand = stand < seqs.count && view.getUint16(b + seqs.offset + stand * 64, true) === 0;
	const unkeyed = (track: number) => {
		const values = arr(view, b, track + 12);
		return atStand && values.count > 1 && arr(view, b, values.offset + keyList(view, b, track, stand, values.count) * 8).count === 0;
	};
	const colorRgb = Array.from({ length: colors.count }, (_, i): [number, number, number] => {
		if (unkeyed(colors.offset + i * 40)) return [0, 0, 0];
		const channel = (c: number) => firstTrackValue(view, b, colors.offset + i * 40, stand, (at) => view.getFloat32(at + c * 4, true)) ?? 1;
		return [channel(0), channel(1), channel(2)];
	});

	return {
		version,
		bytes,
		md20: b,
		vertices: bytes.subarray(b + vertices.offset, b + vertices.offset + vertices.count * 48),
		vertexCount: vertices.count,
		textures: texList,
		materials: matList,
		textureCombos: combos,
		transparency,
		colorAlpha,
		colorRgb,
		transparencyKeys,
		colorAlphaKeys,
		colorRgbKeys,
		uvScroll,
		uvMotion,
		skinFdids: skinFdids.slice(0, Math.max(1, skinCount)),
		animFiles,
		skelFdid,
		bounds: { min: [f(0xa0), f(0xa4), f(0xa8)], max: [f(0xac), f(0xb0), f(0xb4)], radius: f(0xb8) },
		collision,
	};
}

export function parseSkin(bytes: Uint8Array): M2Skin {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	if (decoder.decode(bytes.subarray(0, 4)) !== 'SKIN') throw new Error('Not an M2 skin');
	const vertices = arr(view, 0, 0x04);
	const indices = arr(view, 0, 0x0c);
	const submeshes = arr(view, 0, 0x1c);
	const batches = arr(view, 0, 0x24);
	const u16s = (a: { count: number; offset: number }) => {
		const out = new Uint16Array(a.count);
		for (let i = 0; i < a.count; i++) out[i] = view.getUint16(a.offset + i * 2, true);
		return out;
	};
	const sections = Array.from({ length: submeshes.count }, (_, i) => {
		const o = submeshes.offset + i * 48;
		const level = view.getUint16(o + 2, true);
		return { geoset: view.getUint16(o, true), indexStart: view.getUint16(o + 8, true) + (level << 16), indexCount: view.getUint16(o + 10, true) };
	});
	const batchList: M2Batch[] = [];
	for (let i = 0; i < batches.count; i++) {
		const o = batches.offset + i * 24;
		const section = sections[view.getUint16(o + 4, true)];
		if (!section) continue;
		batchList.push({
			geoset: section.geoset,
			flags: view.getUint8(o),
			priorityPlane: view.getInt8(o + 1),
			indexStart: section.indexStart,
			indexCount: section.indexCount,
			shaderId: view.getUint16(o + 2, true),
			colorIndex: view.getInt16(o + 8, true),
			materialIndex: view.getUint16(o + 10, true),
			textureCount: view.getUint16(o + 14, true),
			textureComboIndex: view.getUint16(o + 16, true),
			transparencyIndex: view.getUint16(o + 20, true),
			uvAnimationIndex: view.getUint16(o + 22, true),
		});
	}
	return { vertexLookup: u16s(vertices), indices: u16s(indices), batches: batchList };
}
