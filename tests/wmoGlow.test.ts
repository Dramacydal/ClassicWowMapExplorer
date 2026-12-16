import { expect, test } from 'bun:test';
import { wmoGlowStrength } from '../src/formats/wmo';

test('a batch glows as the mean alpha of the second colours of the vertices its triangles use', () => {
	const group = { indices: Uint16Array.of(0, 1, 2, 2, 1, 3), colors2Alpha: Uint8Array.of(255, 255, 153, 153) };
	// Vertices 0, 1, 2, 2, 1, 3: 255, 255, 153, 153, 255, 153.
	expect(wmoGlowStrength(group, { indexStart: 0, indexCount: 6, material: 0 })).toBe(204);
	// Only the first triangle, then only the second.
	expect(wmoGlowStrength(group, { indexStart: 0, indexCount: 3, material: 0 })).toBe(221);
	expect(wmoGlowStrength(group, { indexStart: 3, indexCount: 3, material: 0 })).toBe(187);
});

test('a group with no second colours lets a batch glow at full strength, and a batch with no triangles not at all', () => {
	const group = { indices: Uint16Array.of(0, 1, 2), colors2Alpha: null };
	expect(wmoGlowStrength(group, { indexStart: 0, indexCount: 3, material: 0 })).toBe(255);
	expect(wmoGlowStrength({ indices: group.indices, colors2Alpha: Uint8Array.of(10, 10, 10) }, { indexStart: 0, indexCount: 0, material: 0 })).toBe(0);
});
