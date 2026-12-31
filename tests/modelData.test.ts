import { expect, test } from 'bun:test';
import type { ModelData, ModelMaterial } from '../src/explorer/objects';
import { batchTextures, changesWithTime, modelGeometry, otherTextures } from '../src/viewer/modelData';

const material = (more: Partial<ModelMaterial> = {}): ModelMaterial => ({ texture: 1, blend: 0, twoSided: false, unlit: false, unfogged: false, opacity: 1, ...more });
const keys = { times: [0, 1], values: [0, 1], stride: 1, duration: 2 };

test('a material changes with time when a texture moves, or its opacity, colour or a weight is keyed', () => {
	expect([material({ moving: [{}] }), material({ fading: { weight: 1, alpha: keys } }), material({ tinting: keys }), material({ layers: { pixel: 'Combiners_Mod', vertex: 'Diffuse_T1', textures: [], weights: [1, keys] } })].map(changesWithTime)).toEqual([true, true, true, true]);
	expect([material(), material({ uvScroll: [1, 0] }), material({ layers: { pixel: 'Combiners_Mod', vertex: 'Diffuse_T1', textures: [], weights: [1, 0.5] } })].map(changesWithTime)).toEqual([false, false, false]);
});

test('a batch\'s textures are its first and those its model or building shader adds', () => {
	expect(batchTextures(material({ layers: { pixel: 'Combiners_Mod_Mod', vertex: 'Diffuse_T1_T2', textures: [2, 3] } }))).toEqual([1, 2, 3]);
	expect(otherTextures(material({ wmo: { shader: 3, textures: [4] } }))).toEqual([4]);
	expect(batchTextures(material())).toEqual([1]);
});

const data = (more: Partial<ModelData> = {}) => ({ positions: new Float32Array(9), normals: new Float32Array(9), uvs: new Float32Array(6), indices: new Uint32Array([0, 1, 2]), baked: null, ...more }) as ModelData;
const sizes = (d: ModelData) => Object.fromEntries(Object.entries(modelGeometry(d).attributes).map(([name, a]) => [name, a.itemSize]));

test('a model\'s geometry has the attributes its data has, under the shaders\' names', () => {
	expect(sizes(data())).toEqual({ position: 3, normal: 3, uv: 2 });
	const f = new Float32Array(12);
	expect(sizes(data({ uvs2: f, uvs3: f, layerWeights: f, billboard: f, billboardAxis: f, baked: f }))).toEqual({ position: 3, normal: 3, uv: 2, uvSecond: 2, uvThird: 2, layerWeight: 1, billboard: 4, billboardAxis: 3, baked: 4 });
	const animation = { boneIndex: new Uint16Array(12), boneWeight: new Uint8Array(12) } as ModelData['animation'];
	expect(sizes(data({ animation }))).toEqual({ position: 3, normal: 3, uv: 2, boneIndex: 4, boneWeight: 4 });
	expect(modelGeometry(data({ animation })).attributes.boneWeight.normalized).toBe(true);
	expect(modelGeometry(data()).index!.count).toBe(3);
});
