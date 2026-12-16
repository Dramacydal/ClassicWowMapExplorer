/** Half-minutes in a day, as the viewer counts the time of day. */
const DAY = 2880;

/** The client's night curve (DayNight curve 0): by the fraction of the day, 1 at night and 0 by day, with an hour of dusk and of dawn. */
const CURVE: [number, number][] = [[0.25, 1], [0.29166666, 0], [0.85416663, 0], [0.89583331, 1]];

/**
 * How strongly the materials that glow at night (the SIDN ones, the lit windows of buildings) glow at a
 * time of day (half-minutes since midnight): 1 from 21:30 to 06:00, 0 from 07:00 to 20:30, between in
 * the hour on either side.
 */
export function nightGlowStrength(t: number): number {
	const day = (((t % DAY) + DAY) % DAY) / DAY;
	let index = 0;
	while (index < CURVE.length && day > CURVE[index][0]) index++;
	const to = CURVE[index % CURVE.length];
	const from = CURVE[(index + CURVE.length - 1) % CURVE.length];
	const range = (to[0] - from[0] + 1) % 1;
	if (range < 0.001) return from[1];
	const along = ((day - from[0] + 1) % 1) / range;
	return from[1] + along * (to[1] - from[1]);
}
