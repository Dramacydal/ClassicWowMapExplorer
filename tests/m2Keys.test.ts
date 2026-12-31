import { expect, test } from 'bun:test';
import { sampleKeys, uvTransform, type Keys } from '../src/formats/m2Tracks';

test('keys slide between their times and loop with the sequence', () => {
	const keys: Keys = { times: [0, 1], values: [0, 1], stride: 1, duration: 2 };
	expect([0, 0.5, 1, 1.5, 2.5].map((t) => sampleKeys(keys, t))).toEqual([0, 0.5, 1, 1, 0.5]);
});

test('keys that step hold until the next, one component of several', () => {
	const keys: Keys = { times: [0, 1], values: [1, 2, 3, 4], stride: 2, duration: 2, step: true };
	expect([sampleKeys(keys, 0.9, 1), sampleKeys(keys, 1, 1)]).toEqual([2, 4]);
});

test('a layer is moved, then stretched and turned about the texture\'s middle', () => {
	const one = (values: number[]): Keys => ({ times: [0], values, stride: values.length, duration: 1 });
	const apply = (m: number[], u: number, v: number) => [m[0] * u + m[1] * v + m[2], m[3] * u + m[4] * v + m[5]].map((x) => Math.round(x * 1000) / 1000);
	// A quarter turn about the middle, and a move by a quarter.
	const half = Math.SQRT1_2;
	expect(apply(uvTransform({ turn: one([0, 0, half, half]) }, 0), 1, 0.5)).toEqual([0.5, 1]);
	expect(apply(uvTransform({ move: one([0.25, 0, 0]), size: one([2, 1, 1]) }, 0), 0.5, 0.5)).toEqual([1, 0.5]);
});
