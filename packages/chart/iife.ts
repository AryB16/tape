// Entry for the single-file <script> build: exposes window.Tape.
import { createChart, resourceCounts } from './index.ts';
import { TIMEFRAMES } from '../core/types.ts';

(globalThis as unknown as { Tape: unknown }).Tape = { createChart, resourceCounts, TIMEFRAMES, version: '0.1.0' };
