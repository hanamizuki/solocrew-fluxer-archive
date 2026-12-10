// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the model providers' list, which the Mac app and the window share, and what an LM Studio agent's
// window is given from it.

import {SOLOCREW_MODELS} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {
	isAgentModel,
	isLmStudioModel,
	isProviderId,
	LMSTUDIO,
	lmStudioEnvironment,
	modelFits,
	SOLOCREW_PROVIDERS,
} from '@fluxer/desktop_ipc/src/SoloCrewProviders';
import {describe, expect, it} from 'vitest';

describe('the model providers', () => {
	it('lists each with its ID, name, key name and models, the default first, DeepSeek alone billed per token', () => {
		expect(SOLOCREW_PROVIDERS.map(({id, name, keyName}) => [id, name, keyName])).toEqual([
			['kimi', 'Kimi', 'KIMI_API_KEY'],
			['qwen', 'Qwen', 'QWEN_API_KEY'],
			['glm', 'GLM', 'GLM_API_KEY'],
			['minimax', 'MiniMax', 'MINIMAX_API_KEY'],
			['deepseek', 'DeepSeek', 'DEEPSEEK_API_KEY'],
			['lmstudio', 'LM Studio', null],
		]);
		expect(SOLOCREW_PROVIDERS.filter((provider) => provider.perToken).map(({id}) => id)).toEqual(['deepseek']);
		expect(SOLOCREW_PROVIDERS.map(({id, models}) => [id, models.map((model) => model.id)])).toEqual([
			['kimi', ['k3.1-pro']],
			['qwen', ['qwen3.8-max[1m]', 'qwen3.8-flash[1m]']],
			['glm', ['glm-5.3[1m]', 'glm-5.3-flash[1m]']],
			['minimax', ['MiniMax-M4[1m]', 'MiniMax-M3.1-Flash[1m]']],
			['deepseek', ['deepseek-flash[1m]', 'deepseek-v4-pro[1m]']],
			// The LLMs LM Studio has on the agent's Mac, which lmStudioModels lists.
			['lmstudio', []],
		]);
		const ids = SOLOCREW_PROVIDERS.flatMap((provider) => provider.models.map((model) => model.id));
		expect(new Set(ids).size).toBe(ids.length);
		for (const provider of SOLOCREW_PROVIDERS) {
			expect(isProviderId(provider.id)).toBe(true);
			expect(provider.name).toBe(provider.name.trim());
			if (provider.keyName !== null) expect(provider.keyName).toMatch(/^[A-Z][A-Z0-9_]*$/);
			for (const model of provider.models) {
				// One argument and one environment value wherever it goes, and one a save takes.
				expect(model.id).toMatch(/^[A-Za-z0-9][A-Za-z0-9._-]*(\[1m\])?$/);
				expect(model.name).toBe(model.name.trim());
				expect(isAgentModel(model.id)).toBe(true);
				expect(modelFits(provider.id, model.id)).toBe(true);
			}
		}
		for (const value of ['openrouter', 'LMStudio', '', null, 1]) expect(isProviderId(value)).toBe(false);
	});

	it('gives an LM Studio agent a valid environment, its model in every slot, and nothing that turns channels off', () => {
		const model = `${'q'.repeat(150)}/coder-30b@q4_k_m:${'x'.repeat(32)}`;
		expect(model).toHaveLength(200);
		const environment = lmStudioEnvironment(model);
		for (const [name, value] of Object.entries(environment)) {
			expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/);
			expect(value).not.toMatch(/[\t\n\r]/);
		}
		expect(environment).toEqual({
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
		});
		for (const name of [
			'ANTHROPIC_MODEL',
			'CLAUDE_CODE_EFFORT_LEVEL',
			'CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC',
			'CLAUDE_CODE_DISABLE_FEATURE_FLAGS',
			'DISABLE_GROWTHBOOK',
			'DISABLE_TELEMETRY',
			'DO_NOT_TRACK',
		]) {
			expect(environment).not.toHaveProperty(name);
		}
	});

	it('takes as LM Studio’s model a key as LM Studio names one, 200 characters at most, not starting with -', () => {
		for (const key of ['qwen/qwen3-coder-30b', 'openai/gpt-oss-20b@mxfp4', 'gemma-3:27b', 'a', 'x'.repeat(200)]) {
			expect(isLmStudioModel(key)).toBe(true);
			expect(modelFits(LMSTUDIO, key)).toBe(true);
		}
		for (const key of ['', '-flag', 'has space', 'tab\there', 'new\nline', 'x'.repeat(201), 'qwen3.8-max[1m]', 'ü']) {
			expect(isLmStudioModel(key)).toBe(false);
			expect(modelFits(LMSTUDIO, key)).toBe(false);
		}
	});

	it('fits a model to its provider: an alias without one, a listed model, an LM Studio key, or none', () => {
		for (const alias of SOLOCREW_MODELS) expect(modelFits(null, alias)).toBe(true);
		expect(modelFits(null, null)).toBe(true);
		expect(modelFits(null, 'k3.1-pro')).toBe(false);
		expect(modelFits(null, 'qwen/qwen3-coder-30b')).toBe(false);
		expect(modelFits('kimi', null)).toBe(true);
		expect(modelFits('kimi', 'opus')).toBe(false);
		expect(modelFits('qwen', 'glm-5.3[1m]')).toBe(false);
		expect(modelFits(LMSTUDIO, null)).toBe(true);
		// A provider a later build knows isn't this build's to judge.
		expect(modelFits('openrouter', 'anything/at-all')).toBe(true);
		// What a save may send at all: an LM Studio key (the aliases among them) or a listed model.
		expect(isAgentModel('opus')).toBe(true);
		expect(isAgentModel('qwen3.8-max[1m]')).toBe(true);
		expect(isAgentModel('made-up[1m]')).toBe(false);
		expect(isAgentModel(42)).toBe(false);
	});
});
