import * as THREE from 'three';
import { liquidTime } from './terrainMaterials';
import { Blend } from '../formats/m2';
import { EMITTER_SPHERE, type LifeKeys, type ParticleEmitter } from '../formats/m2Particles';

/** Emitters further than this (yards) from the camera don't run. */
export const PARTICLE_RANGE = 160;
/** The same while a screenshot is prepared. */
export const SHOT_PARTICLE_RANGE = 1000;
/** Most particles alive per texture group, so a crowd of braziers can't swamp a frame. */
const MAX_PER_GROUP = 3000;
/** Longest simulation step (s); a stalled frame shouldn't fling particles. */
const MAX_STEP = 0.1;

/** An emitter together with its (loaded) texture. */
export interface LoadedEmitter {
	def: ParticleEmitter;
	texture: THREE.Texture;
	/** A multi-texture emitter's further textures (ParticleEmitter.layers). */
	layers?: [THREE.Texture, THREE.Texture];
}

/** A placed model's emitters this frame: its instance key and world matrix. */
export interface EmitterSource {
	key: string;
	matrix: THREE.Matrix4;
	emitters: LoadedEmitter[];
	/** The emitters' world frames this frame, for a model that moves its emitters about (instead of matrix with their own). */
	frames?: THREE.Matrix4[];
	/** For a copy animated on the GPU: its seconds into the loop, as the model's skinning has it (by liquidTime). */
	phase?: number;
}

interface Particle {
	x: number; y: number; z: number;
	vx: number; vy: number; vz: number;
	age: number;
	life: number;
	/** The particle's own size variation. */
	size: number;
	/** What scales the height, as size does the width. */
	sizeY: number;
	/** Yards per second squared, pulling toward world down. */
	gravity: number;
	drift?: [number, number, number];
	angle: number;
	spin: number;
	cell: number;
	/** Multi-texture particles: where the two further layers start, and how they drift. */
	uv?: [number, number, number, number];
	uvDrift?: [number, number, number, number];
	/** Where in its twinkling this particle starts. */
	seed: number;
	def: ParticleEmitter;
	/** For an emitter that moves its particles with it: how it moved this frame. */
	anchor?: { delta: THREE.Matrix4 };
}

/** Per placed emitter: world frames, and the fractional particle carried to the next frame. */
interface EmitterState {
	frames: THREE.Matrix4[];
	/** World frames over the loop, for emitters on moving bones. */
	motion: (THREE.Matrix4[] | null)[];
	/** Where in the loop this copy is, 0-1, so neighbours don't turn in step. */
	phase: number;
	/** The model's own point of the loop (EmitterSource.phase), where it has one. */
	inStep?: number;
	scales: number[];
	carry: number[];
	/** How each emitter moved this frame, when its particles move with it. */
	anchors: { delta: THREE.Matrix4 }[] | null;
	seen: number;
}

/** Particles sharing a texture, blend and flipbook grid: drawn as one instanced mesh of quads. */
interface Group {
	mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
	offset: THREE.InstancedBufferAttribute;
	color: THREE.InstancedBufferAttribute;
	shape: THREE.InstancedBufferAttribute;
	tail: THREE.InstancedBufferAttribute;
	layers: THREE.InstancedBufferAttribute;
	particles: Particle[];
	seen: number;
}

const VERTEX = /* glsl */ `
attribute vec3 offset;
attribute vec4 color;
/** Half width, rotation, flipbook cell, half height. */
attribute vec4 shape;
/** From a tail particle to the end of its tail (world), zero for the others. */
attribute vec3 tail;
#ifdef LAYERS
	/** Where the second and third textures are at (xy each). */
	attribute vec4 layers;
	uniform vec2 uLayerScale;
	varying vec4 vLayerUv;
#endif
uniform vec2 uGrid;
varying vec2 vUv;
varying vec4 vColor;
#include <common>
#include <fog_pars_vertex>
#include <logdepthbuf_pars_vertex>
void main() {
	vec4 mvPosition = viewMatrix * vec4(offset, 1.0);
	float c = cos(shape.y), s = sin(shape.y);
	vec2 corner = position.xy;
	if (tail == vec3(0.0)) {
		mvPosition.xy += mat2(c, s, -s, c) * (corner * shape.xw);
	} else {
		// A streak from the particle to its tail's end, as wide as a head.
		vec4 end = viewMatrix * vec4(offset + tail, 1.0);
		vec2 way = end.xy - mvPosition.xy;
		way = dot(way, way) > 1e-10 ? normalize(way) : vec2(0.0, 1.0);
		float along = 0.5 + 0.5 * corner.y;
		mvPosition.xyz = mix(mvPosition.xyz, end.xyz, along);
		// (way.y, -way.x) across, so the quad stays wound to face the camera.
		mvPosition.xy += vec2(way.y, -way.x) * corner.x * shape.x;
	}
	gl_Position = projectionMatrix * mvPosition;
	float col = mod(shape.z, uGrid.x);
	float row = floor(shape.z / uGrid.x);
	// Row 0 is the top of the texture, as for model UVs.
	vUv = (vec2(col, row) + vec2(0.5 + 0.5 * corner.x, 0.5 - 0.5 * corner.y)) / uGrid;
	#ifdef LAYERS
		vec2 across = vec2(0.5 + 0.5 * corner.x, 0.5 - 0.5 * corner.y);
		vLayerUv = vec4(across * uLayerScale.x, across * uLayerScale.y) + layers;
	#endif
	// Key colours are sRGB; lighting maths here is linear.
	vColor = vec4(pow(color.rgb, vec3(2.2)), color.a);
	#include <logdepthbuf_vertex>
	#include <fog_vertex>
}`;

const FRAGMENT = /* glsl */ `
uniform sampler2D map;
uniform float uAlphaTest;
#ifdef LAYERS
	uniform sampler2D map1;
	uniform sampler2D map2;
	uniform float uGain;
	uniform float uAlphaGain;
	varying vec4 vLayerUv;
#endif
varying vec2 vUv;
varying vec4 vColor;
#include <common>
#include <fog_pars_fragment>
#include <logdepthbuf_pars_fragment>
void main() {
	#include <logdepthbuf_fragment>
	vec4 c = texture2D(map, vUv) * vColor;
	#ifdef LAYERS
		vec4 second = texture2D(map1, vLayerUv.xy);
		vec4 third = texture2D(map2, vLayerUv.zw);
		c *= vec4(second.rgb, second.a * third.a);
		#ifdef THREE_COLORS
			c.rgb *= third.rgb;
		#endif
		c.rgb *= uGain;
		// The alphas have a factor of their own, as in the client's shader.
		c.a = min(c.a * uAlphaGain, 1.0);
	#endif
	if (c.a <= uAlphaTest) discard;
	gl_FragColor = c;
	#include <tonemapping_fragment>
	#include <colorspace_fragment>
	#ifdef USE_FOG
		float fogFactor = smoothstep(fogNear, fogFar, vFogDepth);
		#ifdef ADDITIVE
			// Glow fades out into the fog rather than turning fog-coloured.
			gl_FragColor.rgb *= 1.0 - fogFactor;
		#elif defined( BLEND_ADD )
			// Added whole, so only as much of the fog's colour as the particle covers.
			gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * gl_FragColor.a, fogFactor);
		#else
			gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
		#endif
	#endif
}`;

const additive = (blend: number) => blend === Blend.Add || blend === Blend.NoAlphaAdd;

/** A keyed value at t (0-1 of the life), one component. */
function lifeValue(keys: LifeKeys, t: number, stride: number, component: number, fallback: number): number {
	const n = keys.times.length;
	if (!n) return fallback;
	const at = (k: number) => keys.values[k * stride + component];
	if (t <= keys.times[0]) return at(0);
	for (let k = 0; k < n - 1; k++) {
		const t1 = keys.times[k + 1];
		if (t < t1) {
			const t0 = keys.times[k];
			return at(k) + (at(k + 1) - at(k)) * (t1 > t0 ? (t - t0) / (t1 - t0) : 0);
		}
	}
	return at(n - 1);
}

/** Emitter flag: a sphere's particles set off along z (HemisphereUpDirection). */
const SPHERE_UPWARDS = 0x100;
/** Emitter flag: a tail is no longer than the particle's age (ClampTailToAge). */
const CLAMP_TAIL_TO_AGE = 0x400;

/** A frame's elements part-way (0-1) to the next. */
function between(a: THREE.Matrix4, b: THREE.Matrix4, part: number): number[] {
	return a.elements.map((x, i) => x + (b.elements[i] - x) * part);
}

/** What a twinkling particle's size is multiplied by now: nothing (0) in the steps it isn't shown. */
function twinkleScale(def: ParticleEmitter, p: { age: number; seed: number }): number {
	const t = def.twinkle;
	if (!t) return 1;
	// A number in 0-1 that stays the same through a step.
	const random = (n: number) => {
		const x = Math.sin(n * 12.9898) * 43758.5453;
		return x - Math.floor(x);
	};
	const step = Math.floor(p.age * t.speed + p.seed);
	return random(step) > t.percent ? 0 : t.min + (t.max - t.min) * random(step + 0.5);
}

/**
 * A new particle's scales of its width and height. The model's own scale plays no part: a door placed at 0.7 has its
 * sparks at their full size in the game.
 */
function sizes(def: ParticleEmitter): { size: number; sizeY: number } {
	const size = 1 + rand(def.scaleVary);
	return { size, sizeY: def.scaleVaryY === undefined ? size : 1 + rand(def.scaleVaryY) };
}

function createMaterial(blend: number, cols: number, rows: number, layers?: ParticleEmitter['layers']): THREE.ShaderMaterial {
	const add = additive(blend);
	return new THREE.ShaderMaterial({
		vertexShader: VERTEX,
		fragmentShader: FRAGMENT,
		uniforms: THREE.UniformsUtils.merge([THREE.UniformsLib.fog, {
			map: { value: null },
			uGrid: { value: new THREE.Vector2(cols, rows) },
			uAlphaTest: { value: blend === Blend.AlphaKey || blend === Blend.Opaque ? 0.5 : 0.004 },
			map1: { value: null },
			map2: { value: null },
			uLayerScale: { value: new THREE.Vector2(...(layers?.scale ?? [1, 1])) },
			// The client's factor is on sRGB-encoded colours; these are linear.
			uGain: { value: (layers?.colorGain ?? 1) ** 2.2 },
			uAlphaGain: { value: layers?.alphaGain ?? 1 },
		}]),
		defines: { ...(add && { ADDITIVE: '' }), ...(blend === Blend.BlendAdd && { BLEND_ADD: '' }), ...(layers && { LAYERS: '' }), ...(layers?.threeColors && { THREE_COLORS: '' }) },
		transparent: true,
		depthWrite: false,
		// BlendAdd adds the colour whole, its alpha only dimming what's behind.
		...(blend === Blend.BlendAdd
			? { blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }
			: { blending: add ? THREE.AdditiveBlending : THREE.NormalBlending }),
		fog: true,
	});
}

/** A particle's quad, corners in its own space. */
const QUAD = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];

const rand = (spread: number) => (Math.random() * 2 - 1) * spread;

/**
 * M2 particles (torch and brazier flames, smoke, sparks) around the camera, simulated on the CPU
 * in world space from each placed model's emitters and drawn as camera-facing quads.
 */
export class ParticleSystem {
	readonly group = new THREE.Group();
	private readonly states = new Map<string, EmitterState>();
	private readonly groups = new Map<string, Group>();
	private frame = 0;
	/** Seconds simulated, for emitters that move with their bone's loop. */
	private time = 0;
	private readonly warmMaterials: THREE.ShaderMaterial[] = [];

	/**
	 * Compiles both particle shaders (glowing and see-through) ahead of time, so the first fire
	 * that comes into view doesn't stall a frame on shader compilation.
	 */
	warmUp(prepare: (object: THREE.Object3D) => Promise<void>): void {
		for (const blend of [Blend.Add, Blend.Alpha]) {
			// The material is kept: disposing it would release its program, and the first
			// particles would compile it all over again.
			// With the quad's corners: whether there's a position attribute is part of the shader too.
			const geometry = new THREE.InstancedBufferGeometry();
			geometry.setAttribute('position', new THREE.Float32BufferAttribute(QUAD, 3));
			this.warmMaterials.push(createMaterial(blend, 1, 1));
			void prepare(new THREE.Mesh(geometry, this.warmMaterials.at(-1)!)).finally(() => geometry.dispose());
		}
	}

	get count(): number {
		let n = 0;
		for (const g of this.groups.values()) n += g.particles.length;
		return n;
	}

	update(dt: number, sources: EmitterSource[]): void {
		dt = Math.min(dt, MAX_STEP);
		const frame = ++this.frame;
		this.time += dt;
		for (const source of sources) {
			let state = this.states.get(source.key);
			if (!state) {
				state = this.createState(source);
				this.states.set(source.key, state);
			}
			state.seen = frame;
			if (source.frames) this.follow(state, source.frames);
			source.emitters.forEach((e, i) => this.emit(e, state!, i, dt, frame));
		}
		for (const [key, state] of this.states) if (state.seen !== frame) this.states.delete(key);

		for (const [key, g] of this.groups) {
			this.simulate(g, dt);
			// Groups whose emitters have all gone away are dropped once their last particle dies.
			if (!g.particles.length && g.seen !== frame) {
				this.group.remove(g.mesh);
				g.mesh.geometry.dispose();
				g.mesh.material.dispose();
				this.groups.delete(key);
			}
		}
	}

	/**
	 * Moves an emitter to its new frames, carrying its live particles along (a torch's flame stays
	 * on the torch as its bearer runs, instead of trailing behind in the world).
	 */
	private follow(state: EmitterState, frames: THREE.Matrix4[]): void {
		const anchors = state.anchors!;
		frames.forEach((now, i) => anchors[i].delta.copy(now).multiply(new THREE.Matrix4().copy(state.frames[i]).invert()));
		state.frames = frames;
		const e = new THREE.Vector3();
		for (const g of this.groups.values()) {
			for (const p of g.particles) {
				const m = p.anchor?.delta;
				if (!m || !anchors.includes(p.anchor!)) continue;
				e.set(p.x, p.y, p.z).applyMatrix4(m);
				p.x = e.x; p.y = e.y; p.z = e.z;
				e.set(p.vx, p.vy, p.vz).transformDirection(m).multiplyScalar(Math.hypot(p.vx, p.vy, p.vz));
				p.vx = e.x; p.vy = e.y; p.vz = e.z;
			}
		}
	}

	private createState(source: EmitterSource): EmitterState {
		const place = (frame: ArrayLike<number>) => source.matrix.clone().multiply(new THREE.Matrix4().fromArray(frame));
		const frames = source.emitters.map((e) => place(e.def.frame));
		return {
			frames,
			motion: source.emitters.map((e) => (source.frames ? null : e.def.motion?.frames.map(place) ?? null)),
			phase: Math.random(),
			inStep: source.phase,
			scales: frames.map((m) => new THREE.Vector3().setFromMatrixColumn(m, 0).length()),
			// Start part-way, so emitters that come into range together don't pulse together.
			carry: source.emitters.map(() => Math.random()),
			anchors: source.frames ? source.emitters.map(() => ({ delta: new THREE.Matrix4() })) : null,
			seen: 0,
		};
	}

	private groupFor(e: LoadedEmitter, frame: number): Group {
		const layers = e.layers && e.def.layers;
		const key = `${e.texture.id}:${e.def.blend}:${e.def.cols}x${e.def.rows}` + (layers ? `:${e.layers![0].id},${e.layers![1].id},${layers.scale},${layers.colorGain},${layers.alphaGain},${layers.threeColors}` : '');
		let g = this.groups.get(key);
		if (!g) {
			// Each group owns its quad: disposing a geometry frees its buffers on the GPU, which
			// would break any other group sharing them.
			const geometry = new THREE.InstancedBufferGeometry();
			geometry.setIndex([0, 1, 2, 0, 2, 3]);
			geometry.setAttribute('position', new THREE.Float32BufferAttribute(QUAD, 3));
			const attribute = (size: number) => new THREE.InstancedBufferAttribute(new Float32Array(MAX_PER_GROUP * size), size).setUsage(THREE.DynamicDrawUsage);
			const offset = attribute(3), color = attribute(4), shape = attribute(4), tail = attribute(3), layerUv = attribute(4);
			geometry.setAttribute('offset', offset);
			geometry.setAttribute('color', color);
			geometry.setAttribute('shape', shape);
			geometry.setAttribute('tail', tail);
			geometry.setAttribute('layers', layerUv);
			geometry.instanceCount = 0;
			const material = createMaterial(e.def.blend, e.def.cols, e.def.rows, layers);
			material.uniforms.map.value = e.texture;
			if (layers) {
				material.uniforms.map1.value = e.layers![0];
				material.uniforms.map2.value = e.layers![1];
			}
			const mesh = new THREE.Mesh(geometry, material);
			mesh.frustumCulled = false;
			// After the scene's other see-through things (water), which is mostly right for fire.
			mesh.renderOrder = 2;
			this.group.add(mesh);
			g = { mesh, offset, color, shape, tail, layers: layerUv, particles: [], seen: frame };
			this.groups.set(key, g);
		}
		g.seen = frame;
		return g;
	}

	private emit(e: LoadedEmitter, state: EmitterState, i: number, dt: number, frame: number): void {
		const def = e.def;
		const g = this.groupFor(e, frame);
		state.carry[i] += def.rate * dt;
		const motion = state.motion[i];
		const loop = def.motion?.duration ?? 1;
		// Where the model itself is in its loop, else anywhere in it; between frames, as the skinning is.
		const at = motion ? ((state.inStep === undefined ? this.time / loop + state.phase : (liquidTime.value + state.inStep) / loop) % 1) * motion.length : 0;
		const m = motion ? between(motion[Math.floor(at) % motion.length], motion[(Math.floor(at) + 1) % motion.length], at % 1) : state.frames[i].elements;
		const scale = state.scales[i];
		const cells = def.rows * def.cols;
		while (state.carry[i] >= 1) {
			state.carry[i] -= 1;
			if (g.particles.length >= MAX_PER_GROUP) continue;
			// Direction: within the emitter's vertical cone, any way round horizontally. Azimuth
			// counts from y: a sphere with no horizontal range is a ring across the model's x axis
			// (instance portals spin it about x to swirl, and loop with a jump only that hides).
			const polar = rand(def.verticalRange);
			const azimuth = rand(def.horizontalRange);
			let dx = Math.sin(polar) * Math.sin(azimuth), dy = Math.sin(polar) * Math.cos(azimuth), dz = Math.cos(polar);
			let px: number, py: number, pz: number;
			if (def.type === EMITTER_SPHERE) {
				// A sphere's vertical range is the elevation from the x-y plane (wowdev.wiki/M2): with none, a flat disc
				// born across its radius. With one, kept as above, which the portals are right by.
				const disc = def.verticalRange === 0 && def.horizontalRange > 0;
				if (disc) {
					dx = Math.sin(azimuth); dy = Math.cos(azimuth); dz = 0;
				}
				const radius = def.areaLength + Math.random() * (def.areaWidth - def.areaLength);
				px = dx * radius; py = dy * radius; pz = dz * radius;
				// Thrown away from the point (0, 0, zSource), or without one straight up where the flag says so, else
				// along the way out of the centre (wowdev.wiki/M2, WebWowViewerCpp's CSphereGenerator).
				if (def.zSource !== 0) {
					const len = Math.hypot(px, py, pz - def.zSource) || 1;
					dx = px / len; dy = py / len; dz = (pz - def.zSource) / len;
				} else if (def.flags & SPHERE_UPWARDS) {
					dx = 0; dy = 0; dz = 1;
				}
			} else {
				px = rand(def.areaLength / 2); py = rand(def.areaWidth / 2); pz = 0;
				if (def.zSource > 0) {
					// Spread out from a point below the emitter.
					const len = Math.hypot(px, py, pz + def.zSource) || 1;
					dx = px / len; dy = py / len; dz = (pz + def.zSource) / len;
				}
			}
			const speed = def.speed * (1 + rand(def.speedVary));
			const vx = dx * speed, vy = dy * speed, vz = dz * speed;
			g.particles.push({
				x: m[0] * px + m[4] * py + m[8] * pz + m[12],
				y: m[1] * px + m[5] * py + m[9] * pz + m[13],
				z: m[2] * px + m[6] * py + m[10] * pz + m[14],
				vx: m[0] * vx + m[4] * vy + m[8] * vz,
				vy: m[1] * vx + m[5] * vy + m[9] * vz,
				vz: m[2] * vx + m[6] * vy + m[10] * vz,
				age: 0,
				life: def.life * (1 + rand(def.lifeVary)),
				...sizes(def),
				gravity: def.gravity * scale,
				// The matrix carries the model's scale, as `scale` does for the gravity.
				drift: def.drift && [0, 1, 2].map((r) => m[r] * def.drift![0] + m[4 + r] * def.drift![1]) as [number, number, number],
				angle: def.baseSpin + rand(def.baseSpinVary),
				spin: def.spin + rand(def.spinVary),
				...(def.layers && {
					uv: [Math.random(), Math.random(), Math.random(), Math.random()] as [number, number, number, number],
					uvDrift: def.layers.drift.map((d, k) => d + Math.random() * def.layers!.driftRange[k]) as [number, number, number, number],
				}),
				cell: def.randomCell ? Math.floor(Math.random() * cells) : 0,
				seed: Math.random() * 1000,
				def,
				anchor: state.anchors?.[i],
			});
		}
	}

	private simulate(g: Group, dt: number): void {
		const list = g.particles;
		const offset = g.offset.array as Float32Array;
		const color = g.color.array as Float32Array;
		const shape = g.shape.array as Float32Array;
		const tail = g.tail.array as Float32Array;
		const layerUv = g.layers.array as Float32Array;
		let n = 0;
		for (let i = 0; i < list.length; i++) {
			const p = list[i];
			p.age += dt;
			if (p.age >= p.life) continue;
			const def = p.def;
			// World y is up.
			p.vy -= p.gravity * dt;
			if (p.drift) {
				p.vx += p.drift[0] * dt; p.vy += p.drift[1] * dt; p.vz += p.drift[2] * dt;
			}
			if (def.drag > 0) {
				const keep = Math.max(0, 1 - def.drag * dt);
				p.vx *= keep; p.vy *= keep; p.vz *= keep;
			}
			p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
			p.angle += p.spin * dt;
			const t = p.age / p.life;
			list[n] = p;
			offset[n * 3] = p.x; offset[n * 3 + 1] = p.y; offset[n * 3 + 2] = p.z;
			// Back the way it came, by the travel of the tail's length, no longer than it has lived where the flag says.
			const back = def.tail ? -(def.flags & CLAMP_TAIL_TO_AGE ? Math.min(def.tail, p.age) : def.tail) : 0;
			tail[n * 3] = p.vx * back; tail[n * 3 + 1] = p.vy * back; tail[n * 3 + 2] = p.vz * back;
			if (p.uv) {
				// Only the fraction counts, which keeps the floats fine-grained.
				for (let k = 0; k < 4; k++) layerUv[n * 4 + k] = (p.uv[k] + p.uvDrift![k] * p.age) % 1;
			}
			// The emitter's multipliers go on before the colour is made linear, as the client's go on encoded values.
			const bright = def.colorMult ?? 1;
			color[n * 4] = lifeValue(def.color, t, 3, 0, 1) * bright;
			color[n * 4 + 1] = lifeValue(def.color, t, 3, 1, 1) * bright;
			color[n * 4 + 2] = lifeValue(def.color, t, 3, 2, 1) * bright;
			color[n * 4 + 3] = lifeValue(def.alpha, t, 1, 0, 1) * (def.alphaMult ?? 1);
			const twinkle = twinkleScale(def, p);
			shape[n * 4] = lifeValue(def.scale, t, 2, 0, 1) * p.size * twinkle;
			shape[n * 4 + 1] = p.angle;
			const cells = def.rows * def.cols;
			shape[n * 4 + 3] = lifeValue(def.scale, t, 2, 1, 1) * p.sizeY * twinkle;
			// A track that runs past the last cell starts over (the client's rows wrap round the texture).
			shape[n * 4 + 2] = def.cell.times.length ? Math.floor(lifeValue(def.cell, t, 1, 0, 0)) % cells : p.cell;
			n++;
		}
		list.length = n;
		g.mesh.geometry.instanceCount = n;
		g.mesh.visible = n > 0;
		if (n) {
			for (const a of [g.offset, g.color, g.shape, g.tail, g.layers]) {
				a.clearUpdateRanges();
				a.addUpdateRange(0, n * a.itemSize);
				a.needsUpdate = true;
			}
		}
	}

	dispose(): void {
		for (const g of this.groups.values()) {
			g.mesh.geometry.dispose();
			g.mesh.material.dispose();
		}
		this.groups.clear();
		this.states.clear();
	}
}
