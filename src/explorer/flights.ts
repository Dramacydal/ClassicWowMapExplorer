import type { CascStorage } from '../casc/storage';
import type { Db2 } from '../formats/db2';
import { DB2_FILES, loadTable } from './clientDb';
import { FIELDS } from './fields';

export interface FlightNode {
	id: number;
	name: string;
	map: number;
	x: number;
	y: number;
	z: number;
	alliance: boolean;
	horde: boolean;
}

/** An unbroken stretch of a route, on one map: [x, y, z, ...] in WoW coordinates. */
export interface FlightLeg {
	map: number;
	points: number[];
}

/**
 * A direct route between two flight masters. It is one leg unless it jumps, to another map or past
 * a teleport node (as from Zul'Aman, on Outland, to Light's Hope Chapel, on the Eastern Kingdoms),
 * where the next leg starts.
 */
export interface FlightPath {
	id: number;
	from: number;
	to: number;
	cost: number;
	legs: FlightLeg[];
}

/** The flight network: the flight masters players can use, and the routes between them. */
export interface FlightData {
	nodes: FlightNode[];
	paths: FlightPath[];
}

/** The bit of the node in the character's known-nodes mask: a u16, but Anniversary's table keeps it in a pallet whose 4-byte values have junk above it (0x10000 on every node). */
const NODE_BIT_MASK = 0xffff;
/** TaxiPathNode.flags: the route jumps from this node to the next. */
const POINT_TELEPORT = 1;

export const round = (v: number, digits = 2) => Math.round(v * 10 ** digits) / 10 ** digits;

type Table = Pick<Db2, 'ids' | 'getInt' | 'getFloat' | 'getString'>;

/** A node of a TaxiPath (TaxiPathNode): where it is, which map, and what the route does there. */
export interface PathNode {
	/** Its place along the path. */
	i: number;
	x: number;
	y: number;
	z: number;
	map: number;
	flags: number;
	/** Seconds a transport waits here, if its flags say so. */
	delay: number;
}

/** The nodes of each TaxiPath, by the path's ID, in the table's order. */
export function readPathNodes(pointsTable: Table): Map<number, PathNode[]> {
	const points = new Map<number, PathNode[]>();
	for (const id of pointsTable.ids()) {
		const path = pointsTable.getInt(id, FIELDS.TaxiPathNode.PathID)!;
		const list = points.get(path) ?? [];
		list.push({
			i: pointsTable.getInt(id, FIELDS.TaxiPathNode.NodeIndex)!,
			x: pointsTable.getFloat(id, FIELDS.TaxiPathNode.Loc, 0)!,
			y: pointsTable.getFloat(id, FIELDS.TaxiPathNode.Loc, 1)!,
			z: pointsTable.getFloat(id, FIELDS.TaxiPathNode.Loc, 2)!,
			map: pointsTable.getInt(id, FIELDS.TaxiPathNode.ContinentID) ?? 0,
			flags: pointsTable.getInt(id, FIELDS.TaxiPathNode.Flags) ?? 0,
			delay: pointsTable.getInt(id, FIELDS.TaxiPathNode.Delay) ?? 0,
		});
		points.set(path, list);
	}
	return points;
}

/**
 * The flight network from TaxiNodes, TaxiPath and TaxiPathNode, on the given continents. Flight
 * masters players can use are on a continent, have a side, a bit in the character's known-nodes
 * mask and a route to somewhere; the rest are transports, quest flights, tests, and the old rows
 * the client keeps (named "zzOLD...", with no route).
 */
export function buildFlights(nodesTable: Table, pathsTable: Table, pointsTable: Table, continents: Set<number>): FlightData {
	// A node no route starts or ends at isn't in use, whatever its name.
	const routed = new Set<number>();
	for (const id of pathsTable.ids()) {
		routed.add(pathsTable.getInt(id, FIELDS.TaxiPath.FromTaxiNode)!);
		routed.add(pathsTable.getInt(id, FIELDS.TaxiPath.ToTaxiNode)!);
	}
	const nodes = nodesTable.ids().flatMap((id): FlightNode[] => {
		const map = nodesTable.getInt(id, FIELDS.TaxiNodes.ContinentID) ?? -1;
		const flags = nodesTable.getInt(id, FIELDS.TaxiNodes.Flags) ?? 0;
		const name = nodesTable.getString(id, FIELDS.TaxiNodes.Name_lang) ?? '';
		if (!continents.has(map) || !(flags & 3) || !((nodesTable.getInt(id, FIELDS.TaxiNodes.CharacterBitNumber) ?? 0) & NODE_BIT_MASK) || !routed.has(id)) return [];
		const [x, y, z] = [0, 1, 2].map((i) => round(nodesTable.getFloat(id, FIELDS.TaxiNodes.Pos, i)!));
		return [{ id, name, map, x, y, z, alliance: !!(flags & 1), horde: !!(flags & 2) }];
	});
	const nodeIds = new Set(nodes.map((n) => n.id));
	const points = readPathNodes(pointsTable);
	const paths = pathsTable.ids().flatMap((id): FlightPath[] => {
		const from = pathsTable.getInt(id, FIELDS.TaxiPath.FromTaxiNode)!;
		const to = pathsTable.getInt(id, FIELDS.TaxiPath.ToTaxiNode)!;
		const list = points.get(id);
		if (!nodeIds.has(from) || !nodeIds.has(to) || !list || list.length < 2) return [];
		list.sort((a, b) => a.i - b.i);
		// A leg per unbroken stretch: it ends where the map changes and after a teleport node.
		const legs: FlightLeg[] = [];
		list.forEach((p, k) => {
			const prev = list[k - 1];
			if (!prev || prev.map !== p.map || prev.flags & POINT_TELEPORT) legs.push({ map: p.map, points: [] });
			legs.at(-1)!.points.push(round(p.x, 1), round(p.y, 1), round(p.z, 1));
		});
		// A lone node can't be flown along.
		const flown = legs.filter((leg) => leg.points.length >= 6);
		return flown.length ? [{ id, from, to, cost: pathsTable.getInt(id, FIELDS.TaxiPath.Cost) ?? 0, legs: flown }] : [];
	});
	return { nodes, paths };
}

/** The flight network of an install, on the given continents. */
export async function loadFlights(storage: CascStorage, continents: number[]): Promise<FlightData> {
	const [nodes, paths, points] = await Promise.all([
		loadTable(storage, DB2_FILES.TaxiNodes),
		loadTable(storage, DB2_FILES.TaxiPath),
		loadTable(storage, DB2_FILES.TaxiPathNode),
	]);
	return buildFlights(nodes, paths, points, new Set(continents));
}
