import { it } from 'vitest';
import { driveLaps } from './support/laps';
import { mapBuilt } from './support/map';

const laps = Math.min(2, Number(process.env.LAPS ?? 1));
it.skipIf(!mapBuilt)('car completes the HITEC City loop through both flyovers and three underpasses', () => driveLaps('car', laps, 'hitec'), 240_000);
