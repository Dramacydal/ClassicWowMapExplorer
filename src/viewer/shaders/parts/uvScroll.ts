import * as THREE from 'three';
import type { ShaderPart } from '../assemble';

/** Steady texture scrolling, in texture units per second. Needs the time part. */
export function uvScroll(speed: [number, number]): ShaderPart {
	return {
		name: 'uv-scroll',
		uniforms: { uUvScroll: { value: new THREE.Vector2(...speed) } },
		vertex: {
			pars: 'uniform vec2 uUvScroll;',
			coords: '#ifdef USE_MAP\n\tvMapUv += uUvScroll * uTime;\n#endif',
		},
	};
}
