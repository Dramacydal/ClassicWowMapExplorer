import type { ShaderPart } from '../assemble';

/** Fog for a colour that is added whole (BlendAdd): only as much of the fog's own colour as the surface covers. */
export const premultipliedFog: ShaderPart = {
	name: 'premultipliedFog',
	fragment: {
		fogged: '#ifdef USE_FOG\n\tgl_FragColor.rgb -= fogColor * fogFactor * (1.0 - gl_FragColor.a);\n#endif',
	},
};
