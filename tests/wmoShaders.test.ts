import { expect, test } from 'bun:test';
import { WMO_SHADER_EXTRA_TEXTURES, WMO_SHADER_PARALLAX } from '../src/formats/wmo';
import { textureCount } from '../src/viewer/shaders/combiners';
import { BUILDINGS } from '../src/viewer/shaders/wmo';

test('every building shader the viewer draws is given the textures its formula reads', () => {
	const read = Object.fromEntries(Object.entries(BUILDINGS).map(([shader, b]) => [shader, textureCount(b.combiner) - 1]).filter(([, n]) => n));
	// The ice's six textures are read by a part of their own.
	expect(WMO_SHADER_EXTRA_TEXTURES).toEqual({ ...read, [WMO_SHADER_PARALLAX]: 5 });
});
