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

/** How a batch's second texture is added to the first, by its alpha. */
export interface AddedTexture {
	/** Scaled by the batch's second transparency weight (the Wgt shaders). */
	weighted: boolean;
	/** Mapped onto the model as a reflection (a sphere map of the view) instead of by the model's coordinates: the shine of metal. */
	environment: boolean;
	/** On the model's second texture coordinates (Diffuse_T1_T2). */
	secondCoordinates?: true;
	/** Hidden where the first texture is opaque, by its alpha (the _Alpha ones: the shine only shows through where the cloth is see-through). */
	hiddenByFirst: boolean;
	/** How it is drawn over the first: Add, or Mod and Mod2x, which shade the first by it (the metal of a doorknob, the shine of an armour plate). */
	blend: typeof Blend.Add | typeof Blend.Mod | typeof Blend.Mod2x;
	/** Added whole, not by its alpha. */
	whole?: true;
	/** The surface's own alpha also takes the second's: as it is, or weighed by how bright the second is. */
	alphaSum?: 'plain' | 'byColour';
}

/** The entries of the game's shader table (https://wowdev.wiki/M2/.skin) that lay the second texture over the first, as a glow, a shine or a shading. */
const ADDING_ENTRIES: Record<number, AddedTexture> = {
	// Combiners_Opaque_AddAlpha and Combiners_Mod_AddAlpha: the glow of a mushroom's cap.
	5: { weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add },
	6: { weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add },
	// Combiners_Opaque_AddAlpha_Wgt and Combiners_Mod_AddAlpha_Wgt.
	10: { weighted: true, environment: false, hiddenByFirst: false, blend: Blend.Add },
	14: { weighted: true, environment: false, hiddenByFirst: false, blend: Blend.Add },
	// Opaque_AddAlpha_Wgt on the second coordinates.
	15: { weighted: true, environment: false, hiddenByFirst: false, blend: Blend.Add, secondCoordinates: true },
	// The same adds on the sphere map (VS_Diffuse_T1_Env): Opaque_AddAlpha, Opaque_AddAlpha_Alpha, Mod_AddAlpha,
	// Mod_AddAlpha_Alpha, Mod_Add_Alpha and Mod_AddAlpha_Wgt. The _Alpha ones hide the sheen where the first
	// texture is opaque, and Mod_Add_Alpha adds the second whole rather than by its alpha.
	1: { weighted: false, environment: true, hiddenByFirst: false, blend: Blend.Add },
	2: { weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Add },
	4: { weighted: false, environment: true, hiddenByFirst: false, blend: Blend.Add },
	7: { weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Add, alphaSum: 'byColour' },
	11: { weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Add, whole: true, alphaSum: 'plain' },
	13: { weighted: true, environment: true, hiddenByFirst: false, blend: Blend.Add },
	// Opaque_Mod2xNA_Alpha and Opaque_ModNA_Alpha: not added but shading the first texture, where it is see-through
	// (the first texture's alpha says how much of it is metal): by the second doubled, or by the second.
	0: { weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Mod2x },
	12: { weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Mod },
};

/**
 * Whether a batch's second texture is added to the first, as a glow or a shine, and how; null when it isn't.
 * Clients that keep two layers in one batch (the 3.x ones have a batch for each) name the shader by an
 * entry of the table (0x8000 and its number) or, as the older ones did and some models still have, by bits:
 * 0x80 and 0x8 put the first and the second texture on the model as a reflection, 0x4000 on the second coordinates,
 * 0x70 make it the Mod family and the low three bits choose how: 3 and 7 add. The Mod ones (Mod_Add, Mod_AddNA) add the
 * second texture whole but give the batch the alpha of both textures together, so it is as transparent as they are
 * (a flame's sheet is see-through where the flame is not), which added by the second texture's alpha comes close to.
 */
export function addedSecondTexture(shaderId: number, textureCount: number): AddedTexture | null {
	if (textureCount !== 2) return null;
	if (shaderId & 0x8000) return ADDING_ENTRIES[shaderId & 0x7fff] ?? null;
	// A reflected first texture with a second on the coordinates isn't drawn; two reflections are.
	if (shaderId & 0x80 && !(shaderId & 0x8)) return null;
	const how = shaderId & 7;
	if (how !== 3 && how !== 7) return null;
	// Combiners_Opaque_AddAlpha, or Combiners_Mod_Add and Combiners_Mod_AddNA.
	const environment = !!(shaderId & 0x8);
	return {
		weighted: false, environment, hiddenByFirst: false, blend: Blend.Add,
		// The Mod family's adds take the second whole, Opaque_AddAlpha by its alpha (the client's combiners_uber).
		...(shaderId & 0x70 && { whole: true as const }),
		...(!environment && shaderId & 0x4000 && { secondCoordinates: true as const }),
	};
}

/**
 * How a batch's second texture is multiplied into the first, on the model's second texture coordinates or as a
 * reflection, or on the first (the vertex shaders Diffuse_T1_T2, T1_Env and T1_T1), or null when it isn't.
 */
export interface MultipliedTexture {
	/** The product is doubled (Mod2x). */
	double: boolean;
	/** Whose alpha the batch takes: both textures' multiplied, only the first's or the second's, or neither. */
	alpha: 'both' | 'first' | 'second' | 'none';
	/** Faded where the surface is seen edge-on (the vertex shader Diffuse_EdgeFade_T1_T2): beams and vortices. */
	edgeFade?: true;
	/** The second texture lies on the model as a reflection of the view (Diffuse_T1_Env), not by its coordinates. */
	environment?: true;
	/** The first texture lies on the model as a reflection (Diffuse_Env_T1). */
	firstReflected?: true;
	/** The second texture lies on the model's first coordinates (Diffuse_T1_T1 and Env_T1). */
	firstCoordinates?: true;
	/** Not a product: the second covers the first by its alpha. */
	over?: true;
}

/**
 * Combiners_Mod_Mod (0x4011) and Mod_Mod2x (0x4014) multiply colour and alpha of both, so the batch is cut out by the
 * two together (a nest's sticks over its rock). Combiners_Opaque_Mod (0x4001) multiplies the colours and takes the
 * second's alpha; Opaque_Mod2xNA (0x4006) doubles the colours' product and takes neither, Mod_Mod2xNA (0x4016) doubles
 * it and takes the first's.
 */
export function multipliedSecondTexture(shaderId: number, textureCount: number): MultipliedTexture | null {
	// The bit form names two combiners however many textures there are (wowdev.wiki's M2GetPixelShaderID); the table's entries have two here.
	if (textureCount < 2 || (shaderId & 0x8000 && textureCount !== 2)) return null;
	// The entries 21, Mod_Mod, and 33, Mod_Mod2x, of the game's table, both over Diffuse_EdgeFade_T1_T2.
	if (shaderId & 0x8000) {
		const entry = shaderId & 0x7fff;
		// Opaque_Alpha over Diffuse_T1_T1: the second laid over the first by its own alpha.
		if (entry === 23) return { double: false, alpha: 'none', firstCoordinates: true, over: true };
		return entry === 21 || entry === 33 ? { double: entry === 33, alpha: 'both', edgeFade: true } : null;
	}
	const combined = combiner(shaderId);
	if (!combined) return null;
	// Diffuse_Env_T1: the first texture is the reflection, the second on the first coordinates; Env_Env: both are.
	if (shaderId & 0x80) return shaderId & 0x8 ? { ...combined, firstReflected: true, environment: true } : { ...combined, firstReflected: true, firstCoordinates: true };
	if (shaderId & 0x8) return { ...combined, environment: true };
	return shaderId & 0x4000 ? combined : { ...combined, firstCoordinates: true };
}

/** The pixel shader of an older form of the id, of those that multiply: the low three bits, and 0x70 for the Mod family. */
function combiner(shaderId: number): MultipliedTexture | null {
	const how = shaderId & 7;
	if (!(shaderId & 0x70)) {
		// 6 is Opaque_Mod2xNA; 1, 2 and 5 are Opaque_Mod.
		if (how === 6) return { double: true, alpha: 'none' };
		// Opaque_Mod2x doubles the second's alpha too.
		if (how === 4) return { double: true, alpha: 'second' };
		// 0 is Opaque_Opaque; an id of 0 whole is the 3.x files', which name no shader.
		if (how === 0) return shaderId ? { double: false, alpha: 'none' } : null;
		return how === 1 || how === 2 || how === 5 ? { double: false, alpha: 'second' } : null;
	}
	// 0 is Mod_Opaque; 3 and 7 are the Add ones, 4 Mod_Mod2x, 6 Mod_Mod2xNA.
	if (how === 0) return { double: false, alpha: 'first' };
	if (how === 3 || how === 7) return null;
	if (how === 6) return { double: true, alpha: 'first' };
	return { double: how === 4, alpha: 'both' };
}

/**
 * The entries of the game's shader table that lay the second texture on the model as a reflection and weigh the layers
 * by the textures' alphas, taking none as the batch's own: 3 (Opaque_Mod2xNA_Alpha_Add), 8 (Opaque_Alpha_Alpha),
 * 9 (Opaque_Mod2xNA_Alpha_3s), 17 (Opaque_Mod2xNA_Alpha_UnshAlpha) and 20 (Opaque_Mod2xNA_Alpha_Alpha): luggage,
 * crates and tents.
 */
export type ReflectedEntry = 3 | 8 | 9 | 16 | 17 | 20;

export function reflectedEntry(shaderId: number, textureCount: number): ReflectedEntry | null {
	if (!(shaderId & 0x8000)) return null;
	const entry = shaderId & 0x7fff;
	// 16 is Opaque_Mod_Add_Wgt: the first texture over a reflection by the reflection's alpha, and added unlit by its own.
	if (entry === 8 || entry === 16) return textureCount === 2 ? entry : null;
	return (entry === 3 || entry === 9 || entry === 17 || entry === 20) && textureCount === 3 ? entry : null;
}

/**
 * The entries 18 and 22 of the game's shader table, Mod_Dual_Crossfade (three textures) and Mod_Masked_Dual_Crossfade
 * (a fourth, on the second coordinates, whose alpha scales the result's): the first texture crossfaded into the second
 * and then into the third by the batch's second and third transparency weights (a whirlpool's water, a sky's clouds).
 */
export function crossfadeEntry(shaderId: number, textureCount: number): 'plain' | 'masked' | null {
	if (shaderId === 0x8012 && textureCount === 3) return 'plain';
	return shaderId === 0x8016 && textureCount === 4 ? 'masked' : null;
}

/**
 * Combiners_Mod_Depth (entries 19 and 25, the second on the sphere map) and Combiners_Mod (entry 34) over Diffuse_EdgeFade_T1: one texture, whose
 * alpha is weakened the more edge-on the surface is seen, so that a cloud of many overlapping blobs melts into one
 * (the clouds of the Maelstrom, the light columns of Warsong Gulch's flags). Taken from the client's vertex shader and how wow.export draws it.
 */
export function edgeFadedEntry(shaderId: number, textureCount: number): boolean {
	return textureCount === 1 && (shaderId === 0x8013 || shaderId === 0x8019 || shaderId === 0x8022);
}

/** The value of a texture coordinate lookup that maps the texture onto the model as a reflection. */
const COORD_ENVIRONMENT = 0xffff;

/**
 * Whether a batch of one texture, as the 3.x clients have it (a layer of its own), is mapped as a reflection:
 * by its texture coordinate lookup, or by the bit of an older shader id.
 */
export function environmentLayer(batch: Pick<M2Batch, 'shaderId' | 'textureCount' | 'coordComboIndex'>, coordCombos: number[]): boolean {
	if (batch.textureCount !== 1 || batch.shaderId & 0x8000) return false;
	return !!(batch.shaderId & 0x80) || coordCombos[batch.coordComboIndex] === COORD_ENVIRONMENT;
}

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
	/** Per batch layer, how its texture is mapped: 0 the first coordinates, 1 the second, 0xffff a reflection. */
	coordCombos: number[];
	/** Static opacity per transparency slot (first key of the first animation), 0-1. */
	transparency: number[];
	/** Static colour alpha per colour slot, 0-1. */
	colorAlpha: number[];
	/** Static colour per colour slot, sRGB 0-1: what the batch's textures are multiplied by. */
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
	/** The first of textureCount texture lookups (and of as many transparency and UV animation lookups) the batch layers. */
	textureComboIndex: number;
	/** The first of textureCount texture coordinate lookups, see M2File.coordCombos. */
	coordComboIndex: number;
	textureCount: number;
	/** The batch's shader: 0 in the 3.x clients, where it is worked out from the rest; from Cataclysm on, 0x8000 and the number of one in the game's table. */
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

function arr(view: DataView, base: number, at: number): { count: number; offset: number } {
	return { count: view.getUint32(base + at, true), offset: view.getUint32(base + at + 4, true) };
}

const SEQUENCE_SIZE = 64;
/** Sequence flags: its keys are in this file, and it stands for another (the uint16 at 60). */
const SEQUENCE_EMBEDDED = 0x20;
const SEQUENCE_ALIAS = 0x40;

/**
 * The sequence a placed model plays, Stand (AnimationData 0), whose keys say how its layers look and move: not always
 * the first, a door's being its opening. The first when the model lists none here or keeps Stand's keys elsewhere.
 */
function standSequence(view: DataView, base: number): number {
	const seqs = arr(view, base, 0x1c);
	const at = (i: number) => base + seqs.offset + i * SEQUENCE_SIZE;
	for (let i = 0; i < seqs.count; i++) {
		if (view.getUint16(at(i), true) !== 0 || view.getUint16(at(i) + 2, true) !== 0) continue;
		let seq = i;
		for (let hops = 0; hops < 8 && view.getUint32(at(seq) + 12, true) & SEQUENCE_ALIAS; hops++) {
			const next = view.getUint16(at(seq) + 60, true);
			if (next >= seqs.count) break;
			seq = next;
		}
		return view.getUint32(at(seq) + 12, true) & SEQUENCE_EMBEDDED ? seq : 0;
	}
	return 0;
}

/** Which of a track's lists of keys plays in the sequence: a track on a global sequence has the one. */
function keyList(view: DataView, base: number, track: number, sequence: number, lists: number): number {
	return view.getInt16(base + track + 2, true) >= 0 || sequence >= lists ? 0 : sequence;
}

/** Reads an M2Track's first value in the sequence, or null if it has none there. */
function firstTrackValue(view: DataView, base: number, track: number, sequence: number, read: (at: number) => number): number | null {
	const values = arr(view, base, track + 12);
	if (values.count === 0) return null;
	const first = arr(view, base, values.offset + keyList(view, base, track, sequence, values.count) * 8);
	if (first.count === 0) return null;
	return read(base + first.offset);
}

/** A track's keys over one loop of the sequence a placed model plays, for values that change with time. */
export interface Keys {
	/** Seconds into the loop. */
	times: number[];
	/** `stride` numbers per time. */
	values: number[];
	stride: number;
	/** The loop's length in seconds. */
	duration: number;
	/** The value holds until the next key, rather than sliding to it. */
	step?: true;
}

/** A keyed value at a time (seconds), one component. */
export function sampleKeys(keys: Keys, time: number, component = 0): number {
	const { times, values, stride, duration } = keys;
	const t = duration > 0 ? time % duration : 0;
	const at = (k: number) => values[k * stride + component];
	if (t <= times[0]) return at(0);
	for (let k = 0; k < times.length - 1; k++) {
		if (t >= times[k + 1]) continue;
		const span = times[k + 1] - times[k];
		return keys.step || span <= 0 ? at(k) : at(k) + (at(k + 1) - at(k)) * ((t - times[k]) / span);
	}
	return at(times.length - 1);
}

/** How a layer's texture is moved, turned (a quaternion about z) and stretched over a loop, each where it has it. */
export interface UvMotion {
	move?: Keys;
	turn?: Keys;
	size?: Keys;
}

/**
 * The transform of a layer's coordinates at a time, as the rows [a, b, c, d, e, f] of u' = a u + b v + c and
 * v' = d u + e v + f: moved, then stretched and then turned about the texture's middle.
 */
export function uvTransform(motion: UvMotion, time: number): [number, number, number, number, number, number] {
	const value = (keys: Keys | undefined, component: number, rest: number) => (keys ? sampleKeys(keys, time, component) : rest);
	const angle = 2 * Math.atan2(value(motion.turn, 2, 0), value(motion.turn, 3, 1));
	const cos = Math.cos(angle), sin = Math.sin(angle);
	const sx = value(motion.size, 0, 1), sy = value(motion.size, 1, 1);
	// The moved coordinates from the middle, stretched.
	const x = (value(motion.move, 0, 0) - 0.5) * sx, y = (value(motion.move, 1, 0) - 0.5) * sy;
	return [cos * sx, -sin * sy, cos * x - sin * y + 0.5, sin * sx, cos * sy, sin * x + cos * y + 0.5];
}

/** The keys of an M2Track in the sequence, or nothing where the value holds still (at `rest`, when given). */
function trackKeys(view: DataView, base: number, track: number, sequence: number, size: number, stride: number, read: (at: number) => number[], rest?: number[]): Keys | undefined {
	const times = arr(view, base, track + 4), values = arr(view, base, track + 12);
	const list = keyList(view, base, track, sequence, Math.min(times.count, values.count));
	if (list >= Math.min(times.count, values.count)) return undefined;
	const t = arr(view, base, times.offset + list * 8), v = arr(view, base, values.offset + list * 8);
	const n = Math.min(t.count, v.count);
	const found: number[] = [];
	for (let k = 0; k < n; k++) found.push(...read(base + v.offset + k * size));
	if (!found.some((x, i) => Math.abs(x - (rest ?? found)[i % stride]) > 1e-3)) return undefined;
	// A global sequence has a loop of its own; else it's the sequence's.
	const global = view.getInt16(base + track + 2, true);
	const loops = arr(view, base, 0x14), seqs = arr(view, base, 0x1c);
	const length = global >= 0
		? (global < loops.count ? view.getUint32(base + loops.offset + global * 4, true) : 0)
		: (sequence < seqs.count ? view.getUint32(base + seqs.offset + sequence * SEQUENCE_SIZE + 4, true) : 0);
	const at = Array.from({ length: n }, (_, k) => view.getUint32(base + t.offset + k * 4, true) / 1000);
	if (!(length > 0) && !rest) return undefined;
	return { times: at, values: found, stride, duration: length / 1000, ...(view.getUint16(base + track, true) === 0 && { step: true as const }) };
}

/**
 * Parses a chunked (MD21) M2 model: static geometry, textures and materials. Animation is
 * ignored except for the static opacity of each batch.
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
	const coordCombos = arr(view, b, 0x88);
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
	const combos = Array.from({ length: textureCombos.count }, (_, i) => view.getUint16(b + textureCombos.offset + i * 2, true));

	const stand = standSequence(view, b);

	const coords = Array.from({ length: coordCombos.count }, (_, i) => view.getUint16(b + coordCombos.offset + i * 2, true));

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
	const colorRgb = Array.from({ length: colors.count }, (_, i): [number, number, number] => {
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
		coordCombos: coords,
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
			shaderId: view.getUint16(o + 2, true),
			indexStart: section.indexStart,
			indexCount: section.indexCount,
			colorIndex: view.getInt16(o + 8, true),
			materialIndex: view.getUint16(o + 10, true),
			textureCount: view.getUint16(o + 14, true),
			textureComboIndex: view.getUint16(o + 16, true),
			coordComboIndex: view.getUint16(o + 18, true),
			transparencyIndex: view.getUint16(o + 20, true),
			uvAnimationIndex: view.getUint16(o + 22, true),
		});
	}
	return { vertexLookup: u16s(vertices), indices: u16s(indices), batches: batchList };
}
