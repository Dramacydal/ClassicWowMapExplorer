import { chunks } from './chunks';
import { multiply, translation, type Mat4 } from '../explorer/mat4';
import { m2Skeleton, standPose, standPoses, type Skeleton } from './m2Pose';

const EMITTER_SIZE = 0x1ec;
const TRACK_SIZE = 20;

/** Emitter flags. */
const RANDOM_TEXTURE_CELL = 0x10000;
const MULTI_TEXTURE = 0x10000000;
/** Emitter flag: ScaleVary.y sizes the height by a draw of its own (UnscaledSizeVariation). */
const SEPARATE_SIZE_VARY = 0x80000;
/** Multi-texture emitters: all three textures' colours count, not only two; and the alpha's factor is 4, not 2. */
const MULTI_THREE_COLORS = 0x40000000;
const MULTI_MODX4 = 0x20000000;

/** The two further textures of a multi-texture particle, each laid at its own scale and drifting across it. */
export interface ParticleLayers {
	textures: [number, number];
	/** Repeats of each across the particle. */
	scale: [number, number];
	/** Drift in textures per second (x, y of each), and how far above it a particle's own may be. */
	drift: [number, number, number, number];
	driftRange: [number, number, number, number];
	/** The third texture colours the particle too, rather than only cutting it by its alpha. */
	threeColors: boolean;
	/**
	 * What the client multiplies the product by (its particle_3colortex_3alphatex shader): the colour by 4 with three
	 * colours and by 2 with two, the alpha by 4 with Modx4 and by 2 without. Which of its two bits is which flag is
	 * read from their names on wowdev.wiki.
	 */
	colorGain: 2 | 4;
	alphaGain: 2 | 4;
}

/** A number of 6 integer and 9 fraction bits and a sign (wowdev.wiki/M2, fp_6_9). */
export function fixed69(v: number): number {
	const size = (v & 0x7fff) / 512;
	return v & 0x8000 ? -size : size;
}

/** Emitter flags: its particles are heads, tails, or both (wowdev.wiki/M2); both are drawn as heads here. */
const HEAD_STYLE = 0x20000;
const TAIL_STYLE = 0x40000;
/**
 * What the EXP2 chunk adds to each emitter, or null without the chunk: its zSource, which stands in for the emitter's
 * own track (a filler, 255, in files that have the chunk), and what its particles' colour and alpha are multiplied by.
 */
function extendedEmitters(bytes: Uint8Array): { zSource: number; colorMult: number; alphaMult: number }[] | null {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	for (const c of chunks(bytes)) {
		if (c.id !== 'EXP2' && c.id !== '2PXE') continue;
		const count = view.getUint32(c.offset, true);
		const at = c.offset + view.getUint32(c.offset + 4, true);
		// M2ExtendedParticle: zSource, colorMult, alphaMult and the alpha cutoff's two arrays.
		return Array.from({ length: count }, (_, i) => ({ zSource: view.getFloat32(at + i * 28, true), colorMult: view.getFloat32(at + i * 28 + 4, true), alphaMult: view.getFloat32(at + i * 28 + 8, true) }));
	}
	return null;
}

/** The gravity track's values are packed vectors, not the pull along -z (wowdev.wiki/M2, Compressed Particle Gravity). */
const COMPRESSED_GRAVITY = 0x800000;

/** A packed gravity value as an acceleration in model space (z up): int8 x and y of a unit direction, int16 size. */
export function unpackGravity(view: DataView, o: number): [number, number, number] {
	const x = view.getInt8(o) / 128;
	const y = view.getInt8(o + 1) / 128;
	const size = view.getInt16(o + 2, true) * 0.04238648;
	// The sign of the size is that of z, which the direction leaves out.
	const z = Math.sqrt(Math.max(0, 1 - x * x - y * y)) * (size < 0 ? -1 : 1);
	return [x * Math.abs(size), y * Math.abs(size), z * Math.abs(size)];
}

export const EMITTER_PLANE = 1;
export const EMITTER_SPHERE = 2;

/** A value over a particle's life: keys at 0-1 of the lifespan, each `stride` numbers wide. */
export interface LifeKeys {
	times: number[];
	values: number[];
}

/** One M2 particle emitter with its animated values reduced to steady ones (the Stand loop's average). */
export interface ParticleEmitter {
	/** The body bone that carries the emitter, for those of held gear on an animated body. */
	bone?: number;
	/** Emitter frame in model space: the bone's resting pose, moved to the emitter's position. */
	frame: Mat4;
	/**
	 * The frame over the Stand loop, when the emitter's bone moves (instance portals spin theirs
	 * to sweep a ring of particles into a swirl); frames[0] is frame.
	 */
	motion?: { duration: number; frames: Mat4[] };
	texture: number;
	blend: number;
	type: number;
	flags: number;
	rows: number;
	cols: number;
	speed: number;
	speedVary: number;
	verticalRange: number;
	horizontalRange: number;
	gravity: number;
	/** A packed gravity's pull sideways, in model space (x, y). */
	drift?: [number, number];
	life: number;
	lifeVary: number;
	/** Particles per second. */
	rate: number;
	areaLength: number;
	areaWidth: number;
	zSource: number;
	drag: number;
	spin: number;
	spinVary: number;
	baseSpin: number;
	baseSpinVary: number;
	scaleVary: number;
	scaleVaryY?: number;
	/** RGB 0-1. */
	color: LifeKeys;
	alpha: LifeKeys;
	/** Half the particle's width, in yards. */
	scale: LifeKeys;
	/** Flipbook cell over life; empty for a fixed (or random) cell. */
	cell: LifeKeys;
	randomCell: boolean;
	/** Multi-texture particles' further layers. */
	layers?: ParticleLayers;
	/** Tail particles (streaks back along their motion): the tail's length in seconds of travel. */
	tail?: number;
	/** What the particle shader multiplies a particle's colour and alpha by (1 where not named). */
	colorMult?: number;
	alphaMult?: number;
	/**
	 * Twinkling, where the emitter has it: `speed` times a second each particle is shown with this chance, at a size
	 * between these multiples of its own.
	 */
	twinkle?: { speed: number; percent: number; min: number; max: number };
}

/**
 * Reads a model's particle emitters (fire, smoke, sparks). Track values come from the Stand
 * sequence or a global loop; animated ones are averaged, which keeps flickers as a steady rate.
 */
export function parseParticleEmitters(bytes: Uint8Array, md20: number, textureFdids: number[], skeleton: Skeleton = m2Skeleton(bytes, md20)): ParticleEmitter[] {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const u32 = (o: number) => view.getUint32(md20 + o, true);
	const count = u32(0x128);
	if (!count) return [];
	const offset = u32(0x12c);
	const loop = standPoses(skeleton);
	const bones = loop?.poses[0] ?? standPose(skeleton);

	// The Stand sequence's index, for picking each track's keys.
	let stand = 0;
	const seqCount = u32(0x1c);
	for (let i = 0; i < seqCount; i++) {
		const o = md20 + u32(0x20) + i * 64;
		if (view.getUint16(o, true) === 0 && view.getUint16(o + 2, true) === 0) {
			stand = i;
			break;
		}
	}

	/** Average of a track's keys (in its Stand or global keys), or fallback when it has none. */
	const trackAverage = (track: number, size: number, read: (o: number) => number, fallback: number): number => {
		const globalSeq = view.getInt16(track + 2, true);
		const lists = view.getUint32(track + 12, true);
		// A track with fewer lists than the sequences has one for them all.
		const index = globalSeq >= 0 || stand >= lists ? 0 : stand;
		if (index >= lists) return fallback;
		const list = md20 + view.getUint32(track + 16, true) + index * 8;
		const n = view.getUint32(list, true);
		if (!n) return fallback;
		const base = md20 + view.getUint32(list + 4, true);
		let sum = 0;
		for (let k = 0; k < n; k++) sum += read(base + k * size);
		return sum / n;
	};
	const f32 = (o: number) => view.getFloat32(o, true);
	const packedGravity = (track: number) => {
		const [x, y, z] = [0, 1, 2].map((axis) => trackAverage(track, 4, (a) => unpackGravity(view, a)[axis], 0));
		return { gravity: -z, drift: x || y ? [x, y] as [number, number] : undefined };
	};

	/** An FBlock: uint16 times (0-32767 over the life) and values of `stride` components. */
	const lifeKeys = (o: number, stride: number, size: number, read: (o: number) => number, divide = 1): LifeKeys => {
		const tc = view.getUint32(o, true), to = view.getUint32(o + 4, true);
		const vc = view.getUint32(o + 8, true), vo = view.getUint32(o + 12, true);
		const n = Math.min(vc, 16);
		const times: number[] = [];
		const values: number[] = [];
		for (let k = 0; k < n; k++) {
			times.push(tc === vc ? view.getInt16(md20 + to + k * 2, true) / 32767 : n > 1 ? k / (n - 1) : 0);
			for (let c = 0; c < stride; c++) values.push(read(md20 + vo + k * size + c * (size / stride)) / divide);
		}
		return { times, values };
	};

	// Left out where it changes nothing, or names no size at all.
	const twinkleOf = (speed: number, percent: number, min: number, max: number) =>
		max > 0 && (percent < 1 || min !== 1 || max !== 1) ? { twinkle: { speed, percent, min, max } } : {};

	// Left out where they change nothing.
	const multipliers = (more?: { colorMult: number; alphaMult: number }) => ({
		...(more && more.colorMult > 0 && more.colorMult !== 1 && { colorMult: more.colorMult }),
		...(more && more.alphaMult > 0 && more.alphaMult !== 1 && { alphaMult: more.alphaMult }),
	});

	const out: ParticleEmitter[] = [];
	const extended = extendedEmitters(bytes);
	/** The layers past the first: texture indices of 5 bits each, scales of int8/32 at 0x2c, drifts past the old struct. */
	const readLayers = (o: number, flags: number, field: number): ParticleLayers | undefined => {
		const textures: [number, number] = [textureFdids[(field >> 5) & 0x1f] ?? 0, textureFdids[(field >> 10) & 0x1f] ?? 0];
		if (!textures[0] || !textures[1]) return undefined;
		const four = (at: number) => [0, 2, 4, 6].map((k) => fixed69(view.getUint16(o + at + k, true))) as [number, number, number, number];
		return {
			textures,
			scale: [view.getUint8(o + 0x2c) / 32, view.getUint8(o + 0x2d) / 32],
			drift: four(0x1dc),
			driftRange: four(0x1e4),
			threeColors: !!(flags & MULTI_THREE_COLORS),
			colorGain: flags & MULTI_THREE_COLORS ? 4 : 2,
			alphaGain: flags & MULTI_MODX4 ? 4 : 2,
		};
	};
	for (let i = 0; i < count; i++) {
		const o = md20 + offset + i * EMITTER_SIZE;
		const flags = view.getUint32(o + 4, true);
		// Emitters switched off in Stand never show.
		if (trackAverage(o + 0x1c8, 1, (a) => view.getUint8(a), 1) < 0.5) continue;
		const rawTexture = view.getUint16(o + 0x16, true);
		const texture = textureFdids[flags & MULTI_TEXTURE ? rawTexture & 0x1f : rawTexture] ?? 0;
		const rate = trackAverage(o + 0xb0, 4, f32, 0);
		if (!texture || rate <= 0) continue;
		const bone = view.getUint16(o + 0x14, true);
		const position = translation(f32(o + 8), f32(o + 12), f32(o + 16));
		const pose = bones?.[bone];
		const frames = loop && pose ? loop.poses.map((p) => multiply(p[bone], position)) : [];
		const moves = frames.some((m) => m.some((v, k) => Math.abs(v - frames[0][k]) > 1e-3));
		const track = (at: number, fallback = 0) => trackAverage(o + 0x34 + at * TRACK_SIZE, 4, f32, fallback);
		out.push({
			frame: pose ? multiply(pose, position) : position,
			motion: moves ? { duration: loop!.duration, frames } : undefined,
			texture,
			blend: view.getUint8(o + 0x28),
			type: view.getUint8(o + 0x29),
			flags,
			rows: Math.max(1, view.getUint16(o + 0x30, true)),
			cols: Math.max(1, view.getUint16(o + 0x32, true)),
			speed: track(0),
			speedVary: track(1),
			verticalRange: track(2),
			horizontalRange: track(3),
			// Gravity pulls down when positive; a packed one is the acceleration itself.
			...(flags & COMPRESSED_GRAVITY ? packedGravity(o + 0x34 + 4 * TRACK_SIZE) : { gravity: track(4) }),
			life: Math.max(0.05, track(5, 1)),
			lifeVary: f32(o + 0xac),
			rate,
			areaLength: trackAverage(o + 0xc8, 4, f32, 0),
			areaWidth: trackAverage(o + 0xdc, 4, f32, 0),
			zSource: extended?.[i]?.zSource ?? trackAverage(o + 0xf0, 4, f32, 0),
			...multipliers(extended?.[i]),
			color: lifeKeys(o + 0x104, 3, 12, f32, 255),
			alpha: lifeKeys(o + 0x114, 1, 2, (a) => view.getInt16(a, true), 32767),
			// A particle's half width and half height over its life.
			scale: lifeKeys(o + 0x124, 2, 8, f32),
			scaleVary: f32(o + 0x134),
			// The height's own spread, where the flag says the two vary apart; otherwise one draw sizes both.
			...(flags & SEPARATE_SIZE_VARY && { scaleVaryY: f32(o + 0x138) }),
			cell: lifeKeys(o + 0x13c, 1, 2, (a) => view.getUint16(a, true)),
			...(flags & TAIL_STYLE && !(flags & HEAD_STYLE) && { tail: f32(o + 0x15c) }),
			...(flags & MULTI_TEXTURE && { layers: readLayers(o, flags, rawTexture) }),
			randomCell: !!(flags & RANDOM_TEXTURE_CELL),
			...twinkleOf(f32(o + 0x160), f32(o + 0x164), f32(o + 0x168), f32(o + 0x16c)),
			drag: f32(o + 0x174),
			baseSpin: f32(o + 0x178),
			baseSpinVary: f32(o + 0x17c),
			spin: f32(o + 0x180),
			spinVary: f32(o + 0x184),
		});
	}
	return out;
}
