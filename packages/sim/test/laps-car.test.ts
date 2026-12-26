import { it } from 'vitest';
import { driveLaps } from './support/laps';
import { mapBuilt } from './support/map';

const laps = Number(process.env.LAPS ?? 1);
it.skipIf(!mapBuilt)('car completes the bridge loop, parks, walks and recovers', () => driveLaps('car', laps), 240_000);
