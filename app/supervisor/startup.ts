/** The per-user Windows sign-in entry that starts the supervisor with no window. */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const STARTUP_NAME = 'RionnagEsports.vbs';

export function startupScript(paths: {
	node: string;
	cli: string;
	envFile: string;
	appDir: string;
}): string {
	const quote = (value: string) => `"${value.replaceAll('"', '""')}"`;
	const command = `"${paths.node}" "${paths.cli}" run --env "${paths.envFile}"`;
	return [
		'Set shell = CreateObject("WScript.Shell")',
		`shell.CurrentDirectory = ${quote(paths.appDir)}`,
		`shell.Run ${quote(command)}, 0, False`,
		''
	].join('\r\n');
}

export function startupFolder(appData: string): string {
	return join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
}

export function writeStartupEntry(folder: string, script: string): string {
	mkdirSync(folder, { recursive: true });
	const path = join(folder, STARTUP_NAME);
	// Windows Script Host reads Unicode paths reliably only from UTF-16 with a BOM.
	writeFileSync(path, `${String.fromCharCode(0xfeff)}${script}`, 'utf16le');
	return path;
}
