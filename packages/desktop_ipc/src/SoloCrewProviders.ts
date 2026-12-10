// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the model providers a SoloCrew agent's Claude Code can send its model requests to instead of its
// Claude config's own account: providers with an Anthropic-compatible endpoint, and LM Studio on the
// agent's own Mac. Everything else stays the config's: its instructions, skills, memory and sign-in, the
// Discord plugin, the channel and the window. Data only, shared by the Mac app and the window; only the
// Mac app puts any of it in an agent's environment or on its command line.

import {SOLOCREW_MODELS} from '@fluxer/desktop_ipc/src/SoloCrewContract';

export type SoloCrewProviderId = 'kimi' | 'qwen' | 'glm' | 'minimax' | 'deepseek' | 'lmstudio';

export interface SoloCrewProviderModel {
	/** What Claude Code gets with --model; `[1m]` is Claude Code's own marker for a long context, stripped before a request. */
	readonly id: string;
	readonly name: string;
}

export interface SoloCrewProvider {
	readonly id: SoloCrewProviderId;
	readonly name: string;
	/** It bills each token, rather than a plan's allowance. */
	readonly perToken: boolean;
	/** The key store's name for its API key; null for LM Studio, which needs none. */
	readonly keyName: string | null;
	/** Its models, the default first; none for LM Studio, whose models are those it has on the agent's Mac. */
	readonly models: ReadonlyArray<SoloCrewProviderModel>;
}

export const LMSTUDIO: SoloCrewProviderId = 'lmstudio';

export const SOLOCREW_PROVIDERS: ReadonlyArray<SoloCrewProvider> = [
	{
		id: 'kimi',
		name: 'Kimi',
		perToken: false,
		keyName: 'KIMI_API_KEY',
		models: [{id: 'k3.1-pro', name: 'Kimi K3.1 Pro'}],
	},
	{
		id: 'qwen',
		name: 'Qwen',
		perToken: false,
		keyName: 'QWEN_API_KEY',
		models: [
			{id: 'qwen3.8-max[1m]', name: 'Qwen3.8 Max'},
			{id: 'qwen3.8-flash[1m]', name: 'Qwen3.8 Flash'},
		],
	},
	{
		id: 'glm',
		name: 'GLM',
		perToken: false,
		keyName: 'GLM_API_KEY',
		models: [
			{id: 'glm-5.3[1m]', name: 'GLM-5.3'},
			{id: 'glm-5.3-flash[1m]', name: 'GLM-5.3 Flash'},
		],
	},
	{
		id: 'minimax',
		name: 'MiniMax',
		perToken: false,
		keyName: 'MINIMAX_API_KEY',
		models: [
			{id: 'MiniMax-M4[1m]', name: 'MiniMax-M4'},
			{id: 'MiniMax-M3.1-Flash[1m]', name: 'MiniMax-M3.1 Flash'},
		],
	},
	{
		id: 'deepseek',
		name: 'DeepSeek',
		perToken: true,
		keyName: 'DEEPSEEK_API_KEY',
		models: [
			{id: 'deepseek-flash[1m]', name: 'DeepSeek V4.1 Flash'},
			{id: 'deepseek-v4-pro[1m]', name: 'DeepSeek V4 Pro'},
		],
	},
	{id: 'lmstudio', name: 'LM Studio', perToken: false, keyName: null, models: []},
];

/** The provider of that ID; undefined for null and for one this build doesn't know. */
export function soloCrewProvider(id: string | null): SoloCrewProvider | undefined {
	return SOLOCREW_PROVIDERS.find((provider) => provider.id === id);
}

export function isProviderId(value: unknown): value is SoloCrewProviderId {
	return typeof value === 'string' && soloCrewProvider(value) !== undefined;
}

// A model key as LM Studio names one: 1 to 200 ASCII letters, digits and . _ - / @ :, not starting with -, so
// it is one argument and one environment value, with no tab or newline, wherever it goes.
const LMSTUDIO_MODEL = /^[A-Za-z0-9._/@:][A-Za-z0-9._/@:-]{0,199}$/;

export function isLmStudioModel(value: unknown): value is string {
	return typeof value === 'string' && LMSTUDIO_MODEL.test(value);
}

/**
 * Whether a save may send `value` as an agent's model, whatever its provider: a model key as LM Studio names
 * one (the Claude aliases among them) or a listed provider's model ID, whose `[1m]` no LM Studio key has.
 * Whether it fits the agent's provider is modelFits'.
 */
export function isAgentModel(value: unknown): value is string {
	return isLmStudioModel(value) || SOLOCREW_PROVIDERS.some((provider) => provider.models.some(({id}) => id === value));
}

/**
 * Whether `model` fits `provider`: with none (the Claude config's own account), one of Claude Code's aliases;
 * with a cloud provider, one of its models; with LM Studio, a model key as it names one. None fits each, for
 * the config's own model or the provider's default (LM Studio's start asks for one). A provider a later build
 * knows isn't this one's to judge: any model fits it, and its start is refused anyway.
 */
export function modelFits(provider: string | null, model: string | null): boolean {
	if (model === null) return true;
	if (provider === null) return (SOLOCREW_MODELS as ReadonlyArray<string>).includes(model);
	const known = soloCrewProvider(provider);
	if (known === undefined) return true;
	return known.id === LMSTUDIO ? isLmStudioModel(model) : known.models.some(({id}) => id === model);
}

/**
 * What an LM Studio agent's Claude Code runs with, besides ANTHROPIC_BASE_URL and
 * CLAUDE_CODE_MAX_CONTEXT_TOKENS, which the window's LM Studio step finds. Every model slot is the agent's
 * model, so subagents and background work stay on the same Mac. The token is a fixed placeholder LM Studio
 * doesn't check, no secret: set, it keeps Claude Code from sending the config's claude.ai token there. The
 * total-tokens reminder and the attribution header would change the prompt from turn to turn, which LM
 * Studio's prompt cache can't reuse; LM Studio sends nothing until a tool call is complete, hence the long
 * timeouts. Never ANTHROPIC_MODEL (the model goes with --model), CLAUDE_CODE_EFFORT_LEVEL (the agent's effort
 * applies) or a variable that skips Claude Code's feature flags, such as CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC
 * or DISABLE_TELEMETRY (channels are off without them).
 */
export function lmStudioEnvironment(model: string): Readonly<Record<string, string>> {
	return {
		ANTHROPIC_DEFAULT_FABLE_MODEL: model,
		ANTHROPIC_DEFAULT_OPUS_MODEL: model,
		ANTHROPIC_DEFAULT_SONNET_MODEL: model,
		ANTHROPIC_DEFAULT_HAIKU_MODEL: model,
		CLAUDE_CODE_SUBAGENT_MODEL: model,
		ANTHROPIC_AUTH_TOKEN: 'lmstudio',
		CLAUDE_CODE_MAX_OUTPUT_TOKENS: '16000',
		CLAUDE_CODE_TOTAL_TOKENS_REMINDER: 'off',
		CLAUDE_CODE_ATTRIBUTION_HEADER: '0',
		API_TIMEOUT_MS: '3600000',
		API_FORCE_IDLE_TIMEOUT: '0',
		CLAUDE_STREAM_IDLE_TIMEOUT_MS: '1800000',
	};
}
