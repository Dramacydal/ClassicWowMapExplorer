import type { ShaderPart } from './assemble';

/**
 * How the client of the open product does its colour arithmetic, the only place that knows: WoW Forever's shaders turn
 * the textures linear before using them (their 'linear' setting, on by default), those of the Classic clients work on the
 * sRGB-encoded values as they are. Set once, when the product is opened.
 */
export const colourMode = { linear: true };

export function setColourMode(product: string): void {
	colourMode.linear = product === 'wowf' || product === 'wow';
}

/**
 * For a formula written as the client's shader has it: clientColour takes a texture's colour (linear here) to what the
 * client computes with, sceneColour takes the result back, and CLIENT_DOUBLE is the client's factor of two on encoded
 * colours (0.5 to the power of -2.2 where it computes on linear ones).
 */
export function colour(): ShaderPart {
	const linear = colourMode.linear;
	return {
		name: linear ? 'colour-linear' : 'colour-encoded',
		fragment: {
			pars: linear
				? /* glsl */ `
#define CLIENT_DOUBLE 4.594794
#define clientColour(c) (c)
#define sceneColour(c) (c)`
				: /* glsl */ `
#define CLIENT_DOUBLE 2.0
vec3 clientColour(vec3 c) {
	return sRGBTransferOETF(vec4(c, 1.0)).rgb;
}
vec3 sceneColour(vec3 c) {
	return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}`,
		},
	};
}
