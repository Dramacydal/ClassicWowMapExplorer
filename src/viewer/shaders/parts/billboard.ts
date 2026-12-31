import type { ShaderPart } from '../assemble';

// Turns a billboard about its pivot, so the model's X faces the camera, Y lies to its right and Z up
// (wowdev.wiki/M2#Bones; about X alone the model's Z goes away from the camera, as the MoP Classic and WoW Forever clients
// turn it): the view's axes are taken into model space, and what the vertex has along the model's own is
// laid along them, its offset from the pivot and its normal alike. So what follows (lighting, projection, fog) sees the
// turned surface. The axes are found first thing in main(), before the normal is taken.
const BILLBOARD_AXES = /* glsl */ `
	mat3 turn = mat3(1.0);
	if (billboard.w > 1.5) {
		#ifdef USE_INSTANCING
			mat3 toView = mat3(modelViewMatrix) * mat3(instanceMatrix);
		#else
			mat3 toView = mat3(modelViewMatrix);
		#endif
		// A row vector times a matrix is its transpose, here its inverse but for scale.
		vec3 front = normalize(vec3(0.0, 0.0, 1.0) * toView);
		vec3 right = normalize(vec3(1.0, 0.0, 0.0) * toView);
		vec3 up = normalize(vec3(0.0, 1.0, 0.0) * toView);
		if (billboard.w > 2.5) {
			// The axis kept: the model's own, or what a held thing's attachment turns that to, posed as the bone is.
			vec3 axis = billboard.w > 4.5 ? vec3(0.0, 0.0, 1.0) : billboard.w > 3.5 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
			if (dot(billboardAxis, billboardAxis) > 0.5) axis = billboardAxis;
			#ifdef M2_SKINNED
				axis = normalize(mat3(animSkin) * axis);
			#endif
			if (billboard.w > 4.5) {
				up = axis;
				front = normalize(front - up * dot(front, up));
				right = cross(up, front);
			} else if (billboard.w > 3.5) {
				right = axis;
				front = normalize(front - right * dot(front, right));
				up = cross(front, right);
			} else {
				right = normalize(cross(axis, front));
				up = cross(axis, right);
				front = axis;
			}
		}
		turn = mat3(front, right, up);
	}
`;

const BILLBOARD = /* glsl */ `
	if (billboard.w > 1.5) {
		vec3 centre = billboard.xyz;
		vec3 offset = position - billboard.xyz;
		#ifdef M2_SKINNED
			centre = (animSkin * vec4(centre, 1.0)).xyz;
			// Whole billboards keep their bone's own turn (see m2Pose's ownTurn), the others only its size.
			if (billboard.w < 2.5) offset = mat3(animSkin) * offset;
			else offset *= length(animSkin[0].xyz);
		#endif
		transformed = centre + turn * offset;
	}
`;

/** Turns a model's billboard vertices to the camera. After the skinning part, whose bones carry the pivots. */
export const billboard: ShaderPart = {
	name: 'billboard',
	vertex: {
		/** The pivot, and under 2 for none, 2 turned whole to the camera, 3-5 about the model's X, Y or Z alone. */
		pars: 'attribute vec4 billboard;\nattribute vec3 billboardAxis;',
		start: BILLBOARD_AXES,
		normal: /* glsl */ `
	if (billboard.w > 1.5) {
		vec3 facing = normal;
		#ifdef M2_SKINNED
			if (billboard.w < 2.5) facing = normalize(mat3(animSkin) * facing);
		#endif
		objectNormal = turn * facing;
	}`,
		position: BILLBOARD,
	},
};
