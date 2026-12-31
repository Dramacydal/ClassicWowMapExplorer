import * as THREE from 'three';
import type { ShaderPart } from '../assemble';

/** Shared uniforms for a skinned model: its bone texture and loop. */
export interface SkinUniforms {
	uBoneTex: THREE.IUniform<THREE.Texture>;
	/** Instanced models: Stand and Walk, as first frame row, frame count, loop length (s). */
	uClips?: THREE.IUniform<THREE.Vector3[]>;
	/** Instanced models: the row of bone periods (BoneAnimation.periodRow), or 0 when no bone has its own. */
	uPeriodRow?: THREE.IUniform<number>;
	/**
	 * A single model posed from outside (the walking character): two poses, each the two frame
	 * rows it falls between and how far between them, mixed by uPoseMix (0 all A, 1 all B).
	 */
	uPoseA?: THREE.IUniform<THREE.Vector3>;
	uPoseB?: THREE.IUniform<THREE.Vector3>;
	uPoseMix?: THREE.IUniform<number>;
}

const BONES = /* glsl */ `
#define M2_SKINNED
attribute vec4 boneIndex;
attribute vec4 boneWeight;
uniform sampler2D uBoneTex;
mat4 animSkin;
// Row-major 3x4 bone matrix: three texels per bone, one row of texels per frame.
mat4 boneFrame(int bone, int frame) {
	vec4 r0 = texelFetch(uBoneTex, ivec2(bone * 3, frame), 0);
	vec4 r1 = texelFetch(uBoneTex, ivec2(bone * 3 + 1, frame), 0);
	vec4 r2 = texelFetch(uBoneTex, ivec2(bone * 3 + 2, frame), 0);
	return mat4(vec4(r0.x, r1.x, r2.x, 0.0), vec4(r0.y, r1.y, r2.y, 0.0), vec4(r0.z, r1.z, r2.z, 0.0), vec4(r0.w, r1.w, r2.w, 1.0));
}
// GLSL's mix has no matrix form.
mat4 mixBones(mat4 a, mat4 b, float t) {
	return a * (1.0 - t) + b * t;
}
`;

const INSTANCED_PARS = /* glsl */ `
attribute float instancePhase;
/** 0 standing, 1 walking. */
attribute float instanceAnim;
uniform vec3 uClips[2];
uniform int uPeriodRow;
`;

const POSED_PARS = /* glsl */ `
uniform vec3 uPoseA;
uniform vec3 uPoseB;
uniform float uPoseMix;
`;

// Blends the bones for this vertex at this instance's point in the loop.
const INSTANCED_BLEND = /* glsl */ `
	vec3 clip = instanceAnim > 0.5 ? uClips[1] : uClips[0];
	float animFrame = fract((uTime + instancePhase) / clip.z) * clip.y;
	int frameIndex = int(floor(animFrame));
	int frame0 = int(clip.x) + frameIndex;
	int frame1 = int(clip.x) + (frameIndex + 1 >= int(clip.y) ? 0 : frameIndex + 1);
	float frameMix = animFrame - floor(animFrame);
	animSkin = mat4(0.0);
	float weightSum = 0.0;
	for (int k = 0; k < 4; k++) {
		float w = boneWeight[k];
		if (w <= 0.0) continue;
		int bone = int(boneIndex[k]);
		int from = frame0, to = frame1;
		float along = frameMix;
		// A bone that goes round a loop of its own has its frames over that one.
		float period = uPeriodRow > 0 ? texelFetch(uBoneTex, ivec2(bone * 3, uPeriodRow), 0).r : 0.0;
		if (period > 0.0) {
			float ownFrame = fract((uTime + instancePhase) / period) * clip.y;
			int ownIndex = int(floor(ownFrame));
			from = int(clip.x) + ownIndex;
			to = int(clip.x) + (ownIndex + 1 >= int(clip.y) ? 0 : ownIndex + 1);
			along = ownFrame - floor(ownFrame);
		}
		animSkin += w * ((1.0 - along) * boneFrame(bone, from) + along * boneFrame(bone, to));
		weightSum += w;
	}
	animSkin = weightSum > 0.001 ? animSkin * (1.0 / weightSum) : mat4(1.0);
`;

// Blends the two poses a model posed from outside is between.
const POSED_BLEND = /* glsl */ `
	animSkin = mat4(0.0);
	float weightSum = 0.0;
	for (int k = 0; k < 4; k++) {
		float w = boneWeight[k];
		if (w <= 0.0) continue;
		int bone = int(boneIndex[k]);
		mat4 pose = mixBones(boneFrame(bone, int(uPoseA.x)), boneFrame(bone, int(uPoseA.y)), uPoseA.z);
		if (uPoseMix > 0.0) pose = mixBones(pose, mixBones(boneFrame(bone, int(uPoseB.x)), boneFrame(bone, int(uPoseB.y)), uPoseB.z), uPoseMix);
		animSkin += w * pose;
		weightSum += w;
	}
	animSkin = weightSum > 0.001 ? animSkin * (1.0 / weightSum) : mat4(1.0);
`;

/**
 * GPU skinning from the model's sampled loops: each instance offset by its own phase so copies don't move in step (needs
 * the time part), or, with uPoseA, a single model posed from outside.
 */
export function skinning(skin: SkinUniforms): ShaderPart {
	const posed = !!skin.uPoseA;
	return {
		name: posed ? 'skin-posed' : 'skin-instanced',
		uniforms: skin as unknown as Record<string, THREE.IUniform>,
		vertex: {
			pars: `${BONES}${posed ? POSED_PARS : INSTANCED_PARS}`,
			start: posed ? POSED_BLEND : INSTANCED_BLEND,
			normal: 'objectNormal = mat3(animSkin) * objectNormal;',
			position: 'transformed = (animSkin * vec4(transformed, 1.0)).xyz;',
		},
	};
}
