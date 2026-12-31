/**
 * The animation tracks of an M2's layers (weights, colours, texture transforms): the keys of the Stand sequence, and their
 * values at a time.
 */

export function arr(view: DataView, base: number, at: number): { count: number; offset: number } {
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
export function standSequence(view: DataView, base: number): number {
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
export function keyList(view: DataView, base: number, track: number, sequence: number, lists: number): number {
	return view.getInt16(base + track + 2, true) >= 0 || sequence >= lists ? 0 : sequence;
}

/** Reads an M2Track's first value in the sequence, or null if it has none there. */
export function firstTrackValue(view: DataView, base: number, track: number, sequence: number, read: (at: number) => number): number | null {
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
export function trackKeys(view: DataView, base: number, track: number, sequence: number, size: number, stride: number, read: (at: number) => number[], rest?: number[]): Keys | undefined {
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
