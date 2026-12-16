import { expect, test } from 'bun:test';
import { nightGlowStrength } from '../src/viewer/nightGlow';

/** Half-minutes since midnight at an hour and minute. */
const at = (hours: number, minutes = 0) => (hours * 60 + minutes) * 2;

test('materials that glow at night glow fully from 21:30 to 06:00 and not at all from 07:00 to 20:30', () => {
	for (const t of [at(0), at(3), at(5, 59), at(6), at(21, 30), at(23, 59)]) expect(nightGlowStrength(t)).toBeCloseTo(1, 3);
	for (const t of [at(7), at(12), at(18), at(20, 30)]) expect(nightGlowStrength(t)).toBeCloseTo(0, 3);
});

test('they fade over the hour of dusk and of dawn', () => {
	// Half way through 06:00-07:00 and through 20:30-21:30.
	expect(nightGlowStrength(at(6, 30))).toBeCloseTo(0.5, 2);
	expect(nightGlowStrength(at(21))).toBeCloseTo(0.5, 2);
	// Falling in the morning, rising at night.
	expect(nightGlowStrength(at(6, 15))).toBeGreaterThan(nightGlowStrength(at(6, 45)));
	expect(nightGlowStrength(at(20, 45))).toBeLessThan(nightGlowStrength(at(21, 15)));
});

test('the time wraps round the day', () => {
	expect(nightGlowStrength(at(24, 30) )).toBeCloseTo(nightGlowStrength(at(0, 30)), 6);
	expect(nightGlowStrength(-at(1))).toBeCloseTo(nightGlowStrength(at(23)), 6);
});
