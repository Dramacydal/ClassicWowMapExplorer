/**
 * Which of the client's shaders draw a model batch, from the shader id its skin names: the client's own table of effects
 * (the same, byte for byte, in the Pandaria Classic and WoW Forever clients) and its choice for an id of two operations
 * (those clients' code, and the decompiled Cataclysm client's M2Shader.cpp). The names, which the newer clients no longer
 * hold, are that source's, and past it wow.export's.
 */

/** By the client's pixel shader number: the case its combiners_uber shader switches on. */
const PIXEL_SHADERS = [
	'Combiners_Opaque', 'Combiners_Mod', 'Combiners_Opaque_Mod', 'Combiners_Opaque_Mod2x', 'Combiners_Opaque_Mod2xNA',
	'Combiners_Opaque_Opaque', 'Combiners_Mod_Mod', 'Combiners_Mod_Mod2x', 'Combiners_Mod_Add', 'Combiners_Mod_Mod2xNA',
	'Combiners_Mod_AddNA', 'Combiners_Mod_Opaque', 'Combiners_Opaque_Mod2xNA_Alpha', 'Combiners_Opaque_AddAlpha',
	'Combiners_Opaque_AddAlpha_Alpha', 'Combiners_Opaque_Mod2xNA_Alpha_Add', 'Combiners_Mod_AddAlpha',
	'Combiners_Mod_AddAlpha_Alpha', 'Combiners_Opaque_Alpha_Alpha', 'Combiners_Opaque_Mod2xNA_Alpha_3s',
	'Combiners_Opaque_AddAlpha_Wgt', 'Combiners_Mod_Add_Alpha', 'Combiners_Opaque_ModNA_Alpha', 'Combiners_Mod_AddAlpha_Wgt',
	'Combiners_Opaque_Mod_Add_Wgt', 'Combiners_Opaque_Mod2xNA_Alpha_UnshAlpha', 'Combiners_Mod_Dual_Crossfade',
	'Combiners_Opaque_Mod2xNA_Alpha_Alpha', 'Combiners_Mod_Masked_Dual_Crossfade', 'Combiners_Opaque_Alpha',
	'Guild', 'Guild_NoBorder', 'Guild_Opaque', 'Combiners_Mod_Depth', 'Illum', 'Combiners_Mod_Mod_Mod_Const',
	'Combiners_Mod_Mod_Depth',
] as const;

/** By the client's vertex shader number. */
const VERTEX_SHADERS = [
	'Diffuse_T1', 'Diffuse_Env', 'Diffuse_T1_T2', 'Diffuse_T1_Env', 'Diffuse_Env_T1', 'Diffuse_Env_Env', 'Diffuse_T1_Env_T1',
	'Diffuse_T1_T1', 'Diffuse_EdgeFade_T1', 'Diffuse_T2', 'Diffuse_T1_Env_T2', 'Diffuse_EdgeFade_T1_T2',
	'Diffuse_EdgeFade_Env', 'Diffuse_T1_T2_T1', 'Diffuse_T1_T2_T3', 'Color_T1_T2_T3',
] as const;

export type PixelShader = (typeof PIXEL_SHADERS)[number];
export type VertexShader = (typeof VERTEX_SHADERS)[number];

/** The pixel and vertex shader of each id with the top bit set, by its other bits. */
const SHADER_EFFECTS: [number, number][] = [
	[12, 3], [13, 3], [14, 3], [15, 6], [16, 3], [13, 7], [16, 7], [17, 3], [18, 3], [19, 6], [20, 7], [21, 3], [22, 3],
	[23, 3], [23, 7], [20, 2], [24, 3], [25, 6], [26, 0], [33, 8], [27, 10], [6, 11], [28, 2], [29, 7], [25, 10], [33, 12],
	[30, 13], [31, 2], [32, 13], [34, 7], [35, 14], [35, 15], [0, 0], [7, 11], [1, 8], [36, 11],
];

/** Null for an id past the table. */
export function m2Shaders(shaderId: number, textureCount: number): { pixel: PixelShader; vertex: VertexShader } | null {
	if (shaderId & 0x8000) {
		const effect = SHADER_EFFECTS[shaderId & 0x7fff];
		return effect ? { pixel: PIXEL_SHADERS[effect[0]], vertex: VERTEX_SHADERS[effect[1]] } : null;
	}
	return { pixel: PIXEL_SHADERS[pixelByOps(shaderId, textureCount)], vertex: VERTEX_SHADERS[vertexByOps(shaderId, textureCount)] };
}

/** An id without the top bit holds the two textures' operations: the first's in bits 4-6, the second's in bits 0-2. */
function pixelByOps(shaderId: number, textureCount: number): number {
	const first = (shaderId >> 4) & 7, second = shaderId & 7;
	if (textureCount === 1) return first ? 1 : 0;
	if (first) return ({ 0: 11, 3: 8, 4: 7, 6: 9, 7: 10 } as Record<number, number>)[second] ?? 6;
	return ({ 0: 5, 3: 13, 4: 3, 6: 4, 7: 13 } as Record<number, number>)[second] ?? 2;
}

function vertexByOps(shaderId: number, textureCount: number): number {
	const firstEnvironment = shaderId & 0x80;
	if (textureCount === 1) return firstEnvironment ? 1 : shaderId & 0x4000 ? 9 : 0;
	if (firstEnvironment) return shaderId & 8 ? 5 : 4;
	if (shaderId & 8) return 3;
	return shaderId & 0x4000 ? 2 : 7;
}
