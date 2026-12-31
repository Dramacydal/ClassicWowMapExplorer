import * as THREE from 'three';
import type { ModelData } from '../explorer/objects';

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
	add('baked', data.baked, 4);
	add('boneIndex', data.animation?.boneIndex, 4);
	add('boneWeight', data.animation?.boneWeight, 4, true);
	geometry.setIndex(new THREE.BufferAttribute(data.indices, 1));
	return geometry;
}
