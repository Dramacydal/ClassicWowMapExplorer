import { expect, test } from 'bun:test';
import { sampleKeys, type Keys } from '../src/formats/m2';

test('keys slide between their times and loop with the sequence', () => {
	const keys: Keys = { times: [0, 1], values: [0, 1], stride: 1, duration: 2 };
	expect([0, 0.5, 1, 1.5, 2.5].map((t) => sampleKeys(keys, t))).toEqual([0, 0.5, 1, 1, 0.5]);
});

test('keys that step hold until the next, one component of several', () => {
	const keys: Keys = { times: [0, 1], values: [1, 2, 3, 4], stride: 2, duration: 2, step: true };
	expect([sampleKeys(keys, 0.9, 1), sampleKeys(keys, 1, 1)]).toEqual([2, 4]);
});
