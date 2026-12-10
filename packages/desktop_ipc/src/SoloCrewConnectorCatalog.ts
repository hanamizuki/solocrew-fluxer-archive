// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: the connectors SoloCrew offers to add to a config with one click: vendors' own hosted MCP servers,
// each signing in through Claude Code (or not at all), shared by the macOS app's main process, which
// checks a pick, and the settings window, which lists them.
//
// The list is taken from Orca's (stablyai/orca, src/shared/bots/bot-mcp-apps.ts), with Figma added, under
// the MIT License:
//
// MIT License
//
// Copyright (c) 2026 Lovecast Inc.
//
// Permission is hereby granted, free of charge, to any person obtaining a copy
// of this software and associated documentation files (the "Software"), to deal
// in the Software without restriction, including without limitation the rights
// to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
// copies of the Software, and to permit persons to whom the Software is
// furnished to do so, subject to the following conditions:
//
// The above copyright notice and this permission notice shall be included in all
// copies or substantial portions of the Software.
//
// THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
// IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
// FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
// AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
// LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
// OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
// SOFTWARE.

export type SoloCrewCatalogCategory = 'coding' | 'monitoring' | 'docs' | 'mail' | 'sales' | 'design';

/** A site to pick for a URL's blank: the vendor's own name for it, where it is, and what fills the blank. */
export interface SoloCrewCatalogSite {
	readonly name: string;
	readonly place: string;
	readonly value: string;
}

/**
 * A blank in a connector's URL, `{key}`, filled when it is added: with `choices`, a site picked from a list;
 * without, a host typed in (`host[:port]`), for a self-managed instance. `default` fills it otherwise.
 */
export type SoloCrewCatalogVariable = {
	readonly key: string;
	readonly label: string;
	readonly default: string;
} & ({readonly choices: ReadonlyArray<SoloCrewCatalogSite>} | {readonly placeholder: string; readonly hint: string});

export interface SoloCrewCatalogConnector {
	/** The catalog ID, which is also the name the connector gets in a config's list. */
	readonly id: string;
	readonly name: string;
	/** What it lets an agent do, in one line. */
	readonly description: string;
	/** Its server's https URL, with `{key}` where `variable` goes. */
	readonly url: string;
	readonly variable?: SoloCrewCatalogVariable;
	/** browser: the server asks for a sign-in, which Claude Code makes in a browser. none: no sign-in. */
	readonly signIn: 'browser' | 'none';
	readonly category: SoloCrewCatalogCategory;
}

export const SOLOCREW_CONNECTOR_CATALOG: ReadonlyArray<SoloCrewCatalogConnector> = [
	{
		id: 'vercel',
		name: 'Vercel',
		description: 'Check deployments and read their logs',
		url: 'https://mcp.vercel.com',
		signIn: 'browser',
		category: 'coding',
	},
	{
		id: 'sentry',
		name: 'Sentry',
		description: 'Look into errors and the events behind them',
		url: 'https://mcp.sentry.dev/mcp',
		signIn: 'browser',
		category: 'monitoring',
	},
	{
		id: 'datadog',
		name: 'Datadog',
		description: 'Search logs, metrics and monitors',
		url: 'https://mcp.{site}/v1/mcp',
		// The US1-FED and US2-FED sites have no MCP server.
		variable: {
			key: 'site',
			label: 'Datadog site',
			default: 'datadoghq.com',
			choices: [
				{name: 'US1', place: 'US East', value: 'datadoghq.com'},
				{name: 'US3', place: 'US West', value: 'us3.datadoghq.com'},
				{name: 'US5', place: 'US Central', value: 'us5.datadoghq.com'},
				{name: 'EU', place: 'Europe', value: 'datadoghq.eu'},
				{name: 'AP1', place: 'Japan', value: 'ap1.datadoghq.com'},
				{name: 'AP2', place: 'Australia', value: 'ap2.datadoghq.com'},
				{name: 'UK1', place: 'United Kingdom', value: 'uk1.datadoghq.com'},
			],
		},
		signIn: 'browser',
		category: 'monitoring',
	},
	{
		id: 'posthog',
		name: 'PostHog',
		description: 'Query product analytics and feature flags',
		url: 'https://mcp.posthog.com/mcp',
		signIn: 'browser',
		category: 'monitoring',
	},
	{
		id: 'cloudflare',
		name: 'Cloudflare',
		description: 'Manage Workers, DNS and the rest of an account',
		url: 'https://mcp.cloudflare.com/mcp',
		signIn: 'browser',
		category: 'coding',
	},
	{
		id: 'supabase',
		name: 'Supabase',
		description: 'Query databases and manage projects',
		url: 'https://mcp.supabase.com/mcp',
		signIn: 'browser',
		category: 'coding',
	},
	{
		id: 'neon',
		name: 'Neon',
		description: 'Run SQL and manage Postgres branches',
		url: 'https://mcp.neon.tech/mcp',
		signIn: 'browser',
		category: 'coding',
	},
	{
		id: 'netlify',
		name: 'Netlify',
		description: 'Deploy sites and check their builds',
		url: 'https://mcp.netlify.com/mcp',
		signIn: 'browser',
		category: 'coding',
	},
	{
		id: 'gitlab',
		name: 'GitLab',
		description: 'Read and update issues and merge requests',
		url: 'https://{host}/api/v4/mcp',
		// Self-managed and Dedicated instances serve it at their own host.
		variable: {
			key: 'host',
			label: 'GitLab address (optional)',
			default: 'gitlab.com',
			placeholder: 'gitlab.example.com',
			hint: 'For self-managed or Dedicated. Leave empty for GitLab.com.',
		},
		signIn: 'browser',
		category: 'coding',
	},
	{
		id: 'context7',
		name: 'Context7',
		description: 'Current docs and examples for code libraries',
		url: 'https://mcp.context7.com/mcp',
		signIn: 'none',
		category: 'coding',
	},
	{
		id: 'atlassian',
		name: 'Atlassian',
		description: 'Jira issues and Confluence pages',
		url: 'https://mcp.atlassian.com/v2/mcp',
		signIn: 'browser',
		category: 'docs',
	},
	{
		id: 'notion',
		name: 'Notion',
		description: 'Search, read and edit pages',
		url: 'https://mcp.notion.com/mcp',
		signIn: 'browser',
		category: 'docs',
	},
	{
		id: 'stripe',
		name: 'Stripe',
		description: 'Look up payments, customers and subscriptions',
		url: 'https://mcp.stripe.com',
		signIn: 'browser',
		category: 'sales',
	},
	{
		id: 'clickup',
		name: 'ClickUp',
		description: 'Manage tasks, lists and docs',
		url: 'https://mcp.clickup.com/mcp',
		signIn: 'browser',
		category: 'docs',
	},
	{
		id: 'airtable',
		name: 'Airtable',
		description: 'Query and edit bases, tables and records',
		url: 'https://mcp.airtable.com/mcp',
		signIn: 'browser',
		category: 'docs',
	},
	{
		id: 'todoist',
		name: 'Todoist',
		description: 'Add, sort and complete tasks',
		url: 'https://ai.todoist.net/mcp',
		signIn: 'browser',
		category: 'docs',
	},
	{
		id: 'zapier',
		name: 'Zapier',
		description: 'Run actions in the apps you set up in Zapier',
		url: 'https://mcp.zapier.com/api/v1/connect',
		signIn: 'browser',
		category: 'docs',
	},
	{
		id: 'granola',
		name: 'Granola',
		description: 'Search meeting notes and transcripts',
		url: 'https://mcp.granola.ai/mcp',
		signIn: 'browser',
		category: 'mail',
	},
	{
		id: 'intercom',
		name: 'Intercom',
		description: 'Search conversations, contacts and articles',
		url: 'https://mcp.{site}/mcp',
		// Australia-hosted workspaces have no MCP server yet.
		variable: {
			key: 'site',
			label: 'Intercom region',
			default: 'intercom.com',
			choices: [
				{name: 'US', place: 'United States', value: 'intercom.com'},
				{name: 'EU', place: 'Europe', value: 'eu.intercom.com'},
			],
		},
		signIn: 'browser',
		category: 'sales',
	},
	{
		id: 'figma',
		name: 'Figma',
		description: 'Read designs, components and variables',
		url: 'https://mcp.figma.com/mcp',
		signIn: 'browser',
		category: 'design',
	},
];

/**
 * A host typed for a URL's blank, as `host` or `host:port` (a pasted https URL's own host), or null for
 * anything else: another scheme, userinfo, a path, port 0, or what the URL parser refuses.
 */
function typedHost(input: string): string | null {
	const text = input.trim();
	const pasted = /^https:\/\//i.test(text);
	if (!pasted && !/^[A-Za-z0-9.-]+(?::[0-9]{1,5})?$/.test(text)) return null;
	try {
		const url = new URL(pasted ? text : `https://${text}`);
		const bare = (url.pathname === '/' || url.pathname === '') && url.search === '' && url.hash === '';
		if (!url.hostname || url.username || url.password || url.port === '0' || !bare) return null;
		return url.host;
	} catch {
		return null;
	}
}

/**
 * The URL a catalog connector is added at: its blank filled with `value` (a choice's value, or a typed
 * host), or with the default when none is given; null for a value it doesn't take.
 */
export function catalogUrl(entry: SoloCrewCatalogConnector, value?: string): string | null {
	const {variable} = entry;
	if (variable === undefined) return value === undefined || value === '' ? entry.url : null;
	let filled = variable.default;
	if (value !== undefined && value.trim() !== '') {
		if ('choices' in variable) {
			if (!variable.choices.some((choice) => choice.value === value)) return null;
			filled = value;
		} else {
			const host = typedHost(value);
			if (host === null) return null;
			filled = host;
		}
	}
	// A function, so a `$&` in what was typed is never a replacement pattern.
	return entry.url.replace(`{${variable.key}}`, () => filled);
}
