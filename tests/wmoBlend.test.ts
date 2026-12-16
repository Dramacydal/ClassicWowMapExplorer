import { expect, test } from 'bun:test';
import { wmoBlend } from '../src/explorer/objects';
import { Blend } from '../src/formats/m2';

test('a building\'s blend mode is read by the client\'s own numbers', () => {
	expect([0, 1, 2, 3, 4, 5].map(wmoBlend)).toEqual([Blend.Opaque, Blend.AlphaKey, Blend.Alpha, Blend.Add, Blend.Mod, Blend.Mod2x]);
});
