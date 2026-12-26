import { it } from 'vitest';
import { driveLaps } from './support/laps';
import { mapBuilt } from './support/map';

it.skipIf(!mapBuilt)('car completes the Gachibowli and Financial District loop', () => driveLaps('car', 1, 'financial'), 240_000);
