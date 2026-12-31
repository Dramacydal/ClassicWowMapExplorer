import * as THREE from 'three';
import type { ModelMaterial } from '../explorer/objects';
import { Blend } from '../formats/m2';
import { setNoShadow } from './shadows';
import { applyTerrainShadow } from './terrainShadow';
import { assemble, type ShaderPart } from './shaders/assemble';
import { colour, colourMode } from './shaders/colour';
import { COMBINERS, textureCount } from './shaders/combiners';
import { VERTEX } from './shaders/vertex';
import { BUILDINGS } from './shaders/wmo';
import { premultipliedFog } from './shaders/parts/premultipliedFog';
import { parallax } from './shaders/parts/parallax';
import { WMO_SHADER_PARALLAX } from '../formats/wmo';
import { layers } from './shaders/parts/layers';
import { bakedLight } from './shaders/parts/bakedLight';
import { billboard } from './shaders/parts/billboard';
import { skinning, type SkinUniforms } from './shaders/parts/skinning';
import { time } from './shaders/parts/time';
import { uvScroll } from './shaders/parts/uvScroll';
import { uvMove } from './shaders/parts/uvMove';
import { sampleKeys, uvTransform, type Keys } from '../formats/m2Tracks';

export { unlitView } from './shaders/parts/bakedLight';
export type { SkinUniforms } from './shaders/parts/skinning';

/**
 * Sets the colour a material that glows at night (see createModelMaterial) glows with, for a strength 0-1 from
 * nightGlowStrength: the client's, the material's colour, whole, times the strength.
 */
export function setNightGlow(material: THREE.Material, strength: number): void {
	const color = material.userData.nightGlow as [number, number, number] | undefined;
	if (!color || !(material instanceof THREE.MeshLambertMaterial)) return;
	// The client adds the material's colour, whole, times the night's strength to the ambient light; WoW Forever takes the
	// colour linear before it does.
	const k = (colourMode.linear ? 1 : strength) / 255;
	material.emissive.setRGB(color[0] * k, color[1] * k, color[2] * k, THREE.SRGBColorSpace);
	if (colourMode.linear) material.emissive.multiplyScalar(strength);
}

/** The parts that move a model: its bones and its texture's scroll. */
function animation(skin: SkinUniforms | null, scroll: [number, number] | null): ShaderPart[] {
	if (!skin && !scroll) return [];
	return [time, ...(skin ? [skinning(skin)] : []), ...(scroll ? [uvScroll(scroll)] : [])];
}

/** The parts that draw a batch's textures as its shaders do, or none when they aren't drawn yet. */
function layered(m: ModelMaterial, others: (THREE.Texture | null)[], material: THREE.Material): ShaderPart[] {
	// A building's material goes by its shader number, a model's by its shaders' names.
	if (m.wmo?.shader === WMO_SHADER_PARALLAX) return others.length === 5 && others.every(Boolean) ? [colour(), parallax(others as THREE.Texture[])] : [];
	const built = m.wmo && BUILDINGS[m.wmo.shader];
	const combiner = built ? built.combiner : m.layers && COMBINERS[m.layers.pixel];
	const coordinates = built ? built.coordinates : m.layers && VERTEX[m.layers.vertex];
	if (!combiner || !coordinates) return [];
	const name = built ? `wmo${m.wmo!.shader}` : m.layers!.pixel;
	// Every texture the formula reads has to be there and laid.
	const count = textureCount(combiner);
	const laid = Array.from({ length: count }, (_, i) => combiner.at?.[i] ?? i);
	const textures = others.slice(0, count - 1);
	if (Math.max(...laid) >= coordinates.sources.length || textures.length < count - 1 || !textures.every(Boolean)) return [];
	// Only what is blended fades: the alpha test and opaque surfaces go by the textures alone.
	const fade = !!coordinates.edgeFade && m.blend !== Blend.Opaque && m.blend !== Blend.AlphaKey;
	const speeds = (built ? built.speeds : m.layers!.scrolls) ?? [];
	const scrolling = coordinates.sources.some((source, i) => i > 0 && i <= Math.max(...laid) && (source === 't1' || source === 't2') && speeds[i]);
	const weights = { value: weightsAt(m, 0) };
	material.userData.layerWeights = weights;
	return [...(scrolling ? [time] : []), colour(), layers(name, combiner, coordinates, textures as THREE.Texture[], speeds, fade, weights)];
}

/** The first three textures' weights at a time. */
function weightsAt(m: ModelMaterial, time: number, into = new THREE.Vector3()): THREE.Vector3 {
	const [a, b, c] = [0, 1, 2].map((i) => {
		const weight = m.layers?.weights?.[i] ?? 1;
		return typeof weight === 'number' ? weight : sampleKeys(weight, time);
	});
	return into.set(a, b, c);
}

/** The part that moves the layers' textures as their transforms' keys say; a reflected layer takes none, as in the client. */
function moved(m: ModelMaterial, layersDrawn: boolean, material: THREE.Material): ShaderPart[] {
	const sources = (m.layers && VERTEX[m.layers.vertex]?.sources) || [];
	const which = (m.moving ?? []).flatMap((motion, i) => (motion && sources[i] !== 'env' && (i === 0 || layersDrawn) ? [i] : []));
	if (!which.length) return [];
	const matrices = m.moving!.map(() => new THREE.Matrix3());
	material.userData.uvMatrices = matrices;
	return [uvMove(matrices, which)];
}

/** Sets a moving, fading or tinting material to its values at a time (seconds). */
export function animateMaterial(material: THREE.Material, m: ModelMaterial, time: number): void {
	const matrices = material.userData.uvMatrices as THREE.Matrix3[] | undefined;
	m.moving?.forEach((motion, i) => {
		if (motion && matrices) matrices[i].set(...uvTransform(motion, time), 0, 0, 1);
	});
	if (m.fading) {
		const at = (v: Keys | number) => (typeof v === 'number' ? v : sampleKeys(v, time));
		material.opacity = at(m.fading.weight) * at(m.fading.alpha);
		material.visible = material.opacity > 0.004;
	}
	const weights = material.userData.layerWeights as THREE.IUniform<THREE.Vector3> | undefined;
	if (weights) weightsAt(m, time, weights.value);
	if (m.tinting) {
		(material as THREE.MeshBasicMaterial).color.setRGB(sampleKeys(m.tinting, time, 0), sampleKeys(m.tinting, time, 1), sampleKeys(m.tinting, time, 2), THREE.SRGBColorSpace);
	}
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
		transparent: m.opacity < 1 || !!m.fading,
	};
	const material = m.unlit ? new THREE.MeshBasicMaterial(params) : new THREE.MeshLambertMaterial(params);
	// A building's baked light, or a model's movement: nothing has both.
	if (m.tint) material.color.multiply(new THREE.Color().setRGB(...m.tint, THREE.SRGBColorSpace));
	// What glows at night (lit windows) shows its texture brighter, by the colour set in setNightGlow (black until then).
	if (m.nightGlow && material instanceof THREE.MeshLambertMaterial) {
		material.emissive.setRGB(0, 0, 0);
		material.emissiveMap = texture;
		material.userData.nightGlow = [(m.nightGlow >> 16) & 0xff, (m.nightGlow >> 8) & 0xff, m.nightGlow & 0xff];
	}
	const drawn = texture ? layered(m, others, material) : [];
	const parts = baked && material instanceof THREE.MeshLambertMaterial ? [bakedLight, ...drawn] : [...animation(skin, m.uvScroll ?? null), ...(m.billboard ? [billboard] : []), ...drawn, ...(texture ? moved(m, drawn.length > 0, material) : [])];
	assemble(material, m.blend === Blend.BlendAdd ? [...parts, premultipliedFog] : parts);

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
			material.transparent = true;
			material.depthWrite = false;
			material.blending = THREE.AdditiveBlending;
			break;
		case Blend.BlendAdd:
			// The colour is added whole and the alpha only dims what's behind (wowdev.wiki/Rendering, EGxBlend).
			material.transparent = true;
			material.depthWrite = false;
			material.blending = THREE.CustomBlending;
			material.blendSrc = THREE.OneFactor;
			material.blendDst = THREE.OneMinusSrcAlphaFactor;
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
