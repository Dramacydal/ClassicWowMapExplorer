import { expect, test } from 'bun:test';
import { attenuateTransitionColors, wmoInteriorWeights } from '../src/formats/wmo';

/** Four batches of one triangle each, over vertices 0-11, with the given MOCV alpha per batch. */
function group(alphas: number[], transBatchCount: number, intBatchCount: number) {
	const colors = new Uint8Array(12 * 4);
	alphas.forEach((a, b) => {
		for (let v = b * 3; v < b * 3 + 3; v++) colors[v * 4 + 3] = a;
	});
	return {
		colors,
		indices: Uint16Array.from({ length: 12 }, (_, i) => i),
		batches: alphas.map((_, b) => ({ indexStart: b * 3, indexCount: 3, material: 0 })),
		transBatchCount,
		intBatchCount,
	};
}

test('the interior and exterior batches of a group are lit by the interior light alone, whatever their vertex alpha', () => {
	// One transition batch, two interior ones, one exterior one; all but the transition batch's alpha say daylight.
	const weights = wmoInteriorWeights(group([0, 255, 255, 255], 1, 2), 12);
	expect([...weights.slice(3, 12)]).toEqual(new Array(9).fill(1));
});

test('in the transition batches the vertex alpha is how much of the daylight a vertex gets', () => {
	const weights = wmoInteriorWeights(group([0, 51, 255, 0], 3, 1), 12);
	// Alpha 0: interior.
	expect([...weights.slice(0, 3)]).toEqual([1, 1, 1]);
	// Alpha 51: four fifths interior.
	for (const w of weights.slice(3, 6)) expect(w).toBeCloseTo(0.8, 5);
	// Alpha 255: daylight.
	expect([...weights.slice(6, 9)]).toEqual([0, 0, 0]);
});

test('a group without vertex colours, and vertices no batch uses, count as interior', () => {
	const g = { ...group([255, 255, 255, 255], 4, 0), colors: null };
	expect([...wmoInteriorWeights(g, 12)]).toEqual(new Array(12).fill(1));
	expect(wmoInteriorWeights(group([255, 255, 255, 255], 4, 0), 14)[13]).toBe(1);
});

/**
 * A building with one portal: a 4 x 4 square in the plane x = 0 (normal +x), whose group is on the +x side, leading to
 * a group with the given flags; and a group of one transition batch over vertices on the x axis at the given x.
 */
function portalled(xs: number[], otherFlags: number) {
	const root = {
		portals: [{ vertices: [[0, -2, -2], [0, 2, -2], [0, 2, 2], [0, -2, 2]] as [number, number, number][], normal: [1, 0, 0] as [number, number, number], distance: 0 }],
		portalRefs: [{ portal: 0, group: 1, side: 1 }],
		groupFlags: [0x2000, otherFlags],
	};
	const colors = new Uint8Array(xs.length * 4);
	for (let v = 0; v < xs.length; v++) colors.set([255, 0, 27, 200], v * 4);
	const group = {
		colors,
		positions: Float32Array.from(xs.flatMap((x) => [x, 0, 0])),
		indices: Uint16Array.from({ length: xs.length }, (_, i) => i),
		batches: [{ indexStart: 0, indexCount: xs.length, material: 0 }],
		transBatchCount: 1,
		portalStart: 0,
		portalCount: 1,
	};
	return { root, group };
}

test('a transition vertex gets the daylight of a portal to an outdoor group, fading out over six yards into its group', () => {
	const { root, group } = portalled([0, 3, 6, 9, -2], 0x8);
	const colors = attenuateTransitionColors(root, group)!;
	const alpha = (v: number) => colors[v * 4 + 3];
	expect([alpha(0), alpha(1), alpha(2), alpha(3)]).toEqual([255, 128, 0, 0]);
	// Behind the portal (on the outdoor side): all of it.
	expect(alpha(4)).toBe(255);
	// The colour goes towards grey as much: halfway at three yards.
	expect([...colors.slice(4, 7)]).toEqual([191, 64, 77]);
	// Where it fades out, the colour is the file's.
	expect([...colors.slice(8, 11)]).toEqual([255, 0, 27]);
});

test('a portal to another interior group gives a transition vertex no daylight, nor do the vertices past the transition batches change', () => {
	const { root, group } = portalled([0, 3], 0x2000);
	expect([...attenuateTransitionColors(root, group)!.filter((_, i) => i % 4 === 3)]).toEqual([0, 0]);
	const tail = portalled([0, 3], 0x8);
	tail.group.batches = [{ indexStart: 0, indexCount: 1, material: 0 }];
	const colors = attenuateTransitionColors(tail.root, tail.group)!;
	expect(colors[3]).toBe(255);
	expect([...colors.slice(4, 8)]).toEqual([255, 0, 27, 200]);
});
