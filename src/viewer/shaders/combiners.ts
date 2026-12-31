import type { PixelShader } from '../../formats/m2Shaders';

/**
 * A pixel shader's colour (vec3) and alpha from its textures t0, t1 (as the client has them, see colour.ts), and what it
 * adds after the lighting (the client's specular, untouched by the light and by the surface's colour). weight0, weight1 and weight2 are the texture weights of the first three
 * textures.
 */
export interface Combiner {
	colour: string;
	alpha: string;
	add?: string;
	/** Which of the vertex shader's coordinates each texture lies on, when not each on its own. */
	at?: number[];
	/** Which of the batch's texture transforms each of those coordinates takes, when not the one of its place. */
	transforms?: number[];
}

/** How many textures a formula reads. */
export function textureCount(combiner: Combiner): number {
	const formula = `${combiner.colour} ${combiner.alpha} ${combiner.add ?? ''}`;
	return Math.max(...[...formula.matchAll(/\bt(\d)\b/g)].map((m) => Number(m[1]))) + 1;
}

/** The brightness of a colour, by the client's weights. */
const LUMINANCE = 'dot(t1.rgb, vec3(0.3, 0.59, 0.11))';

const DIMMED = 'mix(t0.rgb * t1.rgb * CLIENT_DOUBLE, t0.rgb, t0.a)';
const SHARE = 'clamp(t2.a * weight2, 0.0, 1.0)';
const FADED = 'mix(mix(t0, t1, clamp(weight1, 0.0, 1.0)), t2, clamp(weight2, 0.0, 1.0))';

/**
 * As in the client's combiners_uber pixel shader (the cases of its switch on the shader, which are the names' places in
 * the client's table). Those not listed here aren't drawn yet: their batches show the first texture alone.
 * Guild, Guild_NoBorder and Guild_Opaque aren't drawn on purpose: they lay a guild's colour, border and emblem
 * (runtime textures 15-17, six in all) on cloaks, tabards, standards and the like, and there are no guilds here.
 */
export const COMBINERS: Partial<Record<PixelShader, Combiner>> = {
	// cases 15, 19, 25 and 27 of combiners_uber_3_3
	Combiners_Opaque_Mod2xNA_Alpha_Add: { colour: DIMMED, alpha: '1.0', add: 't2.rgb * t2.a * weight2' },
	Combiners_Opaque_Mod2xNA_Alpha_3s: { colour: 'mix(t0.rgb * t1.rgb * CLIENT_DOUBLE, t2.rgb, t2.a)', alpha: '1.0' },
	// The third takes its share of the surface, and glows with it unlit (UnshAlpha: unshaded).
	Combiners_Opaque_Mod2xNA_Alpha_UnshAlpha: { colour: `${DIMMED} * (1.0 - ${SHARE})`, alpha: '1.0', add: `t2.rgb * ${SHARE}` },
	Combiners_Opaque_Mod2xNA_Alpha_Alpha: { colour: 'mix(mix(t0.rgb * t1.rgb * CLIENT_DOUBLE, t2.rgb, t2.a), t0.rgb, t0.a)', alpha: '1.0' },
	// case 24: opaque whatever the first's weight, which scales what it adds
	Combiners_Opaque_Mod_Add_Wgt: { colour: 'mix(t0.rgb, t1.rgb, t1.a)', alpha: '1.0', add: 't0.rgb * t0.a * weight0' },
	// combiners_mod_dual_crossfade and combiners_mod_masked_dual_crossfade: three textures on the first coordinates,
	// crossfaded by their weights; the mask on the second, moved by the batch's fourth transform
	Combiners_Mod_Dual_Crossfade: { colour: `${FADED}.rgb`, alpha: `${FADED}.a`, at: [0, 0, 0] },
	Combiners_Mod_Masked_Dual_Crossfade: { colour: `${FADED}.rgb`, alpha: `${FADED}.a * t3.a`, at: [0, 0, 0, 1], transforms: [0, 3] },
	// cases 0 and 1, of one texture: drawn here only for a reflected or edge-faded one
	Combiners_Opaque: { colour: 't0.rgb', alpha: '1.0' },
	Combiners_Mod: { colour: 't0.rgb', alpha: 't0.a' },
	// case 2
	Combiners_Opaque_Mod: { colour: 't0.rgb * t1.rgb', alpha: 't1.a' },
	// case 3
	Combiners_Opaque_Mod2x: { colour: 't0.rgb * t1.rgb * CLIENT_DOUBLE', alpha: 't1.a * 2.0' },
	// case 4
	Combiners_Opaque_Mod2xNA: { colour: 't0.rgb * t1.rgb * CLIENT_DOUBLE', alpha: '1.0' },
	// case 5
	Combiners_Opaque_Opaque: { colour: 't0.rgb * t1.rgb', alpha: '1.0' },
	// case 6
	Combiners_Mod_Mod: { colour: 't0.rgb * t1.rgb', alpha: 't0.a * t1.a' },
	// combiners_mod_mod_depth: the same, and the client writes the depth aside too, which shows nothing
	Combiners_Mod_Mod_Depth: { colour: 't0.rgb * t1.rgb', alpha: 't0.a * t1.a' },
	// case 7
	Combiners_Mod_Mod2x: { colour: 't0.rgb * t1.rgb * CLIENT_DOUBLE', alpha: 't0.a * t1.a * 2.0' },
	// case 8
	Combiners_Mod_Add: { colour: 't0.rgb', alpha: 't0.a + t1.a', add: 't1.rgb' },
	// case 9
	Combiners_Mod_Mod2xNA: { colour: 't0.rgb * t1.rgb * CLIENT_DOUBLE', alpha: 't0.a' },
	// case 10
	Combiners_Mod_AddNA: { colour: 't0.rgb', alpha: 't0.a', add: 't1.rgb' },
	// case 11
	Combiners_Mod_Opaque: { colour: 't0.rgb * t1.rgb', alpha: 't0.a' },
	// case 12
	Combiners_Opaque_Mod2xNA_Alpha: { colour: 'mix(t0.rgb * t1.rgb * CLIENT_DOUBLE, t0.rgb, t0.a)', alpha: '1.0' },
	// case 13
	Combiners_Opaque_AddAlpha: { colour: 't0.rgb', alpha: '1.0', add: 't1.rgb * t1.a' },
	// case 14
	Combiners_Opaque_AddAlpha_Alpha: { colour: 't0.rgb', alpha: '1.0', add: 't1.rgb * t1.a * (1.0 - t0.a)' },
	// case 16
	Combiners_Mod_AddAlpha: { colour: 't0.rgb', alpha: 't0.a', add: 't1.rgb * t1.a' },
	// case 17
	Combiners_Mod_AddAlpha_Alpha: { colour: 't0.rgb', alpha: `t0.a + t1.a * ${LUMINANCE}`, add: 't1.rgb * t1.a * (1.0 - t0.a)' },
	// case 18
	Combiners_Opaque_Alpha_Alpha: { colour: 'mix(mix(t0.rgb, t1.rgb, t1.a), t0.rgb, t0.a)', alpha: '1.0' },
	// case 20
	Combiners_Opaque_AddAlpha_Wgt: { colour: 't0.rgb', alpha: '1.0', add: 't1.rgb * t1.a * weight1' },
	// case 21
	Combiners_Mod_Add_Alpha: { colour: 't0.rgb', alpha: 't0.a + t1.a', add: 't1.rgb * (1.0 - t0.a)' },
	// case 22
	Combiners_Opaque_ModNA_Alpha: { colour: 'mix(t0.rgb * t1.rgb, t0.rgb, t0.a)', alpha: '1.0' },
	// case 23
	Combiners_Mod_AddAlpha_Wgt: { colour: 't0.rgb', alpha: 't0.a', add: 't1.rgb * t1.a * weight1' },
	// case 29
	Combiners_Opaque_Alpha: { colour: 'mix(t0.rgb, t1.rgb, t1.a)', alpha: '1.0' },
	// combiners_mod_depth: one texture
	Combiners_Mod_Depth: { colour: 't0.rgb', alpha: 't0.a' },
};
