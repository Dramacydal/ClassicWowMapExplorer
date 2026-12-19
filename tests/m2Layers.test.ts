import { expect, test } from 'bun:test';
import { addedSecondTexture, Blend, crossfadeEntry, edgeFadedEntry, environmentLayer, multipliedSecondTexture, parseSkin, reflectedEntry } from '../src/formats/m2';

test('a batch adds its second texture, and how, by the entry of the game\'s shader table it has', () => {
	// Combiners_Opaque_AddAlpha and Combiners_Mod_AddAlpha on the first coordinates, entries 5 and 6, as the mushrooms of Zangarmarsh have it.
	expect(addedSecondTexture(0x8005, 2)).toEqual({ weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add });
	expect(addedSecondTexture(0x8006, 2)).toEqual({ weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add });
	// The weighted ones, 10 and 14.
	expect(addedSecondTexture(0x800a, 2)).toEqual({ weighted: true, environment: false, hiddenByFirst: false, blend: Blend.Add });
	expect(addedSecondTexture(0x800e, 2)).toEqual({ weighted: true, environment: false, hiddenByFirst: false, blend: Blend.Add });
	// The same added as a reflection (entries 1, 2, 4, 7, 11 and 13 of the sphere map; 13 weighted).
	for (const entry of [0x8001, 0x8004]) expect(addedSecondTexture(entry, 2)).toEqual({ weighted: false, environment: true, hiddenByFirst: false, blend: Blend.Add });
	// The _Alpha ones (2, 7, 11) hide the shine where the first texture is opaque.
	expect(addedSecondTexture(0x8002, 2)).toEqual({ weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Add });
	// Mod_AddAlpha_Alpha (7) also adds the second's alpha, by its brightness, to the surface's.
	expect(addedSecondTexture(0x8007, 2)).toEqual({ weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Add, alphaSum: 'byColour' });
	// Mod_Add_Alpha (11) adds the second whole, not by its alpha.
	expect(addedSecondTexture(0x800b, 2)).toEqual({ weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Add, whole: true, alphaSum: 'plain' });
	expect(addedSecondTexture(0x800d, 2)).toEqual({ weighted: true, environment: true, hiddenByFirst: false, blend: Blend.Add });
	// On the second coordinates (15), another shader, and one texture.
	for (const entry of [0x8003, 0x8008]) expect(addedSecondTexture(entry, 2)).toBeNull();
	expect(addedSecondTexture(0x800f, 2)).toEqual({ weighted: true, environment: false, hiddenByFirst: false, blend: Blend.Add, secondCoordinates: true });
	// Opaque_Mod2xNA_Alpha and Opaque_ModNA_Alpha shade the first texture rather than add to it.
	expect(addedSecondTexture(0x8000, 2)).toEqual({ weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Mod2x });
	expect(addedSecondTexture(0x800c, 2)).toEqual({ weighted: false, environment: true, hiddenByFirst: true, blend: Blend.Mod });
	expect(addedSecondTexture(0x8005, 1)).toBeNull();
});

test('a batch of the older kind of shader adds its second texture when its bits say so, on the first coordinates', () => {
	// Opaque_AddAlpha (3 and 7).
	expect(addedSecondTexture(7, 2)).toEqual({ weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add });
	expect(addedSecondTexture(3, 2)).toEqual({ weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add });
	// Mod_Add (0x13) and Mod_AddNA (0x17), which add the second whole.
	expect(addedSecondTexture(0x13, 2)).toEqual({ weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add, whole: true });
	expect(addedSecondTexture(0x17, 2)).toEqual({ weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add, whole: true });
	// The same as a reflection (0x8: 15 and 31).
	expect(addedSecondTexture(15, 2)).toEqual({ weighted: false, environment: true, hiddenByFirst: false, blend: Blend.Add });
	expect(addedSecondTexture(31, 2)).toEqual({ weighted: false, environment: true, hiddenByFirst: false, blend: Blend.Add, whole: true });
	// On the second coordinates (0x4000), the first texture as a reflection (0x80), modulated rather than added, one texture.
	// On the second coordinates: Opaque_AddAlpha (0x4007) and Mod_AddNA (0x4017) over Diffuse_T1_T2.
	expect(addedSecondTexture(0x4007, 2)).toEqual({ weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add, secondCoordinates: true });
	expect(addedSecondTexture(0x4017, 2)).toEqual({ weighted: false, environment: false, hiddenByFirst: false, blend: Blend.Add, secondCoordinates: true, whole: true });
	for (const id of [0x4014, 0x93, 0x1e, 1, 0x11]) expect(addedSecondTexture(id, 2)).toBeNull();
	expect(addedSecondTexture(7, 1)).toBeNull();
});

test('a batch of one texture is a reflection by its coordinate lookup, or by the bit of an older shader id', () => {
	const coords = [0, 0xffff, 1];
	expect(environmentLayer({ shaderId: 0, textureCount: 1, coordComboIndex: 1 }, coords)).toBe(true);
	expect(environmentLayer({ shaderId: 0, textureCount: 1, coordComboIndex: 0 }, coords)).toBe(false);
	expect(environmentLayer({ shaderId: 0, textureCount: 1, coordComboIndex: 2 }, coords)).toBe(false);
	expect(environmentLayer({ shaderId: 0x80, textureCount: 1, coordComboIndex: 0 }, coords)).toBe(true);
	// Two textures, or the table's shaders, are worked out by their shader.
	expect(environmentLayer({ shaderId: 0, textureCount: 2, coordComboIndex: 1 }, coords)).toBe(false);
	expect(environmentLayer({ shaderId: 0x8001, textureCount: 1, coordComboIndex: 1 }, coords)).toBe(false);
});

test('a skin\'s batches carry their shader and the number of textures they layer', () => {
	// The marker and a header of 0x2c bytes in all, then one submesh (48 bytes) and one batch (24 bytes).
	const bytes = new Uint8Array(0x2c + 48 + 24);
	bytes.set(new TextEncoder().encode('SKIN'));
	const view = new DataView(bytes.buffer);
	const [submeshes, batches] = [0x2c, 0x2c + 48];
	view.setUint32(0x1c, 1, true);
	view.setUint32(0x20, submeshes, true);
	view.setUint32(0x24, 1, true);
	view.setUint32(0x28, batches, true);
	view.setUint16(submeshes + 10, 30, true);
	view.setUint16(batches + 2, 0x8005, true);
	view.setUint16(batches + 14, 2, true);
	view.setUint16(batches + 16, 3, true);
	const [batch] = parseSkin(bytes).batches;
	expect(batch).toMatchObject({ shaderId: 0x8005, textureCount: 2, textureComboIndex: 3, indexCount: 30 });
});

test('a batch multiplies its second texture in on the second coordinates by the shader id 0x4011, Combiners_Mod_Mod over Diffuse_T1_T2', () => {
	// The nest of Hyjal Summit (model 243924).
	expect(multipliedSecondTexture(0x4011, 2)).toEqual({ double: false, alpha: 'both' });
	// Combiners_Mod_Mod2x, as the sconces of Dalaran have it, and Opaque_Mod, as a cannon of Kul Tiras does.
	expect(multipliedSecondTexture(0x4014, 2)).toEqual({ double: true, alpha: 'both' });
	expect(multipliedSecondTexture(0x4001, 2)).toEqual({ double: false, alpha: 'second' });
	// Opaque_Mod2xNA.
	expect(multipliedSecondTexture(0x4006, 2)).toEqual({ double: true, alpha: 'none' });
	// The entries 21 and 33 of the game's table, the beams and vortices.
	expect(multipliedSecondTexture(0x8015, 2)).toEqual({ double: false, alpha: 'both', edgeFade: true });
	expect(multipliedSecondTexture(0x8021, 2)).toEqual({ double: true, alpha: 'both', edgeFade: true });
	// Mod_Mod2xNA.
	expect(multipliedSecondTexture(0x4016, 2)).toEqual({ double: true, alpha: 'first' });
	expect(multipliedSecondTexture(0x4011, 1)).toBeNull();
	// The Add ones, the opaque of both, the two sphere maps (Env_T1) and the game's table are not it.
	// 0x4010 is Combiners_Mod_Opaque (wowdev.wiki's M2GetPixelShaderID).
	expect(multipliedSecondTexture(0x4010, 2)).toEqual({ double: false, alpha: 'first' });
	expect(multipliedSecondTexture(0x10, 2)).toEqual({ double: false, alpha: 'first', firstCoordinates: true });
	// And on the first coordinates: Mod_Mod and Mod_Mod2x.
	expect(multipliedSecondTexture(0x11, 2)).toEqual({ double: false, alpha: 'both', firstCoordinates: true });
	expect(multipliedSecondTexture(0x14, 2)).toEqual({ double: true, alpha: 'both', firstCoordinates: true });
	// Three textures of the bit form multiply their first two, the glass of Dalaran's greenhouse (0x401c).
	expect(multipliedSecondTexture(0x401c, 3)).toEqual({ double: true, alpha: 'both', environment: true });
	expect(multipliedSecondTexture(0x8015, 3)).toBeNull();
	// Diffuse_Env_Env: both reflected.
	expect(multipliedSecondTexture(0x99, 2)).toEqual({ double: false, alpha: 'both', firstReflected: true, environment: true });
	// Opaque_Alpha (entry 23): the second over the first.
	expect(multipliedSecondTexture(0x8017, 2)).toEqual({ double: false, alpha: 'none', firstCoordinates: true, over: true });
	// Diffuse_Env_T1, the first texture the reflection (0x94), and Opaque_Opaque (0x4000).
	expect(multipliedSecondTexture(0x94, 2)).toEqual({ double: true, alpha: 'both', firstReflected: true, firstCoordinates: true });
	expect(multipliedSecondTexture(0x4000, 2)).toEqual({ double: false, alpha: 'none' });
	// The same combiners with the second texture as a reflection, as the banners of Dalaran and the metal bars have them.
	expect(multipliedSecondTexture(0x18, 2)).toEqual({ double: false, alpha: 'first', environment: true });
	expect(multipliedSecondTexture(0xe, 2)).toEqual({ double: true, alpha: 'none', environment: true });
	expect(multipliedSecondTexture(0x9, 2)).toEqual({ double: false, alpha: 'second', environment: true });
	for (const id of [0x0, 0x13, 0x4013, 0x17, 0x4017, 0x1b, 0x8005, 0x4007, 0x7]) expect(multipliedSecondTexture(id, 2)).toBeNull();
});

test('the entries 3, 8, 9 and 20 of the game\'s table weigh a reflection and a third texture by the textures\' alphas', () => {
	expect(reflectedEntry(0x8003, 3)).toBe(3);
	expect(reflectedEntry(0x8008, 2)).toBe(8);
	expect(reflectedEntry(0x8009, 3)).toBe(9);
	expect(reflectedEntry(0x8014, 3)).toBe(20);
	// Opaque_Mod_Add_Wgt (16) has two textures.
	expect(reflectedEntry(0x8010, 2)).toBe(16);
	expect(reflectedEntry(0x8010, 3)).toBeNull();
	// The dual crossfades have three textures, and four with the mask.
	expect(crossfadeEntry(0x8012, 3)).toBe('plain');
	expect(crossfadeEntry(0x8016, 4)).toBe('masked');
	expect(crossfadeEntry(0x8016, 3)).toBeNull();
	// The one-texture shaders over Diffuse_EdgeFade_T1 (and _Env): Mod_Depth (19, 25) and Mod (34).
	for (const id of [0x8013, 0x8019, 0x8022]) expect(edgeFadedEntry(id, 1)).toBe(true);
	expect(edgeFadedEntry(0x8013, 2)).toBe(false);
	expect(edgeFadedEntry(0x8010, 1)).toBe(false);
	for (const [id, count] of [[0x8003, 2], [0x8008, 3], [0x8005, 2], [0x8015, 2], [0x3, 3]]) expect(reflectedEntry(id, count)).toBeNull();
});
