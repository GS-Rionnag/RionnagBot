import { isTimeZone } from '#lib/time.ts';

/**
 * The zone a viewer's times are shown in: their saved one, or until they save a profile the one
 * their browser reports. Anything that is not a zone name is ignored.
 */
export function viewerZone(saved: string | undefined, reported: ReturnType<FormData['get']>): string {
	if (saved) return saved;
	return typeof reported === 'string' && reported && isTimeZone(reported) ? reported : 'UTC';
}
