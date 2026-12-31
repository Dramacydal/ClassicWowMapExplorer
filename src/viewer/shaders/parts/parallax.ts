import type * as THREE from 'three';
import type { ShaderPart } from '../assemble';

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
// The view is taken into the surface's own axes, which the second coordinates' derivatives give, to shift the layers.
const PARALLAX_LAYERS = /* glsl */ `
	vec3 parallaxAdded;
	{
		vec3 n = normalize(vSurfaceNormal);
		vec3 view = normalize(vSurface);
		vec3 acrossX = dFdx(vSurface), acrossY = dFdy(vSurface);
		vec2 uvX = dFdx(vSecond), uvY = dFdy(vSecond);
		vec3 sideX = cross(acrossY, n), sideY = cross(n, acrossX);
		vec3 tangent = sideX * uvX.x + sideY * uvY.x;
		vec3 bitangent = sideX * uvX.y + sideY * uvY.y;
		float frame = inversesqrt(max(max(dot(tangent, tangent), dot(bitangent, bitangent)), 1e-20));
		vec2 slope = vec2(dot(tangent, view), dot(bitangent, view)) * frame / min(dot(n, view), -0.05);
		vec4 mask = sRGBTransferOETF(texture2D(uMask, vSecond));
		vec4 shallow = texture2D(uShallow, vSecond - slope * mask.r * 0.25);
		vec4 deep = texture2D(uDeep, vThird - slope * mask.r * 0.5);
		vec4 base = texture2D(uBase, vSecond);
		vec4 top = texture2D(map, vMapUv);
		shallow.rgb = clientColour(shallow.rgb);
		deep.rgb = clientColour(deep.rgb);
		base.rgb = clientColour(base.rgb);
		top.rgb = clientColour(top.rgb);
		vec3 colour = mix(shallow.rgb * shallow.a + deep.rgb, base.rgb, mask.g);
		vec3 gloss = base.rgb * base.a;
		colour = mix(colour, top.rgb, vLayerWeight);
		gloss = mix(gloss, top.rgb * top.a, vLayerWeight);
		vec3 reflected = clientColour(texture2D(uReflection, reflect(view, n).xy).rgb);
		parallaxAdded = reflected * gloss + (deep.rgb * deep.a * (1.0 - mask.g) + base.rgb * mask.b) * (1.0 - vLayerWeight);
		diffuseColor.rgb *= sceneColour(colour);
	}
`;

/**
 * MapObjParallax, as the client's uber shader (its case 22) has it: the layers lie a quarter and a half of a texture's
 * width under the surface, times the mask's red, so they are read further along the view. Where the mask's green is, the
 * base covers them; the first texture covers all by the vertices' alpha ('layerWeight'). Added on top, unlit: the
 * reflection by the base's alpha, the second layer by its own, and the base by the mask's blue. The colours are mixed as
 * the client of the open product has them (see colour.ts, which goes first); the mask is read as stored.
 */
export function parallax([reflection, base, shallow, deep, mask]: THREE.Texture[]): ShaderPart {
	const varyings = 'varying vec2 vSecond;\nvarying vec2 vThird;\nvarying float vLayerWeight;\nvarying vec3 vSurface;\nvarying vec3 vSurfaceNormal;';
	return {
		name: 'parallax',
		uniforms: { uReflection: { value: reflection }, uBase: { value: base }, uShallow: { value: shallow }, uDeep: { value: deep }, uMask: { value: mask } },
		vertex: {
			pars: `attribute vec2 uvSecond;\nattribute vec2 uvThird;\nattribute float layerWeight;\n${varyings}`,
			coords: 'vSecond = uvSecond;\n\tvThird = uvThird;\n\tvLayerWeight = layerWeight;',
			projected: `\t{${VIEW_NORMAL}\t\tvSurface = mvPosition.xyz;\n\t\tvSurfaceNormal = viewNormal;\n\t}`,
		},
		fragment: {
			pars: `${varyings}\nuniform sampler2D uReflection;\nuniform sampler2D uBase;\nuniform sampler2D uShallow;\nuniform sampler2D uDeep;\nuniform sampler2D uMask;`,
			surface: PARALLAX_LAYERS,
			specular: 'outgoingLight = sceneColour(clientColour(outgoingLight) + parallaxAdded);',
		},
	};
}
