import { liquidTime } from '../../terrainMaterials';
import type { ShaderPart } from '../assemble';

/** uTime, seconds, for the parts that move. */
export const time: ShaderPart = {
	name: 'time',
	uniforms: { uTime: liquidTime },
	vertex: { pars: 'uniform float uTime;' },
};
