import { expect, test } from 'bun:test';
import { fixed69, unpackGravity } from '../src/formats/m2Particles';

test('a packed gravity value is a direction and a size, the size\'s sign being that of z', () => {
	const view = new DataView(new ArrayBuffer(4));
	view.setInt16(2, -100, true);
	expect(unpackGravity(view, 0)).toEqual([0, 0, -100 * 0.04238648]);
	view.setInt8(0, 64);
	view.setInt16(2, 100, true);
	const [x, y, z] = unpackGravity(view, 0);
	expect([x, y]).toEqual([0.5 * 100 * 0.04238648, 0]);
	expect(z).toBeCloseTo(Math.sqrt(0.75) * 100 * 0.04238648);
});

test('a 6.9 number has its sign in the top bit', () => {
	expect(fixed69(0)).toBe(0);
	expect(fixed69(512)).toBe(1);
	expect(fixed69(256 | 0x8000)).toBe(-0.5);
});
