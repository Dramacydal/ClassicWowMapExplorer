import { expect, test } from 'bun:test';
import { wmoInteriorWeights } from '../src/formats/wmo';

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
