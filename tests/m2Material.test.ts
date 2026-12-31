import { expect, test } from 'bun:test';
import { m2Material } from '../src/explorer/m2Material';
import { Blend, M2_MATERIAL_TWO_SIDED, type M2Batch, type M2File } from '../src/formats/m2';

/** A model of one material per blend mode and two textures of its own, one given at run time. */
const model = (more: Partial<M2File> = {}) => ({
	version: 272,
	materials: Object.values(Blend).map((blend) => ({ flags: blend === Blend.Alpha ? M2_MATERIAL_TWO_SIDED : 0, blend })),
	textures: [{ type: 0, fdid: 100 }, { type: 0, fdid: 101 }, { type: 11, fdid: 0 }],
	textureCombos: [0, 1, 2],
	transparency: [0.5],
	colorAlpha: [0.5],
	colorRgb: [[0.2, 0.4, 0.6]],
	transparencyKeys: [],
	colorAlphaKeys: [],
	colorRgbKeys: [],
	uvScroll: [],
	uvMotion: [],
	...more,
}) as unknown as M2File;
const batch = (more: Partial<M2Batch> = {}) => ({ flags: 0, indexCount: 3, materialIndex: 0, textureComboIndex: 0, textureCount: 1, shaderId: 0, colorIndex: -1, transparencyIndex: 0, uvAnimationIndex: 0xffff, ...more }) as M2Batch;

test('the opacity is the colour\'s alpha by the first texture\'s weight, which flag 0x40 keeps out', () => {
	expect(m2Material(model(), batch({ colorIndex: 0 }))!.opacity).toBe(0.25);
	expect(m2Material(model(), batch({ colorIndex: 0, flags: 0x40 }))!.opacity).toBe(0.5);
});

test('a batch with nothing to show is left out', () => {
	expect(m2Material(model({ transparency: [0] }), batch())).toBeNull();
	expect(m2Material(model(), batch({ indexCount: 0 }))).toBeNull();
});

test('Mod is white and unlit, Mod2x half and unlit, others take the batch\'s colour', () => {
	const at = (blend: number) => m2Material(model(), batch({ materialIndex: blend, colorIndex: 0 }))!;
	expect([at(Blend.Mod).unlit, at(Blend.Mod).tint]).toEqual([true, undefined]);
	expect([at(Blend.Mod2x).unlit, at(Blend.Mod2x).tint]).toEqual([true, [0.5, 0.5, 0.5]]);
	expect([at(Blend.Add).unlit, at(Blend.Add).tint]).toEqual([false, [0.2, 0.4, 0.6]]);
});

test('a texture given at run time is taken from the look, and the batch hidden without it', () => {
	expect(m2Material(model(), batch({ textureComboIndex: 2 }), { 11: 500 })!.texture).toBe(500);
	expect(m2Material(model(), batch({ textureComboIndex: 2 }), {})).toBeNull();
});

test('several textures are drawn by their shaders when those past the first are the model\'s own', () => {
	expect(m2Material(model(), batch({ textureCount: 2, shaderId: 0x4011 }))!.layers).toEqual({ pixel: 'Combiners_Mod_Mod', vertex: 'Diffuse_T1_T2', textures: [101], scrolls: [undefined, undefined], weights: [1, 1, 1] });
	expect(m2Material(model(), batch({ textureCount: 2, shaderId: 0x4011, textureComboIndex: 1 }), { 11: 500 })!.layers).toBeUndefined();
});

test('one texture needs its shader only when reflected, faded edge-on or laid by the second coordinates', () => {
	expect(m2Material(model(), batch({ shaderId: 0x10 }))!.layers).toBeUndefined();
	expect(m2Material(model(), batch({ shaderId: 0x80 }))!.layers).toEqual({ pixel: 'Combiners_Opaque', vertex: 'Diffuse_Env', textures: [] });
});
