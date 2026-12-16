import { expect, test } from 'bun:test';
import { billboardBones, m2Skeleton } from '../src/formats/m2Pose';

test('a billboard bone and those under it take its pivot and code', () => {
	// An MD20 header whose bone list (0x2c) is three bones: a plain root, a billboard locked about Z, and its child.
	const bytes = new Uint8Array(0x200 + 3 * 88);
	const view = new DataView(bytes.buffer);
	view.setUint32(0x2c, 3, true);
	view.setUint32(0x30, 0x200, true);
	[[0, -1, 1], [0x40, 0, 2], [0, 1, 3]].forEach(([flags, parent, z], i) => {
		const o = 0x200 + i * 88;
		view.setUint32(o + 4, flags, true);
		view.setInt16(o + 8, parent, true);
		view.setFloat32(o + 84, z, true);
	});
	const found = { pivot: [0, 0, 2], code: 5 };
	expect(billboardBones(m2Skeleton(bytes, 0))).toEqual([null, found, found]);
});
