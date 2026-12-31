import * as THREE from 'three';
import type { ShaderPart } from '../assemble';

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
export const bakedLight: ShaderPart = {
	name: 'wmo-baked',
	uniforms: { uUnlit: unlitView },
	vertex: {
		pars: 'attribute vec4 baked;\nvarying vec4 vBaked;',
		coords: 'vBaked = baked;',
	},
	fragment: {
		pars: 'varying vec4 vBaked;\nuniform float uUnlit;',
		lights: LIGHTS_BEGIN_WITH_TORCH,
		lit: /* glsl */ `
	float bakedWeight = vBaked.a * (1.0 - uUnlit);
	reflectedLight.directDiffuse = mix(reflectedLight.directDiffuse, torchDirect, bakedWeight);
	reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse, diffuseColor.rgb * vBaked.rgb, bakedWeight);`,
	},
};
