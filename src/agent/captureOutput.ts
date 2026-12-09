/**
 * Debugger captures written to the workspace instead of returned in the reply.
 *
 * A capture exists only until it is stopped, so everything that can refuse a
 * file (no workspace, an unusable name, a file that is already there, a folder
 * that cannot be created) is checked by prepareCaptureFile before the stop is
 * sent. What can still fail afterwards is the write itself; the caller then
 * returns the data in the reply, so a capture is never lost to a full disk.
 *
 * Files land flat in captures/ under the workspace root. The file watcher only
 * acts on instance/table/file paths, so they are never synced. The folder gets
 * a .gitignore when it is first created: a full capture can hold response
 * bodies and session headers, which do not belong in a repository.
 *
 * No vscode import: unit-tested with plain Node.
 */

import * as fs from 'fs';
import * as path from 'path';
import { assertPathWithinRoot, safeJoinUnderRoot } from '../pathSafety';

export const CAPTURES_FOLDER = 'captures';

// One plain file name. No folder, no leading dot, always .json.
const FILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;

export interface CaptureFile {
	root: string;
	filePath: string;
	fileName: string;
}

function fail(code: string, message: string, details?: any): never {
	throw Object.assign(new Error(message), { code, ...(details ? { details } : {}) });
}

function lstatOrNull(file: string): fs.Stats | null {
	try {
		return fs.lstatSync(file);
	} catch (error: any) {
		if (error?.code === 'ENOENT') return null;
		throw error;
	}
}

/**
 * The file a capture goes to, or null when the caller did not ask for one.
 * `saveToFile: true` picks a name from `prefix` and the time; `fileName` asks
 * for a specific one and implies saving. Creates captures/ when it is missing.
 */
export function prepareCaptureFile(root: string | undefined, params: any, prefix: string, now: Date = new Date()): CaptureFile | null {
	const save = params?.saveToFile;
	const named = params?.fileName;
	if (save !== undefined && typeof save !== 'boolean') fail('E_INVALID_PARAMS', 'saveToFile must be true or false.');
	if (named !== undefined && (typeof named !== 'string' || !named.trim())) fail('E_INVALID_PARAMS', 'fileName must be a file name.');
	if (named !== undefined && save === false) fail('E_INVALID_PARAMS', 'fileName only applies when the capture is saved to a file. Leave out fileName, or leave out saveToFile.');
	if (save !== true && named === undefined) return null;
	if (!root) fail('E_INVALID_PARAMS', 'A workspace folder is required to save a capture to a file.');

	let fileName: string;
	if (named !== undefined) {
		const trimmed = named.trim();
		fileName = /\.json$/i.test(trimmed) ? trimmed : `${trimmed}.json`;
		if (!FILE_NAME_RE.test(fileName)) {
			fail('E_INVALID_PARAMS', 'fileName must be a plain file name of letters, digits, dot, dash and underscore, without a folder. It is saved under captures/.');
		}
	} else {
		fileName = `${prefix}_${now.toISOString().replace(/[:.]/g, '-').slice(0, 19)}.json`;
	}

	// The folder first: a link is refused, a missing folder is created, and
	// anything else that is not a folder is reported as such.
	let folder: string;
	try {
		folder = safeJoinUnderRoot(root, CAPTURES_FOLDER);
	} catch (error: any) {
		fail('E_SECURITY', `The capture cannot be saved under ${CAPTURES_FOLDER}/: ${error?.message || error}`);
	}
	let isFolder = false;
	try {
		if (!lstatOrNull(folder)) {
			fs.mkdirSync(folder, { recursive: true });
			fs.writeFileSync(path.join(folder, '.gitignore'), '*\n', { flag: 'wx' });
		}
		isFolder = fs.lstatSync(folder).isDirectory();
		if (isFolder) fs.accessSync(folder, fs.constants.W_OK);
	} catch (error: any) {
		fail('E_INVALID_PARAMS', `The folder ${CAPTURES_FOLDER}/ in the workspace cannot be written to: ${error?.message || error}`);
	}
	if (!isFolder) fail('E_INVALID_PARAMS', `${CAPTURES_FOLDER} in the workspace is not a folder, so a capture cannot be saved there.`);

	let filePath: string;
	try {
		filePath = safeJoinUnderRoot(root, CAPTURES_FOLDER, fileName);
	} catch (error: any) {
		fail('E_SECURITY', `The capture cannot be saved as ${CAPTURES_FOLDER}/${fileName}: ${error?.message || error}`);
	}

	if (lstatOrNull(filePath)) {
		if (named !== undefined) {
			fail('E_FILE_EXISTS', `${CAPTURES_FOLDER}/${fileName} already exists. Choose another fileName.`, { filePath });
		}
		// Two captures saved in the same second: number the later ones.
		const stem = fileName.slice(0, -'.json'.length);
		let free = '';
		for (let n = 2; n <= 99 && !free; n++) {
			const candidate = safeJoinUnderRoot(root, CAPTURES_FOLDER, `${stem}_${n}.json`);
			if (!lstatOrNull(candidate)) free = candidate;
		}
		if (!free) fail('E_FILE_EXISTS', `${CAPTURES_FOLDER}/${fileName} already exists. Pass a fileName.`, { filePath });
		filePath = free;
		fileName = path.basename(free);
	}
	return { root, filePath, fileName };
}

/**
 * Write the capture as JSON. Creates the file exclusively (never follows or
 * replaces what is there) and readable by the user only. Throws when the write
 * fails; a partly written file is removed.
 */
export function writeCaptureFile(target: CaptureFile, payload: unknown): { bytes: number } {
	// Again right before the write: a path component may have changed since the check.
	assertPathWithinRoot(target.filePath, target.root);
	const text = JSON.stringify(payload, null, 2) + '\n';
	try {
		fs.writeFileSync(target.filePath, text, { flag: 'wx', mode: 0o600 });
	} catch (error: any) {
		if (error?.code !== 'EEXIST') {
			try { fs.unlinkSync(target.filePath); } catch { /* nothing was written */ }
		}
		throw error;
	}
	return { bytes: Buffer.byteLength(text) };
}
