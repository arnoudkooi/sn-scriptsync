import { CommandHandler } from '../types';
import { connectionCommands } from './connection';
import { recordsCommands } from './records';
import { queryCommands } from './query';
import { searchCommands } from './search';
import { filesCommands } from './files';
import { browserCommands } from './browser';
import { cdpCommands } from './cdp';
import { scopedAppCommands } from './scopedapp';
import { restCommands } from './rest';
import { backgroundCommands } from './background';
import { lifecycleCommands } from './lifecycle';
import { negotiateCommands } from './negotiate';
import { sdkCommands } from './sdk';
import { bulkCommands } from './bulk';
import { profileCommands } from './profile';
import { discoveryCommands } from './discovery';
import { attachmentCommands } from './attachments';

const allHandlers: CommandHandler[] = [
	...connectionCommands,
	...discoveryCommands,
	...recordsCommands,
	...queryCommands,
	...searchCommands,
	...filesCommands,
	...browserCommands,
	...cdpCommands,
	...scopedAppCommands,
	...restCommands,
	...backgroundCommands,
	...lifecycleCommands,
	...negotiateCommands,
	...sdkCommands,
	...bulkCommands,
	...profileCommands,
	...attachmentCommands,
];

const registry = new Map<string, CommandHandler>();
for (const h of allHandlers) {
	if (registry.has(h.name)) {
		throw new Error(`[agent] Duplicate command name: ${h.name}`);
	}
	registry.set(h.name, h);
}

export function getCommand(name: string): CommandHandler | undefined {
	return registry.get(name);
}

export function listCommands(): CommandHandler[] {
	return Array.from(registry.values()).sort((a, b) => a.name.localeCompare(b.name));
}

export function commandNames(): string[] {
	return Array.from(registry.keys()).sort();
}
