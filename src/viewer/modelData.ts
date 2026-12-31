import * as THREE from 'three';
import type { ModelData, ModelMaterial } from '../explorer/objects';

/**
 * What the world, the walking character and the portraits each make of a model's data.
 */

/** A geometry with the data's attributes, by the names the shaders read them under. */
export function modelGeometry(data: ModelData): THREE.BufferGeometry {
	const geometry = new THREE.BufferGeometry();
	const add = (name: string, array: THREE.TypedArray | null | undefined, size: number, normalized = false) => {
		if (array) geometry.setAttribute(name, new THREE.BufferAttribute(array, size, normalized));
	};
	add('position', data.positions, 3);
	add('normal', data.normals, 3);
	add('uv', data.uvs, 2);
	add('uvSecond', data.uvs2, 2);
	add('uvThird', data.uvs3, 2);
	add('layerWeight', data.layerWeights, 1);
	add('billboard', data.billboard, 4);
	add('billboardAxis', data.billboardAxis, 3);
	add('baked', data.baked, 4);
	add('boneIndex', data.animation?.boneIndex, 4);
	add('boneWeight', data.animation?.boneWeight, 4, true);
	geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
	return geometry;
}

/** The textures a material draws past its first: those of a model's shaders, or of a building's. */
export function otherTextures(m: ModelMaterial): number[] {
	return m.layers?.textures ?? m.wmo?.textures ?? [];
}

/** All of them, the first included (0 where the material has none). */
export function batchTextures(m: ModelMaterial): number[] {
	return [m.texture, ...otherTextures(m)];
}

/** Whether the material has to be set each frame (see animateMaterial). */
export function changesWithTime(m: ModelMaterial): boolean {
	return !!(m.moving || m.fading || m.tinting || m.layers?.weights?.some((w) => typeof w !== 'number'));
}
