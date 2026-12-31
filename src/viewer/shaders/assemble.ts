import * as THREE from 'three';

/**
 * The places in three's Mesh materials that a part of a shader can write to, each by the piece of three's source it goes
 * with. The vertex shader's come in the order they run.
 */
const VERTEX_SLOTS = {
	/** Declarations. */
	pars: { at: '#include <common>', how: 'after' },
	/** First thing in main(): three's skin chunks sit inside #ifs in some materials (MeshBasic), so they can't host it. */
	start: { at: 'void main() {', how: 'after' },
	/** objectNormal, in the model's space. */
	normal: { at: '#include <skinnormal_vertex>', how: 'replace' },
	/** transformed, the position in the model's space. */
	position: { at: '#include <skinning_vertex>', how: 'replace' },
	/** Texture coordinates and whatever else is handed to the fragment shader. */
	coords: { at: '#include <uv_vertex>', how: 'after' },
	/** With mvPosition, the position as the camera sees it, worked out. */
	projected: { at: '#include <project_vertex>', how: 'after' },
	/** After everything that makes the coordinates (the fog's piece is three's last). */
	last: { at: '#include <fog_vertex>', how: 'after' },
} as const;

const FRAGMENT_SLOTS = {
	pars: { at: '#include <common>', how: 'after' },
	/** diffuseColor from the textures, in place of three's one. */
	surface: { at: '#include <map_fragment>', how: 'replace' },
	/** The lights' loop, replaced whole. */
	lights: { at: '#include <lights_fragment_begin>', how: 'replace' },
	/** reflectedLight, once every light is summed. */
	lit: { at: '#include <lights_fragment_end>', how: 'after' },
	/** outgoingLight, the lit colour, before it is written out. */
	specular: { at: '#include <opaque_fragment>', how: 'before' },
	/** gl_FragColor, once the fog is in. */
	fogged: { at: '#include <fog_fragment>', how: 'after' },
} as const;

/** One feature of a material's shader: what it declares and the code it puts into each place. */
export interface ShaderPart {
	/** Names the code: parts of one name are the same code and go in once, and the program cache goes by it. */
	name: string;
	uniforms?: Record<string, THREE.IUniform>;
	vertex?: Partial<Record<keyof typeof VERTEX_SLOTS, string>>;
	fragment?: Partial<Record<keyof typeof FRAGMENT_SLOTS, string>>;
}

type Slots = Record<string, { at: string; how: 'before' | 'after' | 'replace' }>;

function fill(source: string, slots: Slots, code: (Record<string, string | undefined> | undefined)[]): string {
	for (const [slot, { at, how }] of Object.entries(slots)) {
		const written = code.map((c) => c?.[slot]).filter((c) => c !== undefined).join('\n');
		// A function, so that a '$' in the code isn't read as a replacement pattern.
		if (written) source = source.replace(at, () => (how === 'after' ? `${at}\n${written}` : how === 'before' ? `${written}\n\t${at}` : written));
	}
	return source;
}

/**
 * Builds a material's shader from its parts, in their order. The only thing that writes a model material's
 * onBeforeCompile; the terrain shadow and walkable slopes wrap round it.
 */
export function assemble(material: THREE.Material, parts: ShaderPart[]): void {
	const used = [...new Map(parts.map((p) => [p.name, p])).values()];
	if (!used.length) return;
	material.onBeforeCompile = (shader) => {
		for (const part of used) Object.assign(shader.uniforms, part.uniforms);
		shader.vertexShader = fill(shader.vertexShader, VERTEX_SLOTS, used.map((p) => p.vertex));
		shader.fragmentShader = fill(shader.fragmentShader, FRAGMENT_SLOTS, used.map((p) => p.fragment));
	};
	const key = used.map((p) => p.name).join('+');
	material.customProgramCacheKey = () => key;
}
