import * as path from 'path';
import { CommandHandler } from '../types';
import { discover } from '../discovery';
import { commandNames, getCommand } from './index';
import { getRuntime } from '../runtime';
import { getSetting, hasBrowserDebugger } from './_shared';
import { resolveInstanceFolder } from '../instanceResolver';
import { AgentError } from '../errors';
import { resolveGateMode } from '../policy';

const get_discovery: CommandHandler = {
  name: 'get_discovery',
  noInstance: true,
  docs: {
    summary: 'Start here: discover live commands, schemas, session status, license requirements and permissions in one read-only call.',
    request: { command: 'get_discovery', id: 'discover_1', instance: 'dev12345' },
    notes: 'The default is a compact command index. Pass params.command for one command and its raw Agent API paramsSchema, params.category to filter, or params.includeSchemas:true for every schema. Pass params.params with params.command to evaluate parameter-dependent permissions without executing it. Works without a helper tab. Session and capability probes are bounded; unknown is never reported as ready.',
  },
  async handle(ctx, params) {
    const hostGates = Object.fromEntries(['backgroundScripts', 'deleteRecords', 'createArtifacts', 'updateRecords', 'browserDebugger', 'restRequest'].map(gate => [gate,
      gate === 'browserDebugger'
        ? hasBrowserDebugger(ctx.getHelperBuildInfo()) && getSetting('browserDebugger.enabled', true)
        : getSetting<boolean>(`${gate}.enabled`, gate === 'createArtifacts' || (gate === 'updateRecords' && getSetting<boolean>('createArtifacts.enabled', true))),
    ]));
    try {
      return await discover({
        commands: commandNames(), hostGates,
        policyCapabilities: ctx.getHelperBuildInfo()?.capabilities ?? {},
        instanceGate: (origin, gate) => resolveGateMode(ctx.getInstanceGates?.(origin), gate) ?? 'off',
        reviewWrites: ctx.reviewWritesEnabled(), reviewHighRisk: true,
        resolveInstance: instance => path.basename(resolveInstanceFolder(instance, false, getRuntime().getLiveInstances?.() || [])),
        read: async (name, instance) => {
          const handler = getCommand(name)!;
          const request = { ...ctx.request, id: `${ctx.request.id}_${name}`, command: name, instance, params: {} };
          const instanceFolder = instance ? resolveInstanceFolder(instance) : ctx.instanceFolder;
          return handler.handle({ ...ctx, request, instanceFolder,
            waitForBrowserResponse: (id, timeout) => ctx.waitForBrowserResponse(id, Math.min(timeout ?? 5000, 5000)),
          }, {});
        },
      }, ctx.request.instance, params);
    } catch (error: any) {
      if (error.code) throw new AgentError(error.code, error.message);
      throw error;
    }
  },
};
export const discoveryCommands: CommandHandler[] = [get_discovery];
