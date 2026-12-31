import * as THREE from 'three';
import type { ModelMaterial } from '../explorer/objects';
import { Blend } from '../formats/m2';
import { setNoShadow } from './shadows';
import { applyTerrainShadow } from './terrainShadow';
import { assemble, type ShaderPart } from './shaders/assemble';
import { colour } from './shaders/colour';
import { COMBINERS, textureCount } from './shaders/combiners';
import { VERTEX } from './shaders/vertex';
import { layers } from './shaders/parts/layers';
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

/** The parts that draw a batch's textures as its shaders do, or none when they aren't drawn yet. */
function layered(m: ModelMaterial, others: (THREE.Texture | null)[]): ShaderPart[] {
	const combiner = m.layers && COMBINERS[m.layers.pixel];
	const coordinates = m.layers && VERTEX[m.layers.vertex];
	if (!combiner || !coordinates) return [];
	const name = m.layers!.pixel;
	// Every texture the formula reads has to be there and laid.
	const count = textureCount(combiner);
	const laid = Array.from({ length: count }, (_, i) => combiner.at?.[i] ?? i);
	const textures = others.slice(0, count - 1);
	if (Math.max(...laid) >= coordinates.sources.length || textures.length < count - 1 || !textures.every(Boolean)) return [];
	// Only what is blended fades: the alpha test and opaque surfaces go by the textures alone.
	const fade = !!coordinates.edgeFade && m.blend !== Blend.Opaque && m.blend !== Blend.AlphaKey;
	const speeds = m.layers!.scrolls ?? [];
	const scrolling = coordinates.sources.some((source, i) => i > 0 && i <= Math.max(...laid) && (source === 't1' || source === 't2') && speeds[i]);
	const weights = { value: new THREE.Vector3(...(m.layers!.weights ?? [1, 1, 1])) };
	return [...(scrolling ? [time] : []), colour(), layers(name, combiner, coordinates, textures as THREE.Texture[], speeds, fade, weights)];
}

/**
 * A material for one M2 or WMO batch, following the file's blend mode and flags. others: the
 * textures of m.layers. baked: the
 * geometry has a 'baked' attribute (WMO interior lighting), see the bakedLight part. skin: the
 * model is animated on the GPU (see the skinning part).
 */
export function createModelMaterial(m: ModelMaterial, texture: THREE.Texture | null, baked: boolean, skin: SkinUniforms | null = null, others: (THREE.Texture | null)[] = []): THREE.Material {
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
	const drawn = texture ? layered(m, others) : [];
	const parts = baked && material instanceof THREE.MeshLambertMaterial ? [bakedLight, ...drawn] : [...animation(skin, m.uvScroll ?? null), ...drawn];
	assemble(material, parts);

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
