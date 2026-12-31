import * as THREE from 'three';
import type { ModelMaterial } from '../explorer/objects';
import { Blend } from '../formats/m2';
import { setNoShadow } from './shadows';
import { applyTerrainShadow } from './terrainShadow';
import { assemble, type ShaderPart } from './shaders/assemble';
import { bakedLight } from './shaders/parts/bakedLight';
import { skinning, type SkinUniforms } from './shaders/parts/skinning';
import { time } from './shaders/parts/time';
import { uvScroll } from './shaders/parts/uvScroll';

export { unlitView } from './shaders/parts/bakedLight';
export type { SkinUniforms } from './shaders/parts/skinning';

/** The parts that move a model: its bones and its texture's scroll. */
function animation(skin: SkinUniforms | null, scroll: [number, number] | null): ShaderPart[] {
	if (!skin && !scroll) return [];
	return [time, ...(skin ? [skinning(skin)] : []), ...(scroll ? [uvScroll(scroll)] : [])];
}

/**
 * A material for one M2 or WMO batch, following the file's blend mode and flags. baked: the
 * geometry has a 'baked' attribute (WMO interior lighting), see the bakedLight part. skin: the
 * model is animated on the GPU (see the skinning part).
 */
export function createModelMaterial(m: ModelMaterial, texture: THREE.Texture | null, baked: boolean, skin: SkinUniforms | null = null): THREE.Material {
	// Collision-only triangles are never drawn, but still ray-cast (ray casts don't look at visible).
	if (m.collision) return new THREE.MeshBasicMaterial({ visible: false });
	const params: THREE.MeshLambertMaterialParameters = {
		map: texture,
		color: texture ? 0xffffff : 0x8a8a80,
		side: m.twoSided ? THREE.DoubleSide : THREE.FrontSide,
		fog: !m.unfogged,
		opacity: m.opacity,
		transparent: m.opacity < 1,
	};
	const material = m.unlit ? new THREE.MeshBasicMaterial(params) : new THREE.MeshLambertMaterial(params);
	// A building's baked light, or a model's movement: nothing has both.
	assemble(material, baked && material instanceof THREE.MeshLambertMaterial ? [bakedLight] : animation(skin, m.uvScroll ?? null));

	switch (m.blend) {
		case Blend.Opaque:
			break;
		case Blend.AlphaKey:
			material.alphaTest = 0.5;
			break;
		case Blend.Alpha:
			material.transparent = true;
			material.depthWrite = false;
			break;
		case Blend.NoAlphaAdd:
		case Blend.Add:
		case Blend.BlendAdd:
			material.transparent = true;
			material.depthWrite = false;
			material.blending = THREE.AdditiveBlending;
			break;
		case Blend.Mod:
		case Blend.Mod2x:
			material.transparent = true;
			material.depthWrite = false;
			material.blending = THREE.CustomBlending;
			material.blendSrc = THREE.DstColorFactor;
			material.blendDst = m.blend === Blend.Mod2x ? THREE.SrcColorFactor : THREE.ZeroFactor;
			break;
	}
	if (material.transparent || m.unlit) setNoShadow(material);
	if (material instanceof THREE.MeshLambertMaterial) applyTerrainShadow(material);
	return material;
}

/** What the sun's shadow pass draws a GPU-skinned model with, so its shadow moves with it. */
export function createSkinnedDepthMaterial(skin: SkinUniforms): THREE.MeshDepthMaterial {
	const material = new THREE.MeshDepthMaterial();
	assemble(material, animation(skin, null));
	return material;
}
