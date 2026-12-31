import { Blend, M2_MATERIAL_TWO_SIDED, M2_MATERIAL_UNFOGGED, M2_MATERIAL_UNLIT, type M2Batch, type M2File } from '../formats/m2';
import { m2Shaders } from '../formats/m2Shaders';
import type { ModelMaterial } from './objects';

/**
 * How one batch of a model is drawn, as the client has it, or null when nothing of it shows. textures: those the look
 * gives at run time, by the model's texture type.
 */
export function m2Material(m2: Omit<M2File, 'bytes' | 'vertices'>, b: M2Batch, textures?: Readonly<Record<number, number>>): ModelMaterial | null {
	const material = m2.materials[b.materialIndex] ?? { flags: 0, blend: 0 };
	const texture = m2.textures[m2.textureCombos[b.textureComboIndex] ?? -1];
	// The layer's weight by the colour slot's alpha, at the start and as keyed. The batch flag 0x40 keeps the weight out of
	// the batch's alpha, as the MoP Classic and WoW Forever clients have it: the water of the Maelstrom has it.
	const colorAlpha = b.colorIndex >= 0 ? m2.colorAlpha[b.colorIndex] ?? 1 : 1;
	const alphaKeys = b.colorIndex >= 0 ? m2.colorAlphaKeys[b.colorIndex] : undefined;
	const weighed = !(b.flags & 0x40);
	const weight = weighed ? m2.transparency[b.transparencyIndex] ?? 1 : 1;
	const weightKeys = weighed ? m2.transparencyKeys[b.transparencyIndex] : undefined;
	const opacity = weight * colorAlpha;
	const most = (weightKeys ? Math.max(...weightKeys.values) : weight) * (alphaKeys ? Math.max(...alphaKeys.values) : colorAlpha);
	if (most <= 0.01 || b.indexCount === 0) return null;
	const fading = weightKeys || alphaKeys ? { weight: weightKeys ?? weight, alpha: alphaKeys ?? colorAlpha } : undefined;
	const rgb = b.colorIndex >= 0 ? m2.colorRgb[b.colorIndex] : undefined;
	const shaders = b.textureCount <= 4 && (b.shaderId !== 0 || m2.version > 264) ? m2Shaders(b.shaderId, b.textureCount) : null;
	// A masked crossfade's mask, on the second coordinates, goes by the fourth transform.
	const transforms = shaders?.pixel === 'Combiners_Mod_Masked_Dual_Crossfade' ? [0, 3] : [0, 1, 2].slice(0, b.textureCount);
	const motions = transforms.map((slot) => m2.uvMotion[b.uvAnimationIndex + slot]);
	// Runtime textures we can't resolve (hair, capes, ...): hide the part rather than draw it grey.
	if (textures && texture && texture.type !== 0 && !textures[texture.type]) return null;
	const others = Array.from({ length: Math.max(0, b.textureCount - 1) }, (_, k) => m2.textures[m2.textureCombos[b.textureComboIndex + 1 + k] ?? -1]);
	// Of one texture only the reflected, the edge-faded and those laid by the second coordinates need more than the
	// material itself does.
	const alone = !!shaders && b.textureCount === 1 && /Env|EdgeFade|^Diffuse_T2$/.test(shaders.vertex);
	// The first texture may be one given at run time (an item's or a creature's skin); the others are the model's own.
	const given = !!texture && (texture.type === 0 || !!textures?.[texture.type]);
	const several = !!shaders && b.textureCount > 1 && given && others.every((t) => t?.type === 0);
	// Opaque_Mod_Add_Wgt is opaque whatever its first weight, which scales what it adds.
	const weighs = shaders?.pixel !== 'Combiners_Opaque_Mod_Add_Wgt';
	return {
		texture: !texture ? 0 : texture.type === 0 ? texture.fdid : textures?.[texture.type] ?? 0,
		blend: material.blend,
		twoSided: !!(material.flags & M2_MATERIAL_TWO_SIDED),
		// The client lights no model's Mod or Mod2x, whatever its flag says (wowdev.wiki/M2/Rendering, Lighting Modes).
		unlit: !!(material.flags & M2_MATERIAL_UNLIT) || material.blend === Blend.Mod || material.blend === Blend.Mod2x,
		unfogged: !!(material.flags & M2_MATERIAL_UNFOGGED),
		opacity: weighs ? opacity : 1,
		// Mod and Mod2x have a colour of the client's own instead of the batch's: white, and half (which its doubling
		// blend turns into a plain multiply).
		tint: material.blend === Blend.Mod2x ? [0.5, 0.5, 0.5] : material.blend !== Blend.Mod && rgb?.some((c) => c < 0.999) ? rgb : undefined,
		fading: weighs ? fading : undefined,
		tinting: b.colorIndex >= 0 && material.blend !== Blend.Mod && material.blend !== Blend.Mod2x ? m2.colorRgbKeys[b.colorIndex] : undefined,
		moving: motions.some(Boolean) ? motions : undefined,
		uvScroll: m2.uvScroll[b.uvAnimationIndex] ?? undefined,
		layers: alone ? { ...shaders!, textures: [] } : several ? {
			...shaders!,
			textures: others.map((t) => t.fdid),
			scrolls: transforms.map((slot) => m2.uvScroll[b.uvAnimationIndex + slot] ?? undefined),
			// The client's formulas take the textures' own weights only for a batch flagged 0x40, else 1.
			weights: [0, 1, 2].map((k) => (weighed ? 1 : m2.transparencyKeys[b.transparencyIndex + k] ?? m2.transparency[b.transparencyIndex + k] ?? 1)),
		} : undefined,
	};
}
