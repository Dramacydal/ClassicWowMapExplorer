import { wmoShaderTakesAlpha } from '../../formats/wmo';
import type { Combiner } from './combiners';
import type { CoordinateSource, Coordinates } from './vertex';

/**
 * The client's uber shader for buildings, by the material's shader number (MOMT; the case of its pixel shader's switch),
 * from its lit variants' disassembly: colour and added specular as for models (combiners.ts), with w the vertices' weight
 * of the first of two layers (the second vertex colours' alpha). Where the coordinates come from is what the vertex shader
 * and the client's material setup give each (second coordinates, a sphere map, the reflected view's x and y).
 */
export interface Building {
	combiner: Combiner;
	coordinates: Coordinates;
	/** What scrolls each of the coordinates, in textures per second. */
	speeds?: ([number, number] | null)[];
}

function building(shader: number, colour: string, sources: CoordinateSource[], add?: string, speeds?: Building['speeds']): [number, Building] {
	return [shader, { combiner: { colour, alpha: wmoShaderTakesAlpha(shader) ? 't0.a' : '1.0', add }, coordinates: { sources }, speeds }];
}

const DOUBLED = 't0.rgb * t1.rgb * CLIENT_DOUBLE';

// Not here: 18, 19 and 20 (more blends of two layers), 23 (a terrain-like mix) and 24 (a layer and its shine). No
// building uses them on any readable map of WoW Forever, vanilla Classic, Anniversary or MoP Classic (all maps scanned).
export const BUILDINGS: Record<number, Building> = Object.fromEntries([
	// MapObjEnv and MapObjEnvMetal, which tints the reflection by the first texture
	building(3, 't0.rgb', ['t1', 'raw'], 't1.rgb * t0.a'),
	building(5, 't0.rgb', ['t1', 'raw'], 't1.rgb * t0.a * t0.rgb'),
	// MapObjTwoLayerDiffuse, its opaque form and the terrain one
	building(6, 'mix(mix(t0.rgb, t1.rgb, t1.a), t0.rgb, w)', ['t1', 't2']),
	building(8, 'mix(t1.rgb, t0.rgb, w)', ['t1', 't2']),
	building(13, 'mix(t1.rgb, t0.rgb, w)', ['t1', 't2']),
	// MapObjTwoLayerEnvMetal
	building(7, 'mix(t1.rgb, t0.rgb, w)', ['t1', 't2', 'raw'], 'mix(t1.a, t0.a, w) * mix(t1.rgb, t0.rgb, w) * t2.rgb'),
	// MapObjDiffuseEmissive: the glowing windows, the second on the second coordinates as the client's material setup has it
	building(9, 't0.rgb', ['t1', 't2'], 't1.rgb * t1.a * w'),
	// MapObjMaskedEnvMetal: the mask runs along its coordinates once in ten seconds (CMapObjRender::ApplyMaterial)
	building(11, `mix(mix(${DOUBLED}, t2.rgb, clamp(t2.a * w, 0.0, 1.0)), t0.rgb, t0.a)`, ['t1', 'env', 't2'], undefined, [null, null, [0.1, 0]]),
	// MapObjEnvMetalEmissive
	building(12, 't0.rgb', ['t1', 'env', 't2'], 't0.a * t0.rgb * t1.rgb + t2.a * w * t2.rgb'),
	// MapObjTwoLayerDiffuseEmissive
	building(15, 'mix((1.0 - t1.a) * t1.rgb, t0.rgb, w)', ['t1', 't2'], '(1.0 - w) * t1.a * t1.rgb'),
	// MapObjAdditiveMaskedEnvMetal
	building(17, `mix(${DOUBLED} + t2.rgb * clamp(t2.a * w, 0.0, 1.0), t0.rgb, t0.a)`, ['t1', 'env', 't2']),
]);
