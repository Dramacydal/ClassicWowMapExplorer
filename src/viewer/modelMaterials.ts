import * as THREE from 'three';
import type { ModelMaterial } from '../explorer/objects';
import { liquidTime } from './terrainMaterials';
import { sampleKeys, uvTransform, type Keys, type UvMotion, Blend } from '../formats/m2';
import { setNoShadow } from './shadows';
import { applyTerrainShadow } from './terrainShadow';

/** Shared uniforms for a skinned model: its bone texture and loop. */
export interface SkinUniforms {
	uBoneTex: THREE.IUniform<THREE.Texture>;
	/** Instanced models: Stand and Walk, as first frame row, frame count, loop length (s). */
	uClips?: THREE.IUniform<THREE.Vector3[]>;
	/**
	 * A single model posed from outside (the walking character): two poses, each the two frame
	 * rows it falls between and how far between them, mixed by uPoseMix (0 all A, 1 all B).
	 */
	uPoseA?: THREE.IUniform<THREE.Vector3>;
	uPoseB?: THREE.IUniform<THREE.Vector3>;
	uPoseMix?: THREE.IUniform<number>;
}

/**
 * Sets the colour a material that glows at night (see createModelMaterial) glows with, for a strength 0-1 from
 * nightGlowStrength: the client's, in the colour's own bytes, the material's colour times the strength, halved.
 */
export function setNightGlow(material: THREE.Material, strength: number): void {
	const color = material.userData.nightGlow as [number, number, number] | undefined;
	if (!color || !(material instanceof THREE.MeshLambertMaterial)) return;
	const k = (strength * 0.5) / 255;
	material.emissive.setRGB(color[0] * k, color[1] * k, color[2] * k, THREE.SRGBColorSpace);
}

/** The coordinates of each layer that a motion can act on, and whether the material has them at all. */
const LAYER_UVS = ['vMapUv', 'vUvSecond', 'vUvThird'];

/**
 * Moves, turns and stretches a material's layers' coordinates by matrices set each frame (animateMaterial). Last in
 * the vertex shader (the fog's chunk), after everything that makes those coordinates.
 */
function applyUvMotion(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, moving: (UvMotion | undefined)[]): void {
	const matrices = moving.map(() => new THREE.Matrix3());
	material.userData.uvMatrices = matrices;
	const layers = moving.flatMap((motion, i) => (motion ? [i] : []));
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		for (const i of layers) shader.uniforms[`uUvMove${i}`] = { value: matrices[i] };
		const declared = layers.map((i) => `uniform mat3 uUvMove${i};`).join('\n');
		const moved = layers.map((i) => `${i ? '' : '#ifdef USE_MAP\n'}\t${LAYER_UVS[i]} = (uUvMove${i} * vec3(${LAYER_UVS[i]}, 1.0)).xy;${i ? '' : '\n#endif'}`).join('\n');
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', `#include <common>\n${declared}`)
			.replace('#include <fog_vertex>', `#include <fog_vertex>\n${moved}`);
	};
	material.customProgramCacheKey = () => `${previousKey()}-uvmove${layers.join('')}`;
}

/** Sets a fading or tinting material to its values at a time (seconds). */
export function animateMaterial(material: THREE.Material, m: ModelMaterial, time: number): void {
	m.moving?.forEach((motion, i) => {
		if (motion) (material.userData.uvMatrices as THREE.Matrix3[])[i].set(...uvTransform(motion, time), 0, 0, 1);
	});
	if (m.fading) {
		const at = (v: Keys | number) => (typeof v === 'number' ? v : sampleKeys(v, time));
		material.opacity = at(m.fading.weight) * at(m.fading.alpha);
		material.visible = material.opacity > 0.004;
	}
	if (m.crossfade) {
		const at = (v: Keys | number) => (typeof v === 'number' ? v : sampleKeys(v, time));
		(material.userData.fadeWeights as THREE.Vector2).set(at(m.crossfade.weights[0]), at(m.crossfade.weights[1]));
	}
	if (m.tinting) {
		(material as THREE.MeshBasicMaterial).color.setRGB(sampleKeys(m.tinting, time, 0), sampleKeys(m.tinting, time, 1), sampleKeys(m.tinting, time, 2), THREE.SRGBColorSpace);
	}
}

/**
 * A material for one M2 or WMO batch, following the file's blend mode and flags. baked: the
 * geometry has a 'baked' attribute (WMO interior lighting), see applyBakedLighting. skin: the
 * model is animated on the GPU (see applyModelAnimation).
 */
export function createModelMaterial(m: ModelMaterial, texture: THREE.Texture | null, baked: boolean, skin: SkinUniforms | null = null, mask: THREE.Texture | null = null, multiply: THREE.Texture | null = null, third: THREE.Texture | null = null, parallax?: (THREE.Texture | null)[]): THREE.Material {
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
	if (m.tint) material.color.multiply(new THREE.Color().setRGB(...m.tint, THREE.SRGBColorSpace));
	// What glows at night (lit windows) shows its texture brighter, by the colour set in setNightGlow (black until then).
	if (m.nightGlow && material instanceof THREE.MeshLambertMaterial) {
		material.emissive.setRGB(0, 0, 0);
		material.emissiveMap = texture;
		material.userData.nightGlow = [(m.nightGlow >> 16) & 0xff, (m.nightGlow >> 8) & 0xff, m.nightGlow & 0xff];
	}
	if (baked && material instanceof THREE.MeshLambertMaterial) applyBakedLighting(material);
	else if (skin || m.uvScroll || m.environment || m.billboard) applyModelAnimation(material, skin, m.uvScroll ?? null, !!m.environment, mask, m.blend, !!m.billboard);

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
	if (m.glint && multiply) applyGlint(material, multiply, m.glint);
	if (m.addWhole) applyWholeTexture(material);
	if (m.edgeFade && material.transparent) applyEdgeFade(material);
	if (m.secondUv) applySecondCoordinates(material);
	if (m.crossfade && parallax?.every(Boolean)) applyCrossfade(material, parallax as THREE.Texture[], m.crossfade);
	else if (m.wmoLayers && parallax?.every(Boolean)) applyBuildingLayers(material, parallax as THREE.Texture[], m.wmoLayers.shader);
	else if (multiply && m.alphaSum) applyAlphaSum(material, multiply, !!m.alphaSum.byColour);
	else if (parallax?.every(Boolean)) applyParallax(material, parallax as THREE.Texture[]);
	else if (multiply && third && m.envMetal) applyEnvMetal(material, multiply, third);
	else if (multiply && m.shine) applyShine(material, multiply, !!m.shine.tinted);
	else if (multiply && m.reflected) applyReflectedLayers(material, multiply, third, m.reflected);
	// A glint's texture comes in the same slot, and is added above rather than multiplied in.
	else if (multiply && !m.glint) (m.layer ? applyBlendLayer : applySecondLayer)(material, multiply, m);
	if (m.moving) applyUvMotion(material, m.moving);
	if (m.blend === Blend.BlendAdd) applyPremultipliedFog(material);
	if (material.transparent || m.unlit) setNoShadow(material);
	if (material instanceof THREE.MeshLambertMaterial) applyTerrainShadow(material);
	return material;
}

/** Leaves the texture's alpha out, so an added layer goes by its colour, the material's opacity and any mask alone. */
function applyWholeTexture(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', '#ifdef USE_MAP\n\tdiffuseColor.rgb *= texture2D(map, vMapUv).rgb;\n#endif');
	};
	material.customProgramCacheKey = () => `${previousKey()}-whole`;
}

/**
 * The colours of the client's uber shader for a building's material shaders 11, 12, 15 and 17, from its disassembly
 * (t0 the material's texture, t1 the second, t2 the third, w the second vertex colours' alpha), as the surface's lit
 * colour and what it adds unlit. The reflection and the doubling are on encoded colours, as in the entries of the model
 * shaders (the doubled product of t0 and t1 is t0 * t1 / 0.2140411 here); the sum is encoded too.
 *   11 mix(mix(2 t0 t1, t2, sat(t2.a w)), t0, t0.a)
 *   12 t0, and adds t0.a t0 t1 + t2.a w t2
 *   15 mix((1 - t1.a) t1, t0, w), and adds (1 - w) t1.a t1
 *   17 mix(2 t0 t1 + t2 sat(t2.a w), t0, t0.a)
 */
const BUILDING_LAYER_COLOURS: Record<11 | 12 | 15 | 17, { diffuse: string; added?: string }> = {
	11: { diffuse: 'mix(mix(t0.rgb * t1.rgb / 0.2140411, t2.rgb, clamp(t2.a * vLayerWeight, 0.0, 1.0)), t0.rgb, t0.a)' },
	12: { diffuse: 't0.rgb', added: 't0.a * t0.rgb * t1.rgb + t2.a * vLayerWeight * t2.rgb' },
	15: { diffuse: 'mix((1.0 - t1.a) * t1.rgb, t0.rgb, vLayerWeight)', added: '(1.0 - vLayerWeight) * t1.a * t1.rgb' },
	17: { diffuse: 'mix(t0.rgb * t1.rgb / 0.2140411 + t2.rgb * clamp(t2.a * vLayerWeight, 0.0, 1.0), t0.rgb, t0.a)' },
};

/**
 * How far the third texture of a building's shader 11 (MapObjMaskedEnvMetal) is shifted along the first texture
 * coordinate, 0 to 1: the client sets the texture matrix of its second stage, the one for the second coordinates, to
 * a shift of (milliseconds % 10000) * 0.001 * 0.1 (CMapObjRender::ApplyMaterial, the Cataclysm client's source; the
 * other shaders keep the identity), so the mask runs once along the texture in ten seconds. Set by the viewer each frame.
 */
export const buildingMaskScroll: THREE.IUniform<number> = { value: 0 };

/**
 * A building's uber shaders 11, 12, 15 and 17 (see BUILDING_LAYER_COLOURS). The second texture of 11, 12 and 17 is a
 * reflection of the view (the client's formula), the third and, for 15, the second lie on the second coordinates.
 */
function applyBuildingLayers(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, [second, third]: THREE.Texture[], shader: 11 | 12 | 15 | 17): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	const reflected = shader !== 15;
	const { diffuse, added } = BUILDING_LAYER_COLOURS[shader];
	material.onBeforeCompile = (shader_, renderer) => {
		previous.call(material, shader_, renderer);
		Object.assign(shader_.uniforms, { uLayerOne: { value: second }, uLayerTwo: { value: third ?? null }, uMaskScroll: buildingMaskScroll });
		shader_.vertexShader = shader_.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec2 uvSecond;\nattribute float layerWeight;\nvarying vec2 vUvSecond;\nvarying vec2 vUvOne;\nvarying float vLayerWeight;\nuniform float uMaskScroll;')
			.replace('#include <uv_vertex>', `#include <uv_vertex>\n\tvUvSecond = uvSecond${shader === 11 ? ' + vec2(uMaskScroll, 0.0)' : ''};\n\tvLayerWeight = layerWeight;`)
			.replace('#include <project_vertex>', `#include <project_vertex>\n${reflected ? SECOND_REFLECTION.replace('vUvSecond', 'vUvOne') : '\tvUvOne = uvSecond;'}`);
		shader_.fragmentShader = shader_.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vUvSecond;\nvarying vec2 vUvOne;\nvarying float vLayerWeight;\nuniform sampler2D uLayerOne;\nuniform sampler2D uLayerTwo;')
			.replace('#include <map_fragment>', `vec4 t0 = texture2D(map, vMapUv);
	vec4 t1 = texture2D(uLayerOne, vUvOne);
	${reflected ? 'vec4 t2 = texture2D(uLayerTwo, vUvSecond);' : ''}
	diffuseColor.rgb *= ${diffuse};
	${shader === 15 ? 'diffuseColor.a *= t0.a;' : ''}`);
		if (added) shader_.fragmentShader = shader_.fragmentShader.replace('#include <opaque_fragment>', addEncoded(`sRGBTransferOETF(vec4(${added}, 1.0)).rgb`));
	};
	material.customProgramCacheKey = () => `${previousKey()}-buildinglayers-${shader}`;
}

/**
 * Mod_Dual_Crossfade and Mod_Masked_Dual_Crossfade, as the client's combiners shader has them: the first texture mixed
 * into the second, colour and alpha, by the first weight, and that into the third by the second (set each frame, see
 * animateMaterial). The masked form's last texture, on the second coordinates, scales the alpha by its own.
 */
function applyCrossfade(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, [second, third, mask]: THREE.Texture[], how: NonNullable<ModelMaterial['crossfade']>): void {
	const weights = new THREE.Vector2(0, 0);
	material.userData.fadeWeights = weights;
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		Object.assign(shader.uniforms, { uFadeSecond: { value: second }, uFadeThird: { value: third }, uFadeWeights: { value: weights }, uFadeMask: { value: mask ?? null } });
		const masked = !!how.masked;
		if (masked) shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec2 uvSecond;\nvarying vec2 vUvSecond;')
			.replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvUvSecond = uvSecond;');
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', `#include <common>\nuniform sampler2D uFadeSecond;\nuniform sampler2D uFadeThird;\nuniform vec2 uFadeWeights;${masked ? '\nuniform sampler2D uFadeMask;\nvarying vec2 vUvSecond;' : ''}`)
			.replace('#include <map_fragment>', `{
		vec4 faded = mix(mix(texture2D(map, vMapUv), texture2D(uFadeSecond, vMapUv), clamp(uFadeWeights.x, 0.0, 1.0)), texture2D(uFadeThird, vMapUv), clamp(uFadeWeights.y, 0.0, 1.0));
		${masked ? 'faded.a *= texture2D(uFadeMask, vUvSecond).a;' : ''}
		diffuseColor *= faded;
	}`);
	};
	material.customProgramCacheKey = () => `${previousKey()}-crossfade${how.masked ? '-masked' : ''}`;
}

/**
 * Adds a reflection's alpha to the surface's own, before the alpha test, as the client's combiners shader does for
 * Mod_Add_Alpha and, weighed by the reflection's brightness, Mod_AddAlpha_Alpha.
 */
function applyAlphaSum(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, texture: THREE.Texture, byColour: boolean): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	const weight = byColour ? ' * dot(sRGBTransferOETF(plus).rgb, vec3(0.3, 0.59, 0.11))' : '';
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		shader.uniforms.uPlus = { value: texture };
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vUvPlus;')
			.replace('#include <project_vertex>', `#include <project_vertex>\n${SECOND_REFLECTION.replace('vUvSecond', 'vUvPlus')}`);
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vUvPlus;\nuniform sampler2D uPlus;')
			.replace('#include <map_fragment>', `#include <map_fragment>\n\t{\n\t\tvec4 plus = texture2D(uPlus, vUvPlus);\n\t\tdiffuseColor.a = min(diffuseColor.a + plus.a${weight} * opacity, 1.0);\n\t}`);
	};
	material.customProgramCacheKey = () => `${previousKey()}-alphasum${byColour ? '-colour' : ''}`;
}

/**
 * Adds a reflection to the surface after its lighting, summed on encoded colours: the specular of the client's
 * combiners shaders (Opaque_AddAlpha and the like), checked against the game on the Magni diamond of Ironforge.
 */
function applyGlint(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, texture: THREE.Texture, glint: NonNullable<ModelMaterial['glint']>): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	const by = `${glint.whole ? '' : ' * reflected.a'}${glint.hidden ? ' * (1.0 - texture2D(map, vMapUv).a)' : ''}`;
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		Object.assign(shader.uniforms, { uGlint: { value: texture }, uGlintWeight: { value: glint.weight } });
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vGlint;')
			.replace('#include <project_vertex>', `#include <project_vertex>\n${SECOND_REFLECTION.replace('vUvSecond', 'vGlint')}`);
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vGlint;\nuniform sampler2D uGlint;\nuniform float uGlintWeight;');
		if (glint.shade) {
			// Opaque_Mod2xNA_Alpha and Opaque_ModNA_Alpha: the colour by the reflection, where the first texture is
			// see-through. Encoded colours doubled, as linear ones over 0.2140411 (the encoded 0.5).
			const by = glint.shade === 2 ? 'texture2D(uGlint, vGlint).rgb / 0.2140411' : 'texture2D(uGlint, vGlint).rgb';
			const where = glint.hidden ? '1.0 - texture2D(map, vMapUv).a' : '1.0';
			shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>\n\tdiffuseColor.rgb *= mix(vec3(1.0), ${by}, ${where});`);
		} else shader.fragmentShader = shader.fragmentShader
			.replace('#include <opaque_fragment>', `{
		vec4 reflected = texture2D(uGlint, vGlint);
		vec3 sum = sRGBTransferOETF(vec4(outgoingLight, 1.0)).rgb + sRGBTransferOETF(reflected).rgb * uGlintWeight${by};
		outgoingLight = mix(sum / 12.92, pow((sum + 0.055) / 1.055, vec3(2.4)), step(0.04045, sum));
	}
	#include <opaque_fragment>`);
	};
	material.customProgramCacheKey = () => `${previousKey()}-glint${glint.shade ?? ''}${glint.whole ? '-whole' : ''}${glint.hidden ? '-hidden' : ''}`;
}

/** Fog for a colour that is added whole (BlendAdd): only as much of the fog's own colour as the surface covers. */
function applyPremultipliedFog(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', '#include <fog_fragment>\n#ifdef USE_FOG\n\tgl_FragColor.rgb -= fogColor * fogFactor * (1.0 - gl_FragColor.a);\n#endif');
	};
	material.customProgramCacheKey = () => `${previousKey()}-premultiplied-fog`;
}

// The normal in view space, after project_vertex; taken as in ENVIRONMENT_UV.
const VIEW_NORMAL = /* glsl */ `
		vec3 viewNormal = normal;
		#ifdef M2_SKINNED
			viewNormal = mat3(animSkin) * viewNormal;
		#endif
		#ifdef USE_INSTANCING
			viewNormal = mat3(instanceMatrix) * viewNormal;
		#endif
		viewNormal = normalize(mat3(modelViewMatrix) * viewNormal);
`;
// The squared cosine between the normal and the view.
const EDGE_FADE = /* glsl */ `
	{
		${VIEW_NORMAL}
		float facing = dot(viewNormal, normalize(-mvPosition.xyz));
		vEdgeFade = clamp(facing * facing, 0.0, 1.0);
	}
`;
// The second texture's coordinates on a sphere map of the view, as in ENVIRONMENT_UV: the client's formula (its combiners_uber shaders, in a view space looking along +z).
const SECOND_REFLECTION = /* glsl */ `
	{
		${VIEW_NORMAL}
		vec3 secondReflect = reflect(normalize(mvPosition.xyz), viewNormal);
		vUvSecond = 0.5 - secondReflect.xy / (2.0 * length(vec3(secondReflect.xy, secondReflect.z + 1.0)));
	}
`;

/**
 * Multiplies a second texture into the first, colour and alpha, on the model's second texture coordinates (the
 * 'uvSecond' attribute): the shader Combiners_Mod_Mod, or with double Combiners_Mod_Mod2x. The alpha test and
 * blending see the product's alpha.
 */
function applySecondLayer(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, texture: THREE.Texture, m: ModelMaterial): void {
	const double = !!m.multiply2x;
	const alpha = m.multiplyAlpha ?? 'both';
	const scroll = m.multiplyScroll ?? [0, 0];
	// Only what is blended fades: the alpha test and opaque surfaces go by the textures alone.
	const fade = !!m.multiplyEdgeFade && material.transparent;
	// The client doubles the sRGB-encoded colours; here they are linear, so the factor is the one that leaves the
	// first texture as it is where the second is its neutral 0.5 (0.2140411 linear).
	const doubled = !double ? '' : '\n\tdiffuseColor.rgb /= 0.2140411;' + (alpha === 'none' || alpha === 'first' ? '' : '\n\tdiffuseColor.a = min(diffuseColor.a * 2.0, 1.0);');
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	// The product's alpha, the first's alone, the second's alone, or the material's own when neither texture's counts.
	const taken = { both: 'diffuseColor.a * second.a', first: 'diffuseColor.a', second: 'opacity * second.a', none: 'opacity' }[alpha];
	const colour = m.multiplyOver ? 'mix(diffuseColor.rgb, second.rgb, second.a)' : 'diffuseColor.rgb * second.rgb';
	const combined = `{\n\t\tvec4 second = texture2D(uSecond, vUvSecond);\n\t\tdiffuseColor = vec4(${colour}, ${taken});\n\t}`;
	if (m.multiplyAdd) {
		material.onBeforeCompile = (shader, renderer) => {
			previous.call(material, shader, renderer);
			Object.assign(shader.uniforms, { uSecond: { value: texture }, uSecondScroll: { value: new THREE.Vector2(...scroll) }, uSecondTime: liquidTime });
			shader.vertexShader = shader.vertexShader
				.replace('#include <common>', '#include <common>\nattribute vec2 uvSecond;\nvarying vec2 vUvSecond;\nvarying vec2 vSecondSet;\nuniform vec2 uSecondScroll;\nuniform float uSecondTime;')
				.replace('#include <uv_vertex>', `#include <uv_vertex>\n\tvSecondSet = ${m.multiplyFirstUv ? 'uv' : 'uvSecond'};\n\tvUvSecond = vSecondSet + uSecondScroll * uSecondTime;`);
			// A triangle with no second coordinates (all at 0, 0) has nothing added (see applySecondCoordinates).
			shader.fragmentShader = shader.fragmentShader
				.replace('#include <common>', '#include <common>\nvarying vec2 vUvSecond;\nvarying vec2 vSecondSet;\nuniform sampler2D uSecond;')
				.replace('#include <opaque_fragment>', `if (vSecondSet != vec2(0.0)) outgoingLight += texture2D(uSecond, vUvSecond).rgb;\n\t#include <opaque_fragment>`);
		};
		material.customProgramCacheKey = () => `${previousKey()}-secondadd${m.multiplyFirstUv ? '-uv1' : ''}`;
		return;
	}
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		Object.assign(shader.uniforms, { uSecond: { value: texture }, uSecondScroll: { value: new THREE.Vector2(...scroll) }, uSecondTime: liquidTime });
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec2 uvSecond;\nvarying vec2 vUvSecond;\nuniform vec2 uSecondScroll;\nuniform float uSecondTime;')
			.replace('#include <uv_vertex>', `#include <uv_vertex>\n\tvUvSecond = ${m.multiplyFirstUv ? 'uv' : 'uvSecond'} + uSecondScroll * uSecondTime;`);
		if (m.multiplyEnvironment) shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>\n${SECOND_REFLECTION}`);
		if (fade) addEdgeFade(shader);
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vUvSecond;\nuniform sampler2D uSecond;')
			.replace('#include <map_fragment>', `#include <map_fragment>\n\t${combined}${doubled}`);
	};
	material.customProgramCacheKey = () => `${previousKey()}-second${double ? '-2x' : ''}-${alpha}${fade ? '-fade' : ''}${m.multiplyEnvironment ? '-env' : ''}${m.multiplyFirstUv ? '-uv1' : ''}${m.multiplyOver ? '-over' : ''}`;
}

/** Weakens the alpha by how edge-on the surface is seen, in a shader being compiled. */
function addEdgeFade(shader: { vertexShader: string; fragmentShader: string }): void {
	shader.vertexShader = shader.vertexShader
		.replace('#include <common>', '#include <common>\nvarying float vEdgeFade;')
		.replace('#include <project_vertex>', `#include <project_vertex>\n${EDGE_FADE}`);
	shader.fragmentShader = shader.fragmentShader
		.replace('#include <common>', '#include <common>\nvarying float vEdgeFade;')
		.replace('#include <opaque_fragment>', '#include <opaque_fragment>\n\tgl_FragColor.a *= vEdgeFade;');
}

/** Combiners_Mod_Depth over Diffuse_EdgeFade_T1: the alpha weakened by how edge-on the surface is seen. */
function applyEdgeFade(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		addEdgeFade(shader);
	};
	material.customProgramCacheKey = () => `${previousKey()}-edgefade`;
}

/** Lays a material's texture on the model's second texture coordinates (the 'uvSecond' attribute). */
function applySecondCoordinates(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec2 uvSecond;\nvarying vec2 vSecondSet;')
			// What scrolls the layer has moved vMapUv from the first coordinates by now.
			.replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvMapUv += uvSecond - uv;\n\tvSecondSet = uvSecond;');
		// A triangle with no second coordinates (all at 0, 0) has no layer: it could only show one texel whole, flat, and
		// flashing as the layer scrolls (the embers of a burning glaive thrower). Not read from the client.
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vSecondSet;')
			.replace('#include <map_fragment>', 'if (vSecondSet == vec2(0.0)) discard;\n\t#include <map_fragment>');
	};
	material.customProgramCacheKey = () => `${previousKey()}-uv2`;
}

// The entries' colour from the first, second and third textures. The client doubles sRGB-encoded colours, so the
// doubling is by the linear factor as in applySecondLayer.
const REFLECTED_COLOUR: Record<NonNullable<ModelMaterial['reflected']>['entry'], string> = {
	3: 'mix(first.rgb * second.rgb / 0.2140411, first.rgb, first.a)',
	8: 'mix(mix(first.rgb, second.rgb, second.a), first.rgb, first.a)',
	9: 'mix(first.rgb * second.rgb / 0.2140411, thirdTexel.rgb, thirdTexel.a)',
	16: 'mix(first.rgb, second.rgb, second.a)',
	17: 'mix(first.rgb * second.rgb / 0.2140411, first.rgb, first.a) * (1.0 - clamp(thirdTexel.a * uThirdWeight, 0.0, 1.0))',
	20: 'mix(mix(first.rgb * second.rgb / 0.2140411, thirdTexel.rgb, thirdTexel.a), first.rgb, first.a)',
};

/** The opaque_fragment chunk with `added` (encoded colour) summed onto the lit colour, as the client adds a specular. */
const addEncoded = (added: string) => `{
		vec3 sum = sRGBTransferOETF(vec4(outgoingLight, 1.0)).rgb + ${added};
		outgoingLight = mix(sum / 12.92, pow((sum + 0.055) / 1.055, vec3(2.4)), step(0.04045, sum));
	}
	#include <opaque_fragment>`;

/**
 * The layers of the entries 3, 8, 9 and 20 of the game's shader table: the second texture as a reflection of the view,
 * the third on the first coordinates (entry 20: the second ones). Entry 3 adds the third, unlit, by its alpha and weight.
 */
function applyReflectedLayers(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, second: THREE.Texture, third: THREE.Texture | null, how: NonNullable<ModelMaterial['reflected']>): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	const { entry } = how;
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		Object.assign(shader.uniforms, {
			uSecond: { value: second }, uThird: { value: third }, uThirdWeight: { value: how.weight },
			uThirdScroll: { value: new THREE.Vector2(...(how.scroll ?? [0, 0])) }, uThirdTime: liquidTime,
		});
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec2 uvSecond;\nvarying vec2 vUvSecond;\nvarying vec2 vUvThird;\nuniform vec2 uThirdScroll;\nuniform float uThirdTime;')
			.replace('#include <uv_vertex>', `#include <uv_vertex>\n\tvUvThird = ${entry === 20 ? 'uvSecond' : 'uv'} + uThirdScroll * uThirdTime;`)
			.replace('#include <project_vertex>', `#include <project_vertex>\n${SECOND_REFLECTION}`);
		const thirdTexel = entry === 8 || entry === 16 ? '' : '\n\tvec4 thirdTexel = texture2D(uThird, vUvThird);';
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vUvSecond;\nvarying vec2 vUvThird;\nuniform sampler2D uSecond;\nuniform sampler2D uThird;\nuniform float uThirdWeight;')
			.replace('#include <map_fragment>', `vec4 first = texture2D(map, vMapUv);\n\tvec4 second = texture2D(uSecond, vUvSecond);${thirdTexel}\n\tdiffuseColor.rgb *= ${REFLECTED_COLOUR[entry]};`);
		// Entry 17 gives the third its share of the surface unlit, what's left of the layers lit.
		if (entry === 17) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', addEncoded('sRGBTransferOETF(thirdTexel).rgb * clamp(thirdTexel.a * uThirdWeight, 0.0, 1.0)'));
		// Entry 16 adds the first texture unlit, by its own alpha and its weight.
		if (entry === 16) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', addEncoded('sRGBTransferOETF(first).rgb * first.a * uThirdWeight'));
		if (entry === 3) shader.fragmentShader = shader.fragmentShader.replace('#include <opaque_fragment>', addEncoded('sRGBTransferOETF(thirdTexel).rgb * thirdTexel.a * uThirdWeight'));
	};
	material.customProgramCacheKey = () => `${previousKey()}-reflected-${entry}`;
}

/**
 * Adds a building's reflection, unlit, by the alpha of its first texture: MapObjEnv, and with tinted MapObjEnvMetal,
 * which tints it by the first. The sum is of sRGB-encoded colours, as the client's framebuffer has them.
 */
function applyShine(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, reflection: THREE.Texture, tinted: boolean): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		shader.uniforms.uSecond = { value: reflection };
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vUvSecond;')
			.replace('#include <project_vertex>', `#include <project_vertex>\n${RAW_REFLECTION}`);
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vUvSecond;\nuniform sampler2D uSecond;')
			.replace('#include <opaque_fragment>', `{
		vec4 first = texture2D(map, vMapUv);
		vec3 added = sRGBTransferOETF(texture2D(uSecond, vUvSecond)).rgb * first.a${tinted ? ' * sRGBTransferOETF(first).rgb' : ''};
		vec3 sum = sRGBTransferOETF(vec4(outgoingLight, 1.0)).rgb + added;
		outgoingLight = mix(sum / 12.92, pow((sum + 0.055) / 1.055, vec3(2.4)), step(0.04045, sum));
	}
	#include <opaque_fragment>`);
	};
	material.customProgramCacheKey = () => `${previousKey()}-shine${tinted ? '-tinted' : ''}`;
}

/**
 * A building's two layers and their reflection, MapObjTwoLayerEnvMetal (the client's shader 7): the second texture, on
 * the second coordinates, under the first by the vertices' weight of the first, and the third, a reflection of the view
 * (its x and y as they are), added unlit by the mixed colour and alpha. The formula is the uber pixel shader's case 7; the
 * coordinates are those the MoP client's material setup gives the shader (first, second, raw reflection).
 */
function applyEnvMetal(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, second: THREE.Texture, reflection: THREE.Texture): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		Object.assign(shader.uniforms, { uSecond: { value: second }, uThird: { value: reflection } });
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute float layerWeight;\nattribute vec2 uvSecond;\nvarying float vLayerWeight;\nvarying vec2 vUvLayer;\nvarying vec2 vUvSecond;')
			.replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvLayerWeight = layerWeight;\n\tvUvLayer = uvSecond;')
			.replace('#include <project_vertex>', `#include <project_vertex>\n${RAW_REFLECTION}`);
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying float vLayerWeight;\nvarying vec2 vUvLayer;\nvarying vec2 vUvSecond;\nuniform sampler2D uSecond;\nuniform sampler2D uThird;')
			.replace('#include <map_fragment>', 'vec4 layers = mix(texture2D(uSecond, vUvLayer), texture2D(map, vMapUv), vLayerWeight);\n\tdiffuseColor.rgb *= layers.rgb;')
			.replace('#include <opaque_fragment>', `{
		vec3 added = sRGBTransferOETF(layers).rgb * layers.a * sRGBTransferOETF(texture2D(uThird, vUvSecond)).rgb;
		vec3 sum = sRGBTransferOETF(vec4(outgoingLight, 1.0)).rgb + added;
		outgoingLight = mix(sum / 12.92, pow((sum + 0.055) / 1.055, vec3(2.4)), step(0.04045, sum));
	}
	#include <opaque_fragment>`);
	};
	material.customProgramCacheKey = () => `${previousKey()}-envmetal`;
}

// MapObjEnv and MapObjEnvMetal take the reflected view's x and y as they are (the vertex shader
// MapObjDiffuse_T1_Refl; the client's uber vertex shader has this form), the texture repeating.
const RAW_REFLECTION = /* glsl */ `
	{
		${VIEW_NORMAL}
		vUvSecond = reflect(normalize(mvPosition.xyz), viewNormal).xy;
	}
`;

/**
 * MapObjParallax, as the client's uber shader (its case 22) has it: the layers lie a quarter and a half of a texture's
 * width under the surface, times the mask's red, so they are read further along the view. Where the mask's green is, the
 * base covers them; the first texture covers all by the vertices' alpha ('layerWeight'). Added on top, unlit: the
 * reflection by the base's alpha, the second layer by its own, and the base by the mask's blue. Mixed in gamma space.
 */
function applyParallax(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, [reflection, base, shallow, deep, mask]: THREE.Texture[]): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		Object.assign(shader.uniforms, { uReflection: { value: reflection }, uBase: { value: base }, uShallow: { value: shallow }, uDeep: { value: deep }, uMask: { value: mask } });
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec2 uvSecond;\nattribute vec2 uvThird;\nattribute float layerWeight;\nvarying vec2 vUvSecond;\nvarying vec2 vUvThird;\nvarying float vLayerWeight;\nvarying vec3 vSurface;\nvarying vec3 vSurfaceNormal;')
			.replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvUvSecond = uvSecond;\n\tvUvThird = uvThird;\n\tvLayerWeight = layerWeight;')
			.replace('#include <project_vertex>', `#include <project_vertex>\n\t{\n${VIEW_NORMAL}\t\tvSurface = mvPosition.xyz;\n\t\tvSurfaceNormal = viewNormal;\n\t}`);
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vUvSecond;\nvarying vec2 vUvThird;\nvarying float vLayerWeight;\nvarying vec3 vSurface;\nvarying vec3 vSurfaceNormal;\nuniform sampler2D uReflection;\nuniform sampler2D uBase;\nuniform sampler2D uShallow;\nuniform sampler2D uDeep;\nuniform sampler2D uMask;')
			.replace('#include <map_fragment>', PARALLAX_LAYERS)
			.replace('#include <opaque_fragment>', `{
		vec3 sum = sRGBTransferOETF(vec4(outgoingLight, 1.0)).rgb + parallaxAdded;
		outgoingLight = mix(sum / 12.92, pow((sum + 0.055) / 1.055, vec3(2.4)), step(0.04045, sum));
	}
	#include <opaque_fragment>`);
	};
	material.customProgramCacheKey = () => `${previousKey()}-parallax`;
}

// The view is taken into the surface's own axes, which the second coordinates' derivatives give, to shift the layers.
const PARALLAX_LAYERS = /* glsl */ `
	vec3 parallaxAdded;
	{
		vec3 n = normalize(vSurfaceNormal);
		vec3 view = normalize(vSurface);
		vec3 acrossX = dFdx(vSurface), acrossY = dFdy(vSurface);
		vec2 uvX = dFdx(vUvSecond), uvY = dFdy(vUvSecond);
		vec3 sideX = cross(acrossY, n), sideY = cross(n, acrossX);
		vec3 tangent = sideX * uvX.x + sideY * uvY.x;
		vec3 bitangent = sideX * uvX.y + sideY * uvY.y;
		float frame = inversesqrt(max(max(dot(tangent, tangent), dot(bitangent, bitangent)), 1e-20));
		vec2 slope = vec2(dot(tangent, view), dot(bitangent, view)) * frame / min(dot(n, view), -0.05);
		vec4 mask = sRGBTransferOETF(texture2D(uMask, vUvSecond));
		vec4 shallow = sRGBTransferOETF(texture2D(uShallow, vUvSecond - slope * mask.r * 0.25));
		vec4 deep = sRGBTransferOETF(texture2D(uDeep, vUvThird - slope * mask.r * 0.5));
		vec4 base = sRGBTransferOETF(texture2D(uBase, vUvSecond));
		vec4 top = sRGBTransferOETF(texture2D(map, vMapUv));
		vec3 colour = mix(shallow.rgb * shallow.a + deep.rgb, base.rgb, mask.g);
		vec3 gloss = base.rgb * base.a;
		colour = mix(colour, top.rgb, vLayerWeight);
		gloss = mix(gloss, top.rgb * top.a, vLayerWeight);
		vec3 reflected = sRGBTransferOETF(texture2D(uReflection, reflect(view, n).xy)).rgb;
		parallaxAdded = reflected * gloss + (deep.rgb * deep.a * (1.0 - mask.g) + base.rgb * mask.b) * (1.0 - vLayerWeight);
		diffuseColor.rgb *= mix(colour / 12.92, pow((colour + 0.055) / 1.055, vec3(2.4)), step(0.04045, colour));
	}
`;

/**
 * Lays a building's second texture over the first on the second texture coordinates, where the vertices' weight of the
 * first ('layerWeight') leaves it room: MapObjTwoLayerDiffuse, where the second also goes by its own alpha, or with
 * m.layerOpaque MapObjTwoLayerDiffuseOpaque, where it doesn't.
 */
function applyBlendLayer(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial, texture: THREE.Texture, m: ModelMaterial): void {
	const previous = material.onBeforeCompile;
	const previousKey = material.customProgramCacheKey.bind(material);
	const cover = m.layerOpaque ? 'second.rgb' : 'mix(diffuseColor.rgb, second.rgb, second.a)';
	material.onBeforeCompile = (shader, renderer) => {
		previous.call(material, shader, renderer);
		shader.uniforms.uSecond = { value: texture };
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec2 uvSecond;\nattribute float layerWeight;\nvarying vec2 vUvSecond;\nvarying float vLayerWeight;')
			.replace('#include <uv_vertex>', '#include <uv_vertex>\n\tvUvSecond = uvSecond;\n\tvLayerWeight = layerWeight;');
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec2 vUvSecond;\nvarying float vLayerWeight;\nuniform sampler2D uSecond;')
			.replace('#include <map_fragment>', `#include <map_fragment>\n\t{\n\t\tvec4 second = texture2D(uSecond, vUvSecond);\n\t\tdiffuseColor.rgb = mix(${cover}, diffuseColor.rgb, vLayerWeight);\n\t}`);
	};
	material.customProgramCacheKey = () => `${previousKey()}-layer${m.layerOpaque ? '-opaque' : ''}`;
}

// Point lights (the torch) are summed first in lights_fragment_begin; snapshot them before the
// spot and directional lights are added, so interiors can keep the torch but drop the sun.
const LIGHTS_BEGIN_WITH_TORCH = THREE.ShaderChunk.lights_fragment_begin.replace(
	'#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )',
	'vec3 torchDirect = reflectedLight.directDiffuse;\n#if ( NUM_SPOT_LIGHTS > 0 ) && defined( RE_Direct )',
);

/** 1 in the flat, unlit view (ViewSettings.unlit), where interiors set their baked lighting aside too. */
export const unlitView: THREE.IUniform<number> = { value: 0 };

/**
 * WMO interiors are lit by baked vertex colours, not the sun: per vertex, baked.a blends from
 * normal lighting (0) to baked.rgb as the ambient light plus only the torch as direct light (1).
 */
function applyBakedLighting(material: THREE.MeshLambertMaterial): void {
	material.onBeforeCompile = (shader) => {
		shader.uniforms.uUnlit = unlitView;
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nattribute vec4 baked;\nvarying vec4 vBaked;')
			.replace('#include <begin_vertex>', '#include <begin_vertex>\nvBaked = baked;');
		shader.fragmentShader = shader.fragmentShader
			.replace('#include <common>', '#include <common>\nvarying vec4 vBaked;\nuniform float uUnlit;')
			.replace('#include <lights_fragment_begin>', LIGHTS_BEGIN_WITH_TORCH)
			.replace('#include <lights_fragment_end>', /* glsl */ `#include <lights_fragment_end>
				float bakedWeight = vBaked.a * (1.0 - uUnlit);
				reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, torchDirect, bakedWeight);
				reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, diffuseColor.rgb * vBaked.rgb, bakedWeight);`);
	};
	material.customProgramCacheKey = () => 'wmo-baked';
}

const SKIN_VERTEX_PARS = /* glsl */ `
uniform float uTime;
#ifdef M2_SKINNED
	attribute vec4 boneIndex;
	attribute vec4 boneWeight;
	uniform sampler2D uBoneTex;
	#ifdef M2_POSED
		uniform vec3 uPoseA;
		uniform vec3 uPoseB;
		uniform float uPoseMix;
	#else
		attribute float instancePhase;
		/** 0 standing, 1 walking. */
		attribute float instanceAnim;
		uniform vec3 uClips[2];
	#endif
	mat4 animSkin;
	// Row-major 3x4 bone matrix: three texels per bone, one row of texels per frame.
	mat4 boneFrame(int bone, int frame) {
		vec4 r0 = texelFetch(uBoneTex, ivec2(bone * 3, frame), 0);
		vec4 r1 = texelFetch(uBoneTex, ivec2(bone * 3 + 1, frame), 0);
		vec4 r2 = texelFetch(uBoneTex, ivec2(bone * 3 + 2, frame), 0);
		return mat4(vec4(r0.x, r1.x, r2.x, 0.0), vec4(r0.y, r1.y, r2.y, 0.0), vec4(r0.z, r1.z, r2.z, 0.0), vec4(r0.w, r1.w, r2.w, 1.0));
	}
	// GLSL's mix has no matrix form.
	mat4 mixBones(mat4 a, mat4 b, float t) {
		return a * (1.0 - t) + b * t;
	}
#endif
#ifdef M2_UV_SCROLL
	uniform vec2 uUvScroll;
#endif
#ifdef M2_BILLBOARD
	/** The pivot, and under 2 for none, 2 turned whole to the camera, 3-5 about the model's X, Y or Z alone. */
	attribute vec4 billboard;
#endif
`;

// Turns a billboard about its pivot, so the model's X faces the camera, Y lies to its right and Z up
// (wowdev.wiki/M2#Bones): the view's axes are taken into model space, and what the vertex has along the model's own is
// laid along them, its offset from the pivot and its normal alike. So what follows (lighting, projection, fog) sees the
// turned surface. The axes are found first thing in main(), before the normal is taken.
const BILLBOARD_AXES = /* glsl */ `
#ifdef M2_BILLBOARD
	mat3 turn = mat3(1.0);
	if (billboard.w > 1.5) {
		#ifdef USE_INSTANCING
			mat3 toView = mat3(modelViewMatrix) * mat3(instanceMatrix);
		#else
			mat3 toView = mat3(modelViewMatrix);
		#endif
		// A row vector times a matrix is its transpose, here its inverse but for scale.
		vec3 front = normalize(vec3(0.0, 0.0, 1.0) * toView);
		vec3 right = normalize(vec3(1.0, 0.0, 0.0) * toView);
		vec3 up = normalize(vec3(0.0, 1.0, 0.0) * toView);
		if (billboard.w > 4.5) {
			up = vec3(0.0, 0.0, 1.0);
			front = normalize(front - up * dot(front, up));
			right = cross(up, front);
		} else if (billboard.w > 3.5) {
			right = vec3(0.0, 1.0, 0.0);
			front = normalize(front - right * dot(front, right));
			up = cross(front, right);
		} else if (billboard.w > 2.5) {
			vec3 axis = vec3(1.0, 0.0, 0.0);
			right = normalize(cross(front, axis));
			up = cross(axis, right);
			front = axis;
		}
		turn = mat3(front, right, up);
	}
#endif
`;

const BILLBOARD = /* glsl */ `
#ifdef M2_BILLBOARD
	if (billboard.w > 1.5) {
		vec3 centre = billboard.xyz;
		vec3 offset = position - billboard.xyz;
		#ifdef M2_SKINNED
			centre = (animSkin * vec4(centre, 1.0)).xyz;
			offset *= length(animSkin[0].xyz);
		#endif
		transformed = centre + turn * offset;
	}
#endif
`;

// The texture coordinates of a reflection: the view reflected off the surface, put on a sphere map as the game does
// (wowdev.wiki/M2/.skin). Runs after project_vertex, where mvPosition is the vertex in view space; the normal is the
// attribute, as MeshBasicMaterial doesn't have the chunks that make one, turned by the bones and the instance.
const ENVIRONMENT_UV = /* glsl */ `
#if defined( M2_ENVIRONMENT ) && defined( USE_MAP )
	{
		vec3 envNormal = normal;
		#ifdef M2_SKINNED
			envNormal = mat3(animSkin) * envNormal;
		#endif
		#ifdef USE_INSTANCING
			envNormal = mat3(modelViewMatrix) * (mat3(instanceMatrix) * envNormal);
		#else
			envNormal = mat3(modelViewMatrix) * envNormal;
		#endif
		vec3 envReflect = reflect(normalize(mvPosition.xyz), normalize(envNormal));
		float envScale = 2.0 * length(vec3(envReflect.xy, envReflect.z + 1.0));
		#ifdef M2_ENVIRONMENT_MASK
			vMaskUv = vMapUv;
		#endif
		vMapUv = 0.5 - envReflect.xy / envScale;
	}
#endif
`;

// Blends the bones for this vertex at this instance's point in the loop. Runs first thing in main():
// three's skin chunks sit inside #ifs in some materials (MeshBasic), so they can't host it.
const SKIN_BASE = /* glsl */ `
#if defined( M2_SKINNED ) && defined( M2_POSED )
	animSkin = mat4(0.0);
	float weightSum = 0.0;
	for (int k = 0; k < 4; k++) {
		float w = boneWeight[k];
		if (w <= 0.0) continue;
		int bone = int(boneIndex[k]);
		mat4 pose = mixBones(boneFrame(bone, int(uPoseA.x)), boneFrame(bone, int(uPoseA.y)), uPoseA.z);
		if (uPoseMix > 0.0) pose = mixBones(pose, mixBones(boneFrame(bone, int(uPoseB.x)), boneFrame(bone, int(uPoseB.y)), uPoseB.z), uPoseMix);
		animSkin += w * pose;
		weightSum += w;
	}
	animSkin = weightSum > 0.001 ? animSkin * (1.0 / weightSum) : mat4(1.0);
#elif defined( M2_SKINNED )
	vec3 clip = instanceAnim > 0.5 ? uClips[1] : uClips[0];
	float animFrame = fract((uTime + instancePhase) / clip.z) * clip.y;
	int frameIndex = int(floor(animFrame));
	int frame0 = int(clip.x) + frameIndex;
	int frame1 = int(clip.x) + (frameIndex + 1 >= int(clip.y) ? 0 : frameIndex + 1);
	float frameMix = animFrame - floor(animFrame);
	animSkin = mat4(0.0);
	float weightSum = 0.0;
	for (int k = 0; k < 4; k++) {
		float w = boneWeight[k];
		if (w <= 0.0) continue;
		int bone = int(boneIndex[k]);
		animSkin += w * ((1.0 - frameMix) * boneFrame(bone, frame0) + frameMix * boneFrame(bone, frame1));
		weightSum += w;
	}
	animSkin = weightSum > 0.001 ? animSkin * (1.0 / weightSum) : mat4(1.0);
#endif
`;

/** What the sun's shadow pass draws a GPU-skinned model with, so its shadow moves with it. */
export function createSkinnedDepthMaterial(skin: SkinUniforms): THREE.MeshDepthMaterial {
	const material = new THREE.MeshDepthMaterial();
	applyModelAnimation(material, skin, null);
	return material;
}

/**
 * Animates an M2 batch on the GPU: bone skinning from the model's sampled Stand loop (each
 * instance offset by its own phase so copies don't move in step), and steady texture scrolling.
 */
function applyModelAnimation(material: THREE.MeshLambertMaterial | THREE.MeshBasicMaterial | THREE.MeshDepthMaterial, skin: SkinUniforms | null, uvScroll: [number, number] | null, environment = false, mask: THREE.Texture | null = null, blend: number = Blend.Opaque, billboard = false): void {
	const posed = !!skin?.uPoseA;
	material.defines = { ...(material.defines ?? {}), ...(skin ? { M2_SKINNED: '' } : {}), ...(posed ? { M2_POSED: '' } : {}), ...(uvScroll ? { M2_UV_SCROLL: '' } : {}), ...(environment ? { M2_ENVIRONMENT: '' } : {}), ...(environment && mask ? { M2_ENVIRONMENT_MASK: '' } : {}), ...(billboard ? { M2_BILLBOARD: '' } : {}) };
	material.onBeforeCompile = (shader) => {
		Object.assign(shader.uniforms, { uTime: liquidTime, uUvScroll: { value: new THREE.Vector2(...(uvScroll ?? [0, 0])) }, uMask: { value: mask } }, skin ?? {});
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', `#include <common>\n${SKIN_VERTEX_PARS}`)
			.replace('void main() {', `void main() {\n${SKIN_BASE}\n${BILLBOARD_AXES}`)
			.replace('#include <skinnormal_vertex>', '#ifdef M2_SKINNED\n\tobjectNormal = mat3(animSkin) * objectNormal;\n#endif\n#ifdef M2_BILLBOARD\n\t// The bone\'s own turn gives way to the camera\'s.\n\tif (billboard.w > 1.5) objectNormal = turn * normal;\n#endif')
			.replace('#include <skinning_vertex>', '#ifdef M2_SKINNED\n\ttransformed = (animSkin * vec4(transformed, 1.0)).xyz;\n#endif' + BILLBOARD)
			.replace('#include <uv_vertex>', '#include <uv_vertex>\n#if defined( M2_UV_SCROLL ) && defined( USE_MAP )\n\tvMapUv += uUvScroll * uTime;\n#endif')
			.replace('#include <project_vertex>', `#include <project_vertex>\n${ENVIRONMENT_UV}`);
		if (mask) {
			// The reflection shows by what the mask texture lets through at the batch's own coordinates: its alpha, added; its
			// colour, for the ones that shade the first texture by it, fading to what leaves it as it is (1 for Mod; for Mod2x
			// half, which the framebuffer blends as the sRGB-encoded value, so it is the linear one that encodes to 0.5).
			const neutral = blend === Blend.Mod2x ? '0.2140411' : '1.0';
			const masked = blend === Blend.Mod || blend === Blend.Mod2x
				? `diffuseColor.rgb = mix(vec3(${neutral}), diffuseColor.rgb, 1.0 - texture2D(uMask, vMaskUv).a);`
				: 'diffuseColor.a *= 1.0 - texture2D(uMask, vMaskUv).a;';
			shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vMaskUv;');
			shader.fragmentShader = shader.fragmentShader
				.replace('#include <common>', '#include <common>\nvarying vec2 vMaskUv;\nuniform sampler2D uMask;')
				.replace('#include <map_fragment>', `#include <map_fragment>\n\t${masked}`);
		}
	};
	material.customProgramCacheKey = () => `m2-anim-${material.type}-${skin ? 1 : 0}-${posed ? 1 : 0}-${uvScroll ? 1 : 0}-${environment ? 1 : 0}-${environment && mask ? blend : 0}-${billboard ? 1 : 0}`;

}
