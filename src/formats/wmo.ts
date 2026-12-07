import { chunks, type Chunk } from './chunks';

export const WMO_MATERIAL_UNLIT = 0x1;
export const WMO_MATERIAL_UNFOGGED = 0x2;
export const WMO_MATERIAL_TWO_SIDED = 0x4;
export const WMO_MATERIAL_CLAMP_S = 0x40;
export const WMO_MATERIAL_CLAMP_T = 0x80;

export const WMO_GROUP_HAS_VERTEX_COLORS = 0x4;
export const WMO_GROUP_EXTERIOR = 0x8;
/** An interior group lit as outdoors, by the daylight (the client's EXTERIOR_LIT; https://wowdev.wiki/WMO#group_flags). */
export const WMO_GROUP_EXTERIOR_LIT = 0x40;
export const WMO_GROUP_UNREACHABLE = 0x80;
export const WMO_GROUP_INTERIOR = 0x2000;
export const WMO_GROUP_ALWAYS_DRAW = 0x10000;
/**
 * Group flags that keep a group from being the room the viewer is in: the client skips such groups
 * when it looks for it (CMap::LocateViewerMapObjs, group flags & 0x410080). 0x80 is WMO_GROUP_UNREACHABLE
 * and 0x10000 WMO_GROUP_ALWAYS_DRAW; 0x400000 is not named here.
 */
export const WMO_GROUP_NOT_A_ROOM = 0x410080;
/** MOPY triangle flag: things collide with it. */
const MOPY_COLLISION = 0x8;

export const WMO_GROUP_ANTIPORTAL = 0x4000000;

export interface WmoMaterial {
	flags: number;
	shader: number;
	blend: number;
	texture: number;
	/** TerrainType it's made of, for footsteps (0 none). */
	ground: number;
}

export interface WmoDoodad {
	fdid: number;
	position: [number, number, number];
	/** Quaternion x, y, z, w. */
	rotation: [number, number, number, number];
	scale: number;
}

export interface WmoRoot {
	materials: WmoMaterial[];
	groupFdids: number[];
	/** Doodad sets as [start, count] ranges into doodads. */
	doodadSets: { name: string; start: number; count: number }[];
	doodads: WmoDoodad[];
	/** Set when material textures are MOTX name offsets rather than file IDs (pre-8.1 files). */
	namedTextures: boolean;
	/** MOHD ambient colour for interiors, RGB 0-255. */
	ambient: [number, number, number];
	/** MOHD flags; 0x4 means group liquid values are LiquidType IDs. */
	flags: number;
	/** WMOAreaTable's WMOID for this building. */
	wmoId: number;
	/** Portals between groups (MOPT, with their polygons from MOPV): https://wowdev.wiki/WMO#MOPT_chunk. */
	portals: WmoPortal[];
	/** The portals of the groups (MOPR), each group's run from its portalStart: https://wowdev.wiki/WMO#MOPR_chunk. */
	portalRefs: WmoPortalRef[];
	/** The flags of each group from the root's group list (MOGI), the same as the group's own. */
	groupFlags: number[];
}

export interface WmoPortal {
	/** The polygon, in WMO space (z up). */
	vertices: [number, number, number][];
	/** The plane it lies in: the points p with dot(normal, p) + distance = 0. */
	normal: [number, number, number];
	distance: number;
}

export interface WmoPortalRef {
	portal: number;
	/** The group on the other side. */
	group: number;
	/** Which side of the portal's plane the group that refers to it is on: 1 or -1. */
	side: number;
}

export interface WmoBatch {
	indexStart: number;
	indexCount: number;
	material: number;
}

export interface WmoGroup {
	flags: number;
	/** WMOAreaTable's WMOGroupID for this group. */
	groupId: number;
	/** Bounding box in WMO space (z up). */
	min: [number, number, number];
	max: [number, number, number];
	/** Portals leading out of this group (its run of the root's portalRefs); the game sees into interiors only through these. */
	portalStart: number;
	portalCount: number;
	positions: Float32Array;
	normals: Float32Array;
	uvs: Float32Array;
	/** RGBA 0-255 (first MOCV set), or null. */
	colors: Uint8Array | null;
	indices: Uint16Array | Uint32Array;
	batches: WmoBatch[];
	/**
	 * The batches come in three runs (MOGP): first the transition batches (round the portals), then the interior ones,
	 * then the exterior ones; these are how many there are of the first two (https://wowdev.wiki/WMO#MOGP_chunk).
	 */
	transBatchCount: number;
	intBatchCount: number;
	/**
	 * Triangles (indices into indices / 3) that are only there to be walked on or bumped into,
	 * never drawn (MOPY material 0xFF): ramps over steps, walls closing a cellar's hole in the ground.
	 */
	collisionOnly: number[];
	/** LiquidType ID (or legacy liquid type) of the group's liquid. */
	liquidType: number;
	liquid: WmoLiquid | null;
}

/** A group's liquid surface (MLIQ): a height grid in WMO space with per-tile flags. */
export interface WmoLiquid {
	xVerts: number;
	yVerts: number;
	xTiles: number;
	yTiles: number;
	/** Corner of the grid, WMO space (z up). */
	position: [number, number, number];
	heights: Float32Array;
	/** Per tile; a low nibble of 0xF means no liquid in that tile. */
	tiles: Uint8Array;
}

/** Size of one liquid grid cell, in yards. */
export const WMO_LIQUID_CELL = 1600 / 3 / 128;

const decoder = new TextDecoder();

export function parseWmoRoot(bytes: Uint8Array): WmoRoot {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	const find = new Map<string, Chunk>();
	for (const c of chunks(bytes)) if (!find.has(c.id)) find.set(c.id, c);
	const hasMotx = (find.get('MOTX')?.size ?? 0) > 0;

	const materials: WmoMaterial[] = [];
	const momt = find.get('MOMT');
	if (momt) {
		for (let i = 0; i < momt.size / 64; i++) {
			const o = momt.offset + i * 64;
			materials.push({ flags: view.getUint32(o, true), shader: view.getUint32(o + 4, true), blend: view.getUint32(o + 8, true), texture: view.getUint32(o + 12, true), ground: view.getUint32(o + 32, true) });
		}
	}

	const mohd = find.get('MOHD');
	const nGroups = mohd ? view.getUint32(mohd.offset + 4, true) : 0;
	// ambColor is BGRA.
	const ambient: [number, number, number] = mohd ? [bytes[mohd.offset + 30], bytes[mohd.offset + 29], bytes[mohd.offset + 28]] : [0, 0, 0];
	const rootFlags = mohd ? view.getUint16(mohd.offset + 60, true) : 0;
	const gfid = find.get('GFID');
	// GFID lists LOD0 groups first; further entries are lower-detail versions.
	const groupFdids = gfid ? Array.from({ length: Math.min(nGroups, gfid.size / 4) }, (_, i) => view.getUint32(gfid.offset + i * 4, true)) : [];

	const doodadSets: WmoRoot['doodadSets'] = [];
	const mods = find.get('MODS');
	if (mods) {
		for (let i = 0; i < mods.size / 32; i++) {
			const o = mods.offset + i * 32;
			const nameBytes = bytes.subarray(o, o + 20);
			const end = nameBytes.indexOf(0);
			doodadSets.push({ name: decoder.decode(nameBytes.subarray(0, end < 0 ? 20 : end)), start: view.getUint32(o + 20, true), count: view.getUint32(o + 24, true) });
		}
	}

	const modi = find.get('MODI');
	const ids = modi ? Array.from({ length: modi.size / 4 }, (_, i) => view.getUint32(modi.offset + i * 4, true)) : [];
	const doodads: WmoDoodad[] = [];
	const modd = find.get('MODD');
	if (modd) {
		for (let i = 0; i < modd.size / 40; i++) {
			const o = modd.offset + i * 40;
			const nameIndex = view.getUint32(o, true) & 0xffffff;
			const fl = (k: number) => view.getFloat32(o + k, true);
			doodads.push({
				fdid: ids[nameIndex] ?? 0,
				position: [fl(4), fl(8), fl(12)],
				rotation: [fl(16), fl(20), fl(24), fl(28)],
				scale: fl(32),
			});
		}
	}
	const wmoId = mohd ? view.getUint32(mohd.offset + 32, true) : 0;

	const mopv = find.get('MOPV');
	const portalVertex = (i: number): [number, number, number] => {
		const o = mopv!.offset + i * 12;
		return [view.getFloat32(o, true), view.getFloat32(o + 4, true), view.getFloat32(o + 8, true)];
	};
	const portals: WmoPortal[] = [];
	const mopt = find.get('MOPT');
	if (mopt && mopv) {
		for (let i = 0; i < mopt.size / 20; i++) {
			const o = mopt.offset + i * 20;
			const start = view.getUint16(o, true);
			const count = view.getUint16(o + 2, true);
			const f = (k: number) => view.getFloat32(o + k, true);
			portals.push({
				vertices: Array.from({ length: Math.max(0, Math.min(count, mopv.size / 12 - start)) }, (_, k) => portalVertex(start + k)),
				normal: [f(4), f(8), f(12)],
				distance: f(16),
			});
		}
	}
	const portalRefs: WmoPortalRef[] = [];
	const mopr = find.get('MOPR');
	if (mopr) {
		for (let i = 0; i < mopr.size / 8; i++) {
			const o = mopr.offset + i * 8;
			portalRefs.push({ portal: view.getUint16(o, true), group: view.getUint16(o + 2, true), side: view.getInt16(o + 4, true) });
		}
	}
	const mogi = find.get('MOGI');
	const groupFlags = mogi ? Array.from({ length: mogi.size / 32 }, (_, i) => view.getUint32(mogi.offset + i * 32, true)) : [];
	return { materials, groupFdids, doodadSets, doodads, namedTextures: hasMotx, ambient, flags: rootFlags, wmoId, portals, portalRefs, groupFlags };
}

/**
 * Leaves out (as null) the groups the game never shows next to the rest, since the viewer draws
 * every group at once instead of looking through portals:
 * - antiportals, which only hide what's behind them;
 * - unreachable interiors without portals, which nothing can see into (Stormwind keeps an older
 *   cathedral shell and a copy of the mage tower this way);
 * - unreachable exterior facades wrapped around interiors: rough stand-ins for buildings seen from
 *   outside, which would stick out of the detailed interior (Stormwind's cathedral).
 */
export function visibleWmoGroups(groups: (WmoGroup | null)[]): (WmoGroup | null)[] {
	const interiors = groups.filter((g): g is WmoGroup => !!g && (g.flags & WMO_GROUP_INTERIOR) !== 0);
	return groups.map((g) => {
		if (!g || g.flags & WMO_GROUP_ANTIPORTAL) return null;
		if (!(g.flags & WMO_GROUP_UNREACHABLE) || g.flags & WMO_GROUP_ALWAYS_DRAW) return g;
		if (g.flags & WMO_GROUP_INTERIOR) return g.portalCount === 0 ? null : g;
		if (g.flags & WMO_GROUP_EXTERIOR && wrappedByInteriors(g, interiors)) return null;
		return g;
	});
}

/** Whether most of a group's bounding box lies inside interior groups' bounding boxes. */
function wrappedByInteriors(group: WmoGroup, interiors: WmoGroup[]): boolean {
	const volume = (min: number[], max: number[]) => Math.max(0, max[0] - min[0]) * Math.max(0, max[1] - min[1]) * Math.max(0, max[2] - min[2]);
	const own = volume(group.min, group.max);
	if (!own) return false;
	// The largest single overlap is enough: a facade wraps one interior, not a patchwork.
	let best = 0;
	for (const g of interiors) {
		const min = group.min.map((v, k) => Math.max(v, g.min[k]));
		const max = group.max.map((v, k) => Math.min(v, g.max[k]));
		best = Math.max(best, volume(min, max));
	}
	return best / own > 0.5;
}

export function parseWmoGroup(bytes: Uint8Array): WmoGroup {
	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let mogp: Chunk | null = null;
	for (const c of chunks(bytes)) if (c.id === 'MOGP') mogp = c;
	if (!mogp) throw new Error('WMO group has no MOGP chunk');
	const flags = view.getUint32(mogp.offset + 8, true);

	const f = (at: number) => view.getFloat32(mogp!.offset + at, true);
	const group: WmoGroup = {
		flags,
		groupId: view.getUint32(mogp.offset + 56, true),
		min: [f(12), f(16), f(20)],
		max: [f(24), f(28), f(32)],
		portalStart: view.getUint16(mogp.offset + 36, true),
		portalCount: view.getUint16(mogp.offset + 38, true),
		transBatchCount: view.getUint16(mogp.offset + 40, true),
		intBatchCount: view.getUint16(mogp.offset + 42, true),
		positions: new Float32Array(0),
		normals: new Float32Array(0),
		uvs: new Float32Array(0),
		colors: null,
		indices: new Uint16Array(0),
		batches: [],
		collisionOnly: [],
		liquidType: view.getUint32(mogp.offset + 52, true),
		liquid: null,
	};
	const floats = (c: Chunk) => {
		const out = new Float32Array(c.size / 4);
		for (let i = 0; i < out.length; i++) out[i] = view.getFloat32(c.offset + i * 4, true);
		return out;
	};
	for (const c of chunks(bytes, mogp.offset + 68, mogp.offset + mogp.size)) {
		switch (c.id) {
			case 'MOVT':
				group.positions = floats(c);
				break;
			case 'MONR':
				group.normals = floats(c);
				break;
			case 'MOTV':
				if (group.uvs.length === 0) group.uvs = floats(c);
				break;
			case 'MOCV':
				if (!group.colors) {
					// BGRA -> RGBA
					const colors = new Uint8Array(c.size);
					for (let i = 0; i < c.size; i += 4) {
						colors[i] = bytes[c.offset + i + 2];
						colors[i + 1] = bytes[c.offset + i + 1];
						colors[i + 2] = bytes[c.offset + i];
						colors[i + 3] = bytes[c.offset + i + 3];
					}
					group.colors = colors;
				}
				break;
			case 'MOPY':
				// Two bytes per triangle: flags, then material (0xFF: collision only).
				for (let i = 0; i < c.size / 2; i++) {
					if (bytes[c.offset + i * 2 + 1] === 0xff && bytes[c.offset + i * 2] & MOPY_COLLISION) group.collisionOnly.push(i);
				}
				break;
			case 'MPY2':
				// Newer files: two 16-bit values per triangle, flags then material (0xFFFF: collision only).
				for (let i = 0; i < c.size / 4; i++) {
					if (view.getUint16(c.offset + i * 4 + 2, true) === 0xffff && view.getUint16(c.offset + i * 4, true) & MOPY_COLLISION) group.collisionOnly.push(i);
				}
				break;
			case 'MOVI': {

				const out = new Uint16Array(c.size / 2);
				for (let i = 0; i < out.length; i++) out[i] = view.getUint16(c.offset + i * 2, true);
				group.indices = out;
				break;
			}
			case 'MOVX': {
				const out = new Uint32Array(c.size / 4);
				for (let i = 0; i < out.length; i++) out[i] = view.getUint32(c.offset + i * 4, true);
				group.indices = out;
				break;
			}
			case 'MLIQ': {
				const xVerts = view.getUint32(c.offset, true);
				const yVerts = view.getUint32(c.offset + 4, true);
				const xTiles = view.getUint32(c.offset + 8, true);
				const yTiles = view.getUint32(c.offset + 12, true);
				const position: [number, number, number] = [view.getFloat32(c.offset + 16, true), view.getFloat32(c.offset + 20, true), view.getFloat32(c.offset + 24, true)];
				// 30-byte header, then 8-byte vertices whose height is the float at +4, then tile flags.
				const heights = new Float32Array(xVerts * yVerts);
				for (let i = 0; i < heights.length; i++) heights[i] = view.getFloat32(c.offset + 30 + i * 8 + 4, true);
				const tilesStart = c.offset + 30 + heights.length * 8;
				group.liquid = { xVerts, yVerts, xTiles, yTiles, position, heights, tiles: bytes.slice(tilesStart, tilesStart + xTiles * yTiles) };
				break;
			}
			case 'MOBA':
				for (let i = 0; i < c.size / 24; i++) {
					const o = c.offset + i * 24;
					const batchFlags = bytes[o + 22];
					// Flag 2: the material index is a u16 stored in the bounding box area.
					const material = batchFlags & 2 ? view.getUint16(o + 10, true) : bytes[o + 23];
					group.batches.push({ indexStart: view.getUint32(o + 12, true), indexCount: view.getUint16(o + 16, true), material });
				}
				break;
		}
	}
	return group;
}

/** MOHD flag: the transition vertices' colours are as the file has them, the client doesn't attenuate them by the portals. */
export const WMO_DO_NOT_ATTENUATE_BY_PORTALS = 0x1;

/** How far into a group, in yards, the daylight of an outdoor group fades out from the portal between them. */
const PORTAL_ATTENUATION = 6;

/**
 * The colours of a group's transition vertices (those of its transition batches, round the portals) as the client
 * remakes them for a building without WMO_DO_NOT_ATTENUATE_BY_PORTALS (CMapObj::AttenTransVerts,
 * https://wowdev.wiki/WMO#CMapObj::AttenTransVerts): the alpha, how much of the daylight a vertex gets, is 1 at a portal
 * to an outdoor group and fades out over PORTAL_ATTENUATION yards into the group, and the colour goes towards grey
 * (127) as much. A portal to another interior group within a yard of the vertex cancels what the portals before it gave.
 * The other vertices are left as they are; null if the group has no colours.
 */
export function attenuateTransitionColors(
	root: Pick<WmoRoot, 'portals' | 'portalRefs' | 'groupFlags'>,
	group: Pick<WmoGroup, 'colors' | 'positions' | 'indices' | 'batches' | 'transBatchCount' | 'portalStart' | 'portalCount'>,
): Uint8Array | null {
	if (!group.colors) return null;
	const colors = Uint8Array.from(group.colors);
	if (!group.transBatchCount) return colors;
	// The client goes through the vertices up to the last one of the transition batches.
	let last = -1;
	for (const batch of group.batches.slice(0, group.transBatchCount)) {
		for (let i = batch.indexStart; i < batch.indexStart + batch.indexCount; i++) last = Math.max(last, group.indices[i]);
	}
	const refs = root.portalRefs.slice(group.portalStart, group.portalStart + group.portalCount);
	const count = Math.min(last + 1, group.positions.length / 3, colors.length / 4);
	for (let v = 0; v < count; v++) {
		const p: [number, number, number] = [group.positions[v * 3], group.positions[v * 3 + 1], group.positions[v * 3 + 2]];
		let accum = 0;
		for (const ref of refs) {
			const portal = root.portals[ref.portal];
			if (!portal || portal.vertices.length < 3) continue;
			const n = portal.normal;
			const toPlane = n[0] * p[0] + n[1] * p[1] + n[2] * p[2] + portal.distance;
			// Within the portal's polygon (seen along its normal), the distance to its plane, on the group's side positive;
			// beside it, the distance to its edge.
			const onPlane: [number, number, number] = [p[0] - n[0] * toPlane, p[1] - n[1] * toPlane, p[2] - n[2] * toPlane];
			const distance = insidePolygon(onPlane, portal.vertices, n) ? ref.side * toPlane : distanceToEdges(p, portal.vertices);
			if ((root.groupFlags[ref.group] ?? 0) & (WMO_GROUP_EXTERIOR | WMO_GROUP_EXTERIOR_LIT)) {
				const fade = 1 - (distance >= 0 ? distance / PORTAL_ATTENUATION : 0);
				if (fade > 0.001) accum += fade;
			} else if (distance > -1) {
				accum = 0;
				if (distance < 1) break;
			}
		}
		const opacity = accum > 0.001 ? Math.min(1, accum) : 0;
		const o = v * 4;
		for (let k = 0; k < 3; k++) colors[o + k] = Math.round((127 - colors[o + k]) * opacity + colors[o + k]);
		colors[o + 3] = Math.round(opacity * 255);
	}
	return colors;
}

/** Whether a point in a polygon's plane is inside it, tested in the plane of the two axes the normal leans on least. */
function insidePolygon(p: [number, number, number], polygon: [number, number, number][], normal: [number, number, number]): boolean {
	const major = [0, 1, 2].reduce((a, b) => (Math.abs(normal[b]) > Math.abs(normal[a]) ? b : a));
	const [u, w] = [0, 1, 2].filter((k) => k !== major);
	let inside = false;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const [a, b] = [polygon[i], polygon[j]];
		if (a[w] > p[w] !== b[w] > p[w] && p[u] < ((b[u] - a[u]) * (p[w] - a[w])) / (b[w] - a[w]) + a[u]) inside = !inside;
	}
	return inside;
}

/** The distance from a point to the nearest edge of a polygon. */
function distanceToEdges(p: [number, number, number], polygon: [number, number, number][]): number {
	let best = Infinity;
	for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
		const [a, b] = [polygon[j], polygon[i]];
		const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
		const ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
		const length2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2];
		const t = length2 ? Math.max(0, Math.min(1, (ap[0] * ab[0] + ap[1] * ab[1] + ap[2] * ab[2]) / length2)) : 0;
		best = Math.min(best, Math.hypot(ap[0] - ab[0] * t, ap[1] - ab[1] * t, ap[2] - ab[2] * t));
	}
	return best;
}

/**
 * How much of the interior light each vertex of a group gets, 0-1, against the daylight. In the client's WMO shader
 * the alpha of the first MOCV set is how much of the daylight a vertex gets (1 outdoors), but the client first
 * rewrites it (CMapObjGroup::FixColorVertexAlpha): in the interior and exterior batches to 255 in an exterior group
 * and 0 in the others, so in an interior group only the transition batches (round the portals) keep theirs.
 * Vertices no batch uses (collision) count as interior.
 * See https://wowdev.wiki/WMO#CMapObjGroup::FixColorVertexAlpha; the shader, as reimplemented in WebWowViewerCpp:
 * https://github.com/Deamon87/WebWowViewerCpp/blob/master/wowViewerLib/shaders/slang/forwardRendering/wmoShader.frag.slang
 */
export function wmoInteriorWeights(group: Pick<WmoGroup, 'colors' | 'indices' | 'batches' | 'transBatchCount'>, vertexCount: number): Float32Array {
	const weights = new Float32Array(vertexCount).fill(1);
	const alpha = group.colors;
	if (!alpha) return weights;
	const isTransition = (b: number) => b < group.transBatchCount;
	group.batches.forEach((batch, b) => {
		if (!isTransition(b)) return;
		for (let i = batch.indexStart; i < batch.indexStart + batch.indexCount; i++) {
			const v = group.indices[i];
			weights[v] = 1 - (alpha[v * 4 + 3] ?? 0) / 255;
		}
	});
	// A vertex an interior or exterior batch uses too is interior.
	group.batches.forEach((batch, b) => {
		if (isTransition(b)) return;
		for (let i = batch.indexStart; i < batch.indexStart + batch.indexCount; i++) weights[group.indices[i]] = 1;
	});
	return weights;
}
