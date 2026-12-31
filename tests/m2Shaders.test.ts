import { expect, test } from 'bun:test';
import { m2Shaders } from '../src/formats/m2Shaders';

test('an id of two operations names the shaders by its bits', () => {
	expect(m2Shaders(0x10, 2)).toEqual({ pixel: 'Combiners_Mod_Opaque', vertex: 'Diffuse_T1_T1' });
	expect(m2Shaders(0x4011, 2)).toEqual({ pixel: 'Combiners_Mod_Mod', vertex: 'Diffuse_T1_T2' });
	expect(m2Shaders(0x0e, 2)).toEqual({ pixel: 'Combiners_Opaque_Mod2xNA', vertex: 'Diffuse_T1_Env' });
});

test('an id with the top bit is a place in the table of effects', () => {
	expect(m2Shaders(0x8015, 2)).toEqual({ pixel: 'Combiners_Mod_Mod', vertex: 'Diffuse_EdgeFade_T1_T2' });
	expect(m2Shaders(0x8021, 2)).toEqual({ pixel: 'Combiners_Mod_Mod2x', vertex: 'Diffuse_EdgeFade_T1_T2' });
	expect(m2Shaders(0x8022, 1)).toEqual({ pixel: 'Combiners_Mod', vertex: 'Diffuse_EdgeFade_T1' });
	expect(m2Shaders(0x8040, 2)).toBeNull();
});
