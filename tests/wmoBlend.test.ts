import { expect, test } from 'bun:test';
import { wmoBlend } from '../src/explorer/objects';
import { Blend } from '../src/formats/m2';

test('a building\'s blend mode is read by the client\'s own numbers', () => {
	expect([0, 1, 2, 3, 4, 5].map((mode) => wmoBlend(mode))).toEqual([Blend.Opaque, Blend.AlphaKey, Blend.Alpha, Blend.Add, Blend.Mod, Blend.Mod2x]);
});

test('a building\'s material whose shader takes no alpha is neither cut out nor blended by it', () => {
	// MapObjTwoLayerDiffuseOpaque (13) as against MapObjTwoLayerDiffuse (6).
	expect([wmoBlend(1, 13), wmoBlend(2, 13), wmoBlend(1, 6), wmoBlend(3, 13)]).toEqual([Blend.Opaque, Blend.Opaque, Blend.AlphaKey, Blend.Add]);
});
