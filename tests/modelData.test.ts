import { expect, test } from 'bun:test';
import type { ModelData } from '../src/explorer/objects';
import { modelGeometry } from '../src/viewer/modelData';

const data = (more: Partial<ModelData> = {}) => ({ positions: new Float32Array(9), normals: new Float32Array(9), uvs: new Float32Array(6), indices: new Uint32Array([0, 1, 2]), baked: null, ...more }) as ModelData;
const sizes = (d: ModelData) => Object.fromEntries(Object.entries(modelGeometry(d).attributes).map(([name, a]) => [name, a.itemSize]));

test('a model\'s geometry has the attributes its data has, under the shaders\' names', () => {
	expect(sizes(data())).toEqual({ position: 3, normal: 3, uv: 2 });
	const f = new Float32Array(12);
	expect(sizes(data({ baked: f }))).toEqual({ position: 3, normal: 3, uv: 2, baked: 4 });
	const animation = { boneIndex: new Uint16Array(12), boneWeight: new Uint8Array(12) } as ModelData['animation'];
	expect(sizes(data({ animation }))).toEqual({ position: 3, normal: 3, uv: 2, boneIndex: 4, boneWeight: 4 });
	expect(modelGeometry(data({ animation })).attributes.boneWeight.normalized).toBe(true);
	expect(modelGeometry(data()).index!.count).toBe(3);
});
