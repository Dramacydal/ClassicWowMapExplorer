import * as THREE from 'three';
import type { ShaderPart } from '../assemble';
import { textureCount, type Combiner } from '../combiners';
import type { Coordinates } from '../vertex';

/** The vertex's normal as the camera sees it. */
const VIEW_NORMAL = /* glsl */ `
		vec3 viewNormal = normal;
		#ifdef M2_SKINNED
			viewNormal = mat3(animSkin) * viewNormal;
		#endif
		#ifdef USE_INSTANCING
			viewNormal = mat3(instanceMatrix) * viewNormal;
		#endif
		viewNormal = normalize(mat3(modelViewMatrix) * viewNormal);`;

// The client's sphere map (its combiners_uber shaders, in a view space looking along +z).
const sphereMap = (into: string) => /* glsl */ `
	{${VIEW_NORMAL}
		vec3 mirrored = reflect(normalize(mvPosition.xyz), viewNormal);
		${into} = 0.5 - mirrored.xy / (2.0 * length(vec3(mirrored.xy, mirrored.z + 1.0)));
	}`;

// The squared cosine between the normal and the view.
const EDGE_FADE = /* glsl */ `
	{${VIEW_NORMAL}
		float facing = dot(viewNormal, normalize(-mvPosition.xyz));
		vEdgeFade = clamp(facing * facing, 0.0, 1.0);
	}`;

// The reflected view's x and y as they are (the buildings' MapObjDiffuse_T1_Refl), the texture repeating.
const rawReflection = (into: string) => /* glsl */ `
	{${VIEW_NORMAL}
		${into} = reflect(normalize(mvPosition.xyz), viewNormal).xy;
	}`;

const PROJECTED = { env: sphereMap, raw: rawReflection };

const SET: Record<'t1' | 't2', string> = { t1: 'uv', t2: 'uvSecond' };

/** The varyings that hand each of the vertex shader's coordinates on: the first is the material's map's. */
export const COORDINATES = ['vMapUv', 'vSecond', 'vThird'];

/**
 * A batch's textures combined as a pixel shader of the client does, laid as its vertex shader says. The first texture is
 * the material's map and others the rest, as many as the formula reads; speeds scroll the second and third coordinates
 * (the first's scroll is the uv-scroll part's) and weights are the first three textures' weights, set as they change.
 * Needs the colour part, and the time part when something scrolls.
 */
export function layers(name: string, combiner: Combiner, coordinates: Coordinates, others: THREE.Texture[], speeds: ([number, number] | null | undefined)[], fade: boolean, weights: THREE.IUniform<THREE.Vector3>): ShaderPart {
	const count = textureCount(combiner);
	const at = (i: number) => combiner.at?.[i] ?? i;
	const used = Math.max(...Array.from({ length: count }, (_, i) => at(i))) + 1;
	const sources = coordinates.sources.slice(0, used);
	const scrolls = sources.map((source, i) => (i > 0 && (source === 't1' || source === 't2') ? speeds[i] ?? null : null));
	// The vertices' weight of the first of a building's two layers.
	const weighted = /\bw\b/.test(`${combiner.colour} ${combiner.add ?? ''}`);
	const coords = sources.map((source, i) => {
		if (source === 'env' || source === 'raw') return '';
		// The first's scroll, if any, has been added to the model's own coordinates by now.
		if (i === 0) return source === 't2' ? '\tvMapUv += uvSecond - uv;' : '';
		return `\t${COORDINATES[i]} = ${SET[source]}${scrolls[i] ? ` + uScroll${i} * uTime` : ''};`;
	}).concat(weighted ? '\tvLayerWeight = layerWeight;' : '').filter((line) => line).join('\n');
	const projected = sources.map((source, i) => (source === 'env' || source === 'raw' ? PROJECTED[source](COORDINATES[i]) : '')).join('') + (fade ? EDGE_FADE : '');
	const varyings = [...COORDINATES.slice(1, used).map((v) => `varying vec2 ${v};`), fade ? 'varying float vEdgeFade;' : '', weighted ? 'varying float vLayerWeight;' : ''].filter((line) => line).join('\n');
	const scrolled = scrolls.flatMap((speed, i) => (speed ? [i] : []));
	const samples = Array.from({ length: count - 1 }, (_, k) => k + 1)
		.map((i) => `\n\t\tvec4 t${i} = texture2D(uMap${i}, ${COORDINATES[at(i)]});\n\t\tt${i}.rgb = clientColour(t${i}.rgb);`).join('');
	const added = combiner.add;
	return {
		name: `layers-${name}-${sources.join('-')}${scrolled.length ? `-scroll${scrolled.join('')}` : ''}${fade ? '-fade' : ''}`,
		uniforms: {
			...Object.fromEntries(others.slice(0, count - 1).map((texture, k) => [`uMap${k + 1}`, { value: texture }])),
			...Object.fromEntries(scrolled.map((i) => [`uScroll${i}`, { value: new THREE.Vector2(...scrolls[i]!) }])),
			uWeights: weights,
		},
		vertex: {
			pars: [used > 1 || sources.includes('t2') ? 'attribute vec2 uvSecond;' : '', weighted ? 'attribute float layerWeight;' : '', varyings, ...scrolled.map((i) => `uniform vec2 uScroll${i};`)].filter((line) => line).join('\n'),
			...(coords && { coords: `#ifdef USE_MAP\n${coords}\n#endif` }),
			projected,
		},
		fragment: {
			pars: [...Array.from({ length: count - 1 }, (_, k) => `uniform sampler2D uMap${k + 1};`), 'uniform vec3 uWeights;', varyings].filter((line) => line).join('\n'),
			surface: /* glsl */ `
	vec3 layerSpecular = vec3(0.0);
	{
		float weight0 = uWeights.x, weight1 = uWeights.y, weight2 = uWeights.z;${weighted ? '\n\t\tfloat w = vLayerWeight;' : ''}
		vec4 t0 = texture2D(map, vMapUv);
		t0.rgb = clientColour(t0.rgb);${samples}
		vec3 colour = ${combiner.colour};${added ? `
		layerSpecular = ${added};` : ''}
		diffuseColor.rgb *= sceneColour(colour);
		diffuseColor.a *= min(${combiner.alpha}, 1.0);${fade ? '\n\t\tdiffuseColor.a *= vEdgeFade;' : ''}
	}`,
			// Summed as the client has colours: on encoded ones in the Classic clients.
			specular: added ? 'outgoingLight = sceneColour(clientColour(outgoingLight) + layerSpecular);' : undefined,
		},
	};
}
