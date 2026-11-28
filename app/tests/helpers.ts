import type { Logger } from '../src/lib/server/log.ts';

export const silentLogger: Logger = { info() {}, warn() {}, error() {} };
