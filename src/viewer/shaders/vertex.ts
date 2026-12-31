import type { VertexShader } from '../../formats/m2Shaders';

/** Where a texture's coordinates come from: the first or second set, a sphere map of the view, or the reflected view's x and y. */
export type CoordinateSource = 't1' | 't2' | 'env' | 'raw';

export interface Coordinates {
	sources: CoordinateSource[];
	/** Faded where the surface is seen edge-on. */
	edgeFade?: true;
}

/** The client's vertex shaders, by what their names say each texture is laid by. */
export const VERTEX: Partial<Record<VertexShader, Coordinates>> = {
	Diffuse_T1: { sources: ['t1'] },
	Diffuse_T2: { sources: ['t2'] },
	Diffuse_Env: { sources: ['env'] },
	Diffuse_T1_Env_T1: { sources: ['t1', 'env', 't1'] },
	Diffuse_T1_Env_T2: { sources: ['t1', 'env', 't2'] },
	Diffuse_EdgeFade_T1: { sources: ['t1'], edgeFade: true },
	Diffuse_EdgeFade_Env: { sources: ['env'], edgeFade: true },
	Diffuse_T1_T2: { sources: ['t1', 't2'] },
	Diffuse_T1_Env: { sources: ['t1', 'env'] },
	Diffuse_Env_T1: { sources: ['env', 't1'] },
	Diffuse_Env_Env: { sources: ['env', 'env'] },
	Diffuse_T1_T1: { sources: ['t1', 't1'] },
	Diffuse_EdgeFade_T1_T2: { sources: ['t1', 't2'], edgeFade: true },
};
