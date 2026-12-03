import * as http from 'http';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { AddressInfo } from 'net';
import { dispatchAgentCommand } from '../dispatcher';
import { httpStatusForCode } from '../errors';
import { AgentRequest, AgentResponse } from '../types';
import { commandNames } from '../commands';
import * as pendingRegistry from '../pendingRegistry';
import { writePortFile, deletePortFile, reassertPortFiles, getPortFilePath, globalPortFilePath, AGENT_API_VERSION, AGENT_API_FIXED_PORT } from '../portFile';

const MAX_BODY_BYTES = 10 * 1024 * 1024; // 10 MB – attachments push this up

/**
 * The canonical short connect instruction for AI agents.
 *
 * Points at the CLI rather than the raw HTTP API on purpose: an agent that
 * shells out to `snu` gets argument validation, review gating and error codes,
 * where one hand-rolling requests against 127.0.0.1 gets none of it and has to
 * be told about port files and token headers first.
 */
const CONNECT_LINES = [
	'Use snu (CLI or MCP) to work with ServiceNow through ScriptSync.',
	'Start with snu_discover (MCP) or snu discover --json (CLI). Follow the returned commands and permissions.',
	'If snu is not installed, run npx -y @snutils/snu@latest setup. On older versions, use snu_get_context or snu context --json.',
];

/** For the clipboard, the helper tab, and anywhere an agent is configured. */
export const AGENT_CONNECT_SNIPPET = [
	...CONNECT_LINES,
	`Raw API docs: http://127.0.0.1:${AGENT_API_FIXED_PORT}/api/instructions`,
].join('\n');

/**
 * The same guidance served AT /api/instructions, without the line pointing back
 * to that page. A reader who has already fetched the docs does not need to be
 * sent to the docs, and the full HTTP contract — port files, token header,
 * every command — is in the body directly below it.
 */
export const AGENT_CONNECT_SNIPPET_SERVED = [
	...CONNECT_LINES,
	'The raw HTTP API, including port discovery and the auth header, is documented below.',
].join('\n');

export interface HttpServerState {
	server: http.Server;
	port: number;
	token: string;
	portFilePath?: string;
	portFileHeartbeat?: NodeJS.Timeout;
}

/** How often the bridge re-asserts its port files (cheap stat + small read). */
const PORT_FILE_HEARTBEAT_MS = 60_000;

function readJsonBody(req: http.IncomingMessage): Promise<any> {
	return new Promise((resolve, reject) => {
		let size = 0;
		const chunks: Buffer[] = [];
		req.on('data', (c: Buffer) => {
			size += c.length;
			if (size > MAX_BODY_BYTES) {
				req.destroy();
				reject(new Error(`Request body exceeds ${MAX_BODY_BYTES} bytes`));
				return;
			}
			chunks.push(c);
		});
		req.on('end', () => {
			if (chunks.length === 0) return resolve(undefined);
			const raw = Buffer.concat(chunks).toString('utf8');
			try {
				resolve(raw ? JSON.parse(raw) : undefined);
			} catch (e: any) {
				reject(new Error(`Invalid JSON: ${e?.message || e}`));
			}
		});
		req.on('error', reject);
	});
}

function sendJson(res: http.ServerResponse, status: number, body: any) {
	const payload = JSON.stringify(body);
	res.writeHead(status, {
		'content-type': 'application/json; charset=utf-8',
		'content-length': Buffer.byteLength(payload),
		'cache-control': 'no-store',
	});
	res.end(payload);
}

function authOk(req: http.IncomingMessage, token: string): boolean {
	const header = req.headers['x-agent-token'];
	if (Array.isArray(header)) return header[0] === token;
	return header === token;
}

function sendMarkdown(res: http.ServerResponse, body: string) {
	const payload = Buffer.from(body, 'utf8');
	res.writeHead(200, {
		'content-type': 'text/markdown; charset=utf-8',
		'content-length': payload.length,
		'cache-control': 'no-store',
	});
	res.end(payload);
}

/** Only allow plain skill-folder names — no separators, no traversal. */
function safeSkillName(name: string): boolean {
	return /^[a-z0-9-]+$/i.test(name);
}

async function probeAndYieldStandalone(fixedPort: number): Promise<void> {
	// Candidate HTTP endpoints for a standalone bridge: the fixed port, plus
	// whatever the port files claim — a bridge whose HTTP bind lost the race
	// for the fixed port sits on an ephemeral port only the files know about.
	const ports: number[] = [fixedPort];
	const fileTokens = new Map<number, string>(); // pid -> token
	try {
		const candidates = [getPortFilePath(), globalPortFilePath()]
			.filter((p): p is string => !!p && fs.existsSync(p));
		for (const portFile of candidates) {
			try {
				const data = JSON.parse(fs.readFileSync(portFile, 'utf8'));
				if (typeof data?.port === 'number' && !ports.includes(data.port)) ports.push(data.port);
				if (typeof data?.pid === 'number' && typeof data?.token === 'string' && !fileTokens.has(data.pid)) {
					fileTokens.set(data.pid, data.token);
				}
			} catch { /* corrupt candidate — skip */ }
		}
	} catch { /* ignore */ }

	for (const port of ports) {
		try {
			const controller = new AbortController();
			const t = setTimeout(() => controller.abort(), 800);
			const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: controller.signal });
			clearTimeout(t);
			if (!res.ok) continue;
			const health: any = await res.json();
			if (health?.hostKind !== 'standalone') continue;
			// A stale workspace port file can coexist with the live global
			// standalone file. Select the token belonging to the process we
			// just probed instead of blindly preferring the workspace copy.
			const token = fileTokens.get(health.pid) || '';
			if (!token) continue;
			const yieldCtrl = new AbortController();
			const yt = setTimeout(() => yieldCtrl.abort(), 1000);
			await fetch(`http://127.0.0.1:${port}/api`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json', 'X-Agent-Token': token },
				body: JSON.stringify({ id: 'vscode_yield', command: 'yield' }),
				signal: yieldCtrl.signal,
			});
			clearTimeout(yt);
			await new Promise((r) => setTimeout(r, 150));
			return;
		} catch {
			// Nothing (or nothing healthy) on this candidate — try the next.
		}
	}
}

export async function startAgentHttpServer(opts: {
	extensionVersion?: string;
	onLog?: (msg: string) => void;
	/** Absolute path to the packaged agentrules/ folder (instructions + skills).
	 * When set, the server serves its own always-current docs. */
	docsDir?: string;
	/** The resolved ScriptSync sync folder. Reported in health and the port
	 * descriptor so a second window can name which workspace owns the bridge. */
	workspaceRoot?: string;
}): Promise<HttpServerState> {
	const token = crypto.randomBytes(16).toString('hex');
	const log = opts.onLog || (() => { /* noop */ });
	const startedAt = Date.now();

	const server = http.createServer(async (req, res) => {
		try {
			if (!req.url) return sendJson(res, 404, { status: 'error', code: 'E_INVALID_REQUEST', error: 'No URL' });

			const url = new URL(req.url, 'http://127.0.0.1');

			// Health endpoint – no auth, used by agents to discover whether the
			// extension is up and to read feature flags.
			//
			// hostKind is what lets a caller tell an editor-hosted bridge from a
			// standalone one. Omitting it is why `snu status` reported
			// `hostKind: unknown` for a perfectly healthy editor bridge, and why a
			// second window's yield probe could not identify the current owner.
			if (req.method === 'GET' && url.pathname === '/api/health') {
				return sendJson(res, 200, {
					status: 'success',
					// `transportApiVersion` is the real name: it versions this
					// HTTP/WebSocket contract and nothing else. `apiVersion` was
					// ambiguous against the instructions marker, which used the same
					// word for an unrelated number. The alias stays because older
					// CLIs read it and must keep working.
					transportApiVersion: AGENT_API_VERSION,
					apiVersion: AGENT_API_VERSION,
					hostKind: 'vscode',
					commands: commandNames(),
					pid: process.pid,
					startedAt: startedAt,
					extensionVersion: opts.extensionVersion,
					workspaceRoot: opts.workspaceRoot,
				});
			}

			// Self-describing docs – no auth (shipped documentation, no secrets).
			// The connect snippet points here so instructions can never drift
			// from the installed extension version.
			if (req.method === 'GET' && url.pathname === '/api/instructions' && opts.docsDir) {
				try {
					const core = fs.readFileSync(path.join(opts.docsDir, 'agentinstructions.md'), 'utf8');
					return sendMarkdown(res, `${AGENT_CONNECT_SNIPPET_SERVED}\n\nOn-demand skills: GET /api/skills (index) and /api/skills/<name> (full skill).\n\n---\n\n${core}`);
				} catch {
					return sendJson(res, 404, { status: 'error', code: 'E_NOT_FOUND', error: 'Instructions not available in this install' });
				}
			}
			if (req.method === 'GET' && url.pathname === '/api/skills' && opts.docsDir) {
				try {
					const manifest = JSON.parse(fs.readFileSync(path.join(opts.docsDir, 'skills', '_skills.json'), 'utf8'));
					return sendJson(res, 200, { status: 'success', skills: manifest });
				} catch {
					return sendJson(res, 404, { status: 'error', code: 'E_NOT_FOUND', error: 'Skill manifest not available in this install' });
				}
			}
			if (req.method === 'GET' && url.pathname.startsWith('/api/skills/') && opts.docsDir) {
				const name = url.pathname.slice('/api/skills/'.length);
				if (!safeSkillName(name)) {
					return sendJson(res, 400, { status: 'error', code: 'E_INVALID_REQUEST', error: 'Invalid skill name' });
				}
				try {
					const skill = fs.readFileSync(path.join(opts.docsDir, 'skills', name, 'SKILL.md'), 'utf8');
					return sendMarkdown(res, skill);
				} catch {
					return sendJson(res, 404, { status: 'error', code: 'E_NOT_FOUND', error: `No such skill: ${name}` });
				}
			}

			if (!authOk(req, token)) {
				return sendJson(res, 401, {
					status: 'error',
					code: 'E_UNAUTHORIZED',
					error: 'Missing or invalid X-Agent-Token header. Read ~/.sn-scriptsync/agent-port.json (or <workspace>/.vscode/sn-agent-port.json) for the current token.',
				});
			}

			if (req.method === 'POST' && url.pathname === '/api') {
				let body: any;
				let parsedRequestId: string | undefined;

				const cancelPendingRequest = () => {
					if (!res.writableEnded && parsedRequestId) {
						pendingRegistry.cancel(parsedRequestId, 'HTTP_REQUEST_CLOSED');
					}
				};
				req.on('aborted', cancelPendingRequest);
				res.on('close', cancelPendingRequest);

				try {
					body = await readJsonBody(req);
				} catch (e: any) {
					log(`[agent-http] bad request body: ${e?.message || e}`);
					return sendJson(res, 400, {
						status: 'error', code: 'E_INVALID_REQUEST', error: 'Invalid or oversized JSON body',
					});
				}
				if (!body || typeof body !== 'object') {
					return sendJson(res, 400, {
						status: 'error', code: 'E_INVALID_REQUEST', error: 'Body must be a JSON object',
					});
				}

				// Generate an id if the agent omitted one – makes curl quickstart trivial.
				if (!body.id) body.id = `http_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;
				parsedRequestId = body.id;

				const response: AgentResponse = await dispatchAgentCommand(body as AgentRequest);
				const status = response.status === 'success' ? 200 : httpStatusForCode(response.code);
				return sendJson(res, status, response);
			}

			sendJson(res, 404, { status: 'error', code: 'E_UNKNOWN_COMMAND', error: `No route for ${req.method} ${url.pathname}` });
		} catch (e: any) {
			log(`[agent-http] internal error: ${e?.stack || e?.message || e}`);
			try { sendJson(res, 500, { status: 'error', code: 'E_INTERNAL', error: 'Internal error' }); } catch { /* ignore */ }
		}
	});

	// If a standalone bridge daemon (snu serve / in-process MCP) is running, request a graceful yield
	await probeAndYieldStandalone(AGENT_API_FIXED_PORT);

	// Prefer the fixed port so the connect instruction is a static sentence;
	// fall back to an ephemeral port when it's taken (second window, another
	// app). The port files always carry the actual port either way.
	const listenOn = (port: number) => new Promise<void>((resolve, reject) => {
		server.once('error', reject);
		server.listen(port, '127.0.0.1', () => {
			server.off('error', reject);
			resolve();
		});
	});
	try {
		await listenOn(AGENT_API_FIXED_PORT);
	} catch (e: any) {
		log(`[agent-http] port ${AGENT_API_FIXED_PORT} unavailable (${e?.code || e?.message || e}), falling back to an ephemeral port`);
		await listenOn(0);
	}

	const address = server.address() as AddressInfo | null;
	const port = address?.port ?? 0;

	const portFilePath = writePortFile({
		port,
		token,
		pid: process.pid,
		hostKind: 'vscode',
		extensionVersion: opts.extensionVersion,
		workspaceRoot: opts.workspaceRoot,
	});

	log(`[agent-http] listening on 127.0.0.1:${port}, port file: ${portFilePath || 'n/a'}`);

	// Self-heal: another process (notably an older ScriptSync build in a second
	// editor window) can delete or clobber the port files while this bridge is
	// alive, making it undiscoverable. Re-assert them on a slow heartbeat.
	const portFileHeartbeat = setInterval(() => {
		void reassertPortFiles().catch(() => { /* best effort */ });
	}, PORT_FILE_HEARTBEAT_MS);
	portFileHeartbeat.unref?.();

	return { server, port, token, portFilePath, portFileHeartbeat };
}

export function stopAgentHttpServer(state: HttpServerState | undefined): Promise<void> {
	return new Promise((resolve) => {
		if (state?.portFileHeartbeat) clearInterval(state.portFileHeartbeat);
		deletePortFile();
		if (!state) return resolve();
		try {
			state.server.close(() => resolve());
		} catch {
			resolve();
		}
	});
}
