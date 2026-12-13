// Entry for the single-file <script> build: exposes window.Tape.
import { createChart, resourceCounts } from './index.ts';
import { TIMEFRAMES } from '../core/types.ts';
import { createFaultyFeed, syntheticTicks } from '../testing/index.ts';

(globalThis as unknown as { Tape: unknown }).Tape = { createChart, resourceCounts, TIMEFRAMES, testing: { createFaultyFeed, syntheticTicks }, version: '0.1.0' };
