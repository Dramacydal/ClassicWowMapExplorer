import type * as THREE from 'three';
import type { ShaderPart } from '../assemble';
import { COORDINATES } from './layers';

/**
 * Moves, turns and stretches the coordinates given (their places in COORDINATES) by matrices that are set each frame
 * (animateMaterial).
 */
export function uvMove(matrices: THREE.Matrix3[], layers: number[]): ShaderPart {
	const moved = layers.map((i) => `\t${COORDINATES[i]} = (uUvMove${i} * vec3(${COORDINATES[i]}, 1.0)).xy;`).join('\n');
	return {
		name: `uv-move-${layers.join('')}`,
		uniforms: Object.fromEntries(layers.map((i) => [`uUvMove${i}`, { value: matrices[i] }])),
		vertex: {
			pars: layers.map((i) => `uniform mat3 uUvMove${i};`).join('\n'),
			last: `#ifdef USE_MAP\n${moved}\n#endif`,
		},
	};
}
