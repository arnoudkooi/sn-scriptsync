import test from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { CAPTURES_FOLDER, prepareCaptureFile, writeCaptureFile } from '../agent/captureOutput';

// Debugger captures written to the workspace: where the file may land, what is
// refused before a capture is stopped, and what the write guarantees.

function workspace() {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-capture-out-'));
	return { root, folder: path.join(root, CAPTURES_FOLDER), cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const AT = new Date('2026-12-09T15:04:05.678Z');

test('no file is prepared unless the caller asks for one', () => {
	const ws = workspace();
	try {
		assert.equal(prepareCaptureFile(ws.root, {}, 'network'), null);
		assert.equal(prepareCaptureFile(ws.root, undefined, 'network'), null);
		assert.equal(prepareCaptureFile(ws.root, { saveToFile: false }, 'network'), null);
		assert.ok(!fs.existsSync(ws.folder), 'nothing is created for a capture that is returned in the reply');
	} finally { ws.cleanup(); }
});

test('saveToFile names the file after the capture and the time, under captures/', () => {
	const ws = workspace();
	try {
		const file = prepareCaptureFile(ws.root, { saveToFile: true }, 'network', AT);
		assert.deepEqual(file, { root: ws.root, filePath: path.join(ws.folder, 'network_2026-12-09T15-04-05.json'), fileName: 'network_2026-12-09T15-04-05.json' });
		assert.ok(fs.statSync(ws.folder).isDirectory());
		assert.ok(!fs.existsSync(file!.filePath), 'preparing does not write the capture');
	} finally { ws.cleanup(); }
});

test('a new captures folder is kept out of git, once', () => {
	const ws = workspace();
	try {
		prepareCaptureFile(ws.root, { saveToFile: true }, 'network', AT);
		const ignore = path.join(ws.folder, '.gitignore');
		assert.equal(fs.readFileSync(ignore, 'utf8'), '*\n');
		// Someone who removes it has decided otherwise: it is not put back.
		fs.unlinkSync(ignore);
		prepareCaptureFile(ws.root, { fileName: 'second' }, 'network', AT);
		assert.ok(!fs.existsSync(ignore));
	} finally { ws.cleanup(); }
});

test('fileName implies saving and always ends in .json', () => {
	const ws = workspace();
	try {
		assert.equal(prepareCaptureFile(ws.root, { fileName: 'slow-list' }, 'network')!.fileName, 'slow-list.json');
		assert.equal(prepareCaptureFile(ws.root, { fileName: ' incident_load.JSON ', saveToFile: true }, 'network')!.fileName, 'incident_load.JSON');
		assert.equal(prepareCaptureFile(ws.root, { fileName: 'run.2' }, 'lifecycle')!.filePath, path.join(ws.folder, 'run.2.json'));
	} finally { ws.cleanup(); }
});

test('a name that is not one plain file name is refused', () => {
	const ws = workspace();
	try {
		for (const fileName of ['../outside', 'sub/file', 'sub\\file', '.hidden', '..', '/etc/passwd', 'C:\\x', 'a b', 'tab\tname', 'x'.repeat(130), '~home', 'nul\0l', 'ok.json/..']) {
			assert.throws(() => prepareCaptureFile(ws.root, { fileName }, 'network'), { code: 'E_INVALID_PARAMS' }, JSON.stringify(fileName));
		}
		for (const params of [{ saveToFile: 'yes' }, { fileName: 7 }, { fileName: '   ' }, { fileName: 'x', saveToFile: false }]) {
			assert.throws(() => prepareCaptureFile(ws.root, params, 'network'), { code: 'E_INVALID_PARAMS' }, JSON.stringify(params));
		}
		assert.throws(() => prepareCaptureFile(undefined, { saveToFile: true }, 'network'), { code: 'E_INVALID_PARAMS' });
		assert.throws(() => prepareCaptureFile('', { saveToFile: true }, 'network'), { code: 'E_INVALID_PARAMS' });
		assert.deepEqual(fs.existsSync(ws.folder) ? fs.readdirSync(ws.folder).filter((n) => n !== '.gitignore') : [], []);
	} finally { ws.cleanup(); }
});

test('an existing file is never replaced: a chosen name is refused, a default name is numbered', () => {
	const ws = workspace();
	try {
		const first = prepareCaptureFile(ws.root, { fileName: 'load' }, 'network')!;
		writeCaptureFile(first, { a: 1 });
		assert.throws(() => prepareCaptureFile(ws.root, { fileName: 'load.json' }, 'network'), (e: any) => e.code === 'E_FILE_EXISTS' && e.details.filePath === first.filePath);

		const one = prepareCaptureFile(ws.root, { saveToFile: true }, 'network', AT)!;
		writeCaptureFile(one, { n: 1 });
		const two = prepareCaptureFile(ws.root, { saveToFile: true }, 'network', AT)!;
		assert.equal(two.fileName, 'network_2026-12-09T15-04-05_2.json');
		writeCaptureFile(two, { n: 2 });
		assert.equal(prepareCaptureFile(ws.root, { saveToFile: true }, 'network', AT)!.fileName, 'network_2026-12-09T15-04-05_3.json');
		assert.deepEqual(JSON.parse(fs.readFileSync(one.filePath, 'utf8')), { n: 1 });
	} finally { ws.cleanup(); }
});

test('the write is exclusive, private and complete JSON', () => {
	const ws = workspace();
	try {
		const file = prepareCaptureFile(ws.root, { fileName: 'out' }, 'network')!;
		const payload = { command: 'stop_network_capture', result: { requests: [{ url: 'https://x/?a=1', body: 'é' }] } };
		const { bytes } = writeCaptureFile(file, payload);
		const text = fs.readFileSync(file.filePath, 'utf8');
		assert.deepEqual(JSON.parse(text), payload);
		assert.equal(bytes, Buffer.byteLength(text));
		assert.ok(text.endsWith('}\n') && text.includes('\n  "command"'), 'readable: one field per line');
		if (process.platform !== 'win32') assert.equal(fs.statSync(file.filePath).mode & 0o777, 0o600);
		// A second write to the same prepared file never replaces the first.
		assert.throws(() => writeCaptureFile(file, { other: true }), { code: 'EEXIST' });
		assert.deepEqual(JSON.parse(fs.readFileSync(file.filePath, 'utf8')), payload);
	} finally { ws.cleanup(); }
});

test('a symbolic link is never written through', { skip: process.platform === 'win32' }, () => {
	const ws = workspace();
	const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'sn-capture-outside-'));
	try {
		// captures/ itself points outside the workspace.
		fs.symlinkSync(outside, ws.folder);
		assert.throws(() => prepareCaptureFile(ws.root, { saveToFile: true }, 'network'), { code: 'E_SECURITY' });
		fs.unlinkSync(ws.folder);

		// The file name is taken by a link (also a dangling one).
		fs.mkdirSync(ws.folder);
		fs.symlinkSync(path.join(outside, 'target.json'), path.join(ws.folder, 'linked.json'));
		assert.throws(() => prepareCaptureFile(ws.root, { fileName: 'linked' }, 'network'), (e: any) => e.code === 'E_SECURITY' || e.code === 'E_FILE_EXISTS');

		// A link that appears between the check and the write.
		const file = prepareCaptureFile(ws.root, { fileName: 'late' }, 'network')!;
		fs.symlinkSync(path.join(outside, 'late.json'), file.filePath);
		assert.throws(() => writeCaptureFile(file, { a: 1 }));
		assert.deepEqual(fs.readdirSync(outside), [], 'nothing was written outside the workspace');
	} finally {
		ws.cleanup();
		fs.rmSync(outside, { recursive: true, force: true });
	}
});

test('captures that is a file, not a folder, is refused before anything is stopped', () => {
	const ws = workspace();
	try {
		fs.writeFileSync(ws.folder, 'not a folder');
		assert.throws(() => prepareCaptureFile(ws.root, { saveToFile: true }, 'network'), (e: any) => e.code === 'E_INVALID_PARAMS' && /not a folder/.test(e.message));
		assert.equal(fs.readFileSync(ws.folder, 'utf8'), 'not a folder');
	} finally { ws.cleanup(); }
});
