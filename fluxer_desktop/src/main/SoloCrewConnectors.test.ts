// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: connectors per config name. The pure parts read real Claude Code 2.1.341 output; the parts that run
// claude on this Mac run a fake one (__fixtures__/fake-claude-mcp.cjs) that records its arguments, and a sign-in
// runs it under the real /usr/bin/script. Every folder is a scratch one under the system's temporary folder:
// never a real Claude config, ~/.claude or SoloCrew folder.

import {execFileSync} from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	realpathSync,
	renameSync,
	rmSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
	addConnector,
	adoptConnector,
	applyConnectorsHere,
	type Connector,
	cancelLogin,
	claudeForm,
	cleanReason,
	connectorStartKeys,
	connectorsHere,
	fingerprintOf,
	isCallback,
	isServerName,
	keysOf,
	loginStatus,
	loginUrl,
	managedNameThere,
	parseConnectorInput,
	parseMcpList,
	pasteLogin,
	planConnectors,
	previewConnector,
	readAuthorization,
	readConnectorInput,
	readList,
	readRecord,
	removeConnector,
	shellWords,
	startLoginHere,
	stripEscapes,
} from '@electron/main/SoloCrewConnectors';
import {soloCrewPaths} from '@electron/main/SoloCrewHome';
import {setKeyHere} from '@electron/main/SoloCrewKeys';
import {catalogUrl, SOLOCREW_CONNECTOR_CATALOG} from '@fluxer/desktop_ipc/src/SoloCrewConnectorCatalog';
import {isKeyName, type SoloCrewConfigApplied, THIS_MAC} from '@fluxer/desktop_ipc/src/SoloCrewContract';
import {afterAll, beforeEach, describe, expect, it, vi} from 'vitest';

const fake = vi.hoisted(() => ({claude: null as string | null, logs: [] as Array<string>}));

vi.mock('@electron/common/Logger', () => ({
	createChildLogger: () => {
		const log = (message: string, meta?: unknown) => fake.logs.push(`${message} ${JSON.stringify(meta ?? null)}`);
		return {info: log, warn: log, error: log, debug: log};
	},
}));
// claude is the fake, found as the login shell's PATH would find it.
vi.mock('@electron/main/SoloCrewSprite', async (importOriginal) => ({
	...(await importOriginal<typeof import('@electron/main/SoloCrewSprite')>()),
	recentToolchain: async () => ({shell: '/bin/sh', path: '/usr/bin:/bin', tools: {tmux: null, claude: fake.claude}}),
}));

// The scripts and the sign-in run macOS's own tools (script, base64 -D).
const MAC = process.platform === 'darwin';
const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'solocrew-connectors-')));
const realHome = process.env.HOME;
process.env.HOME = path.join(root, 'home');
// Not root/solocrew: on a volume that ignores case, that is the SoloCrew folder.
process.env.SOLOCREW_HOME = path.join(root, 'app-home');
const paths = soloCrewPaths();
const soloCrew = path.join(root, 'SoloCrew');
const harness = (name: string) => path.join(soloCrew, 'harness', 'claude', name);
const FIXTURE = path.join(__dirname, '__fixtures__', 'fake-claude-mcp.cjs');
// `${NAME}`, as a list and Claude Code write a key.
const key = (name: string) => `\${${name}}`;

afterAll(() => {
	process.env.HOME = realHome;
	delete process.env.SOLOCREW_HOME;
	rmSync(root, {recursive: true, force: true});
});

beforeEach(() => {
	rmSync(soloCrew, {recursive: true, force: true});
	rmSync(paths.home, {recursive: true, force: true});
	mkdirSync(process.env.HOME as string, {recursive: true});
	const claude = path.join(root, 'bin', 'claude');
	mkdirSync(path.dirname(claude), {recursive: true});
	writeFileSync(claude, `#!/bin/sh\nexec '${process.execPath}' '${FIXTURE}' "$@"\n`);
	chmodSync(claude, 0o755);
	fake.claude = claude;
	fake.logs.length = 0;
});

/** configs/<name>/connectors.json in the SoloCrew folder. */
function list(name: string, connectors: Array<unknown>, extra: Record<string, unknown> = {}): string {
	const file = path.join(soloCrew, 'configs', name, 'connectors.json');
	mkdirSync(path.dirname(file), {recursive: true});
	writeFileSync(file, JSON.stringify({version: 1, ...extra, connectors}, null, 2));
	return file;
}

/** A managed config folder with these user-scope servers in its Claude state file. */
function config(name: string, servers: Record<string, unknown> = {}): string {
	mkdirSync(harness(name), {recursive: true});
	writeFileSync(path.join(harness(name), '.claude.json'), JSON.stringify({numStartups: 3, mcpServers: servers}));
	return harness(name);
}

const serversOf = (folder: string) =>
	JSON.parse(readFileSync(path.join(folder, '.claude.json'), 'utf8')).mcpServers as Record<string, unknown>;
// The names a config's record says the app wrote, in order.
const recordOf = (folder: string) =>
	[...readRecord(readFileSync(path.join(folder, '.solocrew-connectors.json'), 'utf8')).keys()].sort();
const callsOf = (folder: string): Array<{args: Array<string>; cwd: string; config: string | null}> => {
	const file = path.join(folder, 'test-mcp-calls.jsonl');
	if (!existsSync(file)) return [];
	return readFileSync(file, 'utf8')
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line));
};

// The names in the record as each add or removal found it, in the order claude ran them (null: no record).
const recordsSeen = (folder: string): Array<{name: string; written: Array<string> | null}> =>
	readFileSync(path.join(folder, 'test-mcp-records.jsonl'), 'utf8')
		.trim()
		.split('\n')
		.map((line) => JSON.parse(line))
		.map(({name, record}) => ({name, written: record === null ? null : Object.keys(record.written).sort()}));

const FIGMA = {name: 'figma', transport: 'http', url: 'https://mcp.figma.com/mcp', catalog: 'figma'};
const SENTRY = {
	name: 'sentry',
	transport: 'http',
	url: 'https://mcp.sentry.dev/mcp',
	headers: {Authorization: `Bearer ${key('SENTRY_TOKEN')}`},
};
const FILES = {
	name: 'files',
	transport: 'stdio',
	command: 'npx',
	args: ['-y', 'some-mcp'],
	env: {FILES_KEY: key('FILES_KEY')},
};

// What `claude mcp list` printed for a config with four user-scope servers (Claude Code 2.1.341, a fresh config),
// with this test's path in Location, then lines as plugin and claude.ai servers print theirs, the last's
// address holding a token as one claude.ai connector's does.
const LISTED = [
	'Checking MCP server health…',
	'',
	'figma: https://mcp.figma.com/mcp (HTTP) - ! Needs authentication',
	'sentry: https://mcp.sentry.dev/mcp (HTTP) - ✘ Failed to connect — Server rejected the configured Authorization header (HTTP 401). Check that the token is valid for this MCP endpoint — OAuth fallback is disabled when headers.Authorization is set. Error detail: {"error":"invalid_token","error_description":"Invalid access token"}',
	'files: /usr/bin/false -y some-mcp - - Not checked (folder not trusted; run `claude` here)',
	'local: http://localhost:9/sse?token=abc#frag (SSE) - ✘ Failed to connect — Error dialing http://localhost:9[redacted]?token=REDACTED',
	'plugin:figma:figma: https://mcp.figma.com/mcp (HTTP) - \u001b[32m✔ Connected\u001b[39m',
	'claude.ai Gmail: https://gmail.mcp.claude.com/mcp/7f3a9c2e-secret-path - ✔ Connected',
	'tracker: npx -y tracker-mcp - ⏸ Pending approval',
	'',
	'MCP config diagnostics ⚠',
	'',
	'For help configuring MCP servers, see: \u001b]8;id=c415zw;https://code.claude.com/docs/en/mcp\u0007https://code.claude.com/docs/en/mcp\u001b]8;;\u0007',
	'',
	'[Has warnings] User config (available in all your projects)',
	'Location: /Users/someone/SoloCrew/harness/claude/builder/.claude.json',
	' ├ [Warning] [sentry] mcpServers.sentry: Missing environment variables: SENTRY_TOKEN',
	' └ [Warning] [files] mcpServers.files: Missing environment variables: FILES_KEY',
	'',
].join('\n');

// What `claude mcp login figma --no-browser` printed under /usr/bin/script (Claude Code 2.1.341), its client
// ID, code challenge and state replaced: the address as an OSC 8 link and as its text in color.
const AUTHORIZE =
	'https://www.figma.com/oauth/mcp?response_type=code&client_id=client-1&code_challenge=challenge-1&code_challenge_method=S256&redirect_uri=http%3A%2F%2Flocalhost%3A62497%2Fcallback&state=state-1&scope=mcp%3Aconnect&resource=https%3A%2F%2Fmcp.figma.com%2Fmcp';
const LOGIN_OUTPUT = `Starting authentication for "figma"…\r\nVisit this URL to authorize:\r\n  \u001b]8;;${AUTHORIZE}\u0007\u001b[94m${AUTHORIZE}\u001b[39m\u001b]8;;\u0007\r\n\r\nWaiting for authorization… (^C to cancel)\r\n\u001b[1G\u001b[0JOr paste the redirect URL here: \u001b[33G`;

describe('reading what is added', () => {
	const parsed = (text: string, name?: string) => parseConnectorInput({text, ...(name !== undefined && {name})});

	it('takes an https address as an http server, named after its host unless given a name', () => {
		expect(parsed('https://mcp.linear.app/mcp')).toEqual({
			name: 'linear',
			transport: 'http',
			url: 'https://mcp.linear.app/mcp',
		});
		expect(parsed(' https://ai.todoist.net/mcp ')).toMatchObject({name: 'todoist'});
		expect(parsed('https://mcp.linear.app/mcp', 'tracker')).toMatchObject({name: 'tracker'});
		expect(parsed('http://localhost:3000/mcp', 'dev')).toEqual({
			name: 'dev',
			transport: 'http',
			url: 'http://localhost:3000/mcp',
		});
		// localhost has no name to give, and http only goes to this Mac, with a port.
		expect(parsed('http://localhost:3000/mcp')).toMatch(/needs a name/);
		expect(parsed('http://example.com/mcp', 'example')).toMatch(/https address/);
		expect(parsed('http://localhost/mcp', 'dev')).toMatch(/https address/);
		// Port 80 given is a port given, though a parsed address drops it as http's own.
		expect(parsed('http://localhost:80/mcp', 'dev')).toMatchObject({url: 'http://localhost:80/mcp'});
		expect(parsed('https://someone:secret@mcp.example.com/mcp', 'example')).toMatch(/https address/);
	});

	it('takes a JSON server entry in Claude Code’s mcpServers forms', () => {
		const figma = {type: 'http', url: 'https://mcp.figma.com/mcp'};
		expect(parsed(JSON.stringify({figma}))).toEqual({name: 'figma', transport: 'http', url: figma.url});
		const sentry = {type: 'http', url: SENTRY.url, headers: SENTRY.headers};
		expect(parsed(JSON.stringify({mcpServers: {sentry}}))).toEqual({
			name: 'sentry',
			transport: 'http',
			url: SENTRY.url,
			headers: SENTRY.headers,
		});
		const bare = {command: 'npx', args: ['-y', 'some-mcp'], env: FILES.env};
		expect(parsed(JSON.stringify(bare), 'files')).toEqual({...FILES});
		expect(parsed(JSON.stringify({url: 'https://mcp.notion.com/mcp'}), 'notion')).toMatchObject({transport: 'http'});
		expect(parsed(JSON.stringify(bare))).toMatch(/needs one/);
		expect(parsed(JSON.stringify({mcpServers: {figma, sentry}}))).toMatch(/one server at a time/);
		expect(parsed('{"figma": ')).toMatch(/isn’t JSON/);
		// Settings a list doesn't keep would be lost when the app writes the server.
		expect(parsed(JSON.stringify({figma: {...figma, oauth: {clientId: 'abc'}}}))).toMatch(/doesn’t keep: oauth/);
		// A server may be named type, url or command: a bare entry is one whose field is a string.
		expect(parsed(JSON.stringify({type: figma}))).toEqual({name: 'type', transport: 'http', url: figma.url});
		// Or mcpServers: the wrapper holds servers, so one whose value is an entry itself is that server.
		expect(parsed(JSON.stringify({mcpServers: figma}))).toEqual({
			name: 'mcpServers',
			transport: 'http',
			url: figma.url,
		});
		expect(parsed(JSON.stringify({url: {command: 'npx', args: []}}))).toEqual({
			name: 'url',
			transport: 'stdio',
			command: 'npx',
			args: [],
		});
	});

	it('refuses a header or variable with a value of its own: it needs a key', () => {
		const literal = {
			figma: {type: 'http', url: 'https://mcp.figma.com/mcp', headers: {Authorization: 'Bearer sk_live_123'}},
		};
		expect(parsed(JSON.stringify(literal))).toMatch(/header Authorization holds a value of its own: it needs a key/);
		const word = {files: {command: 'npx', env: {FILES_KEY: 'hunter2'}}};
		expect(parsed(JSON.stringify(word))).toMatch(/variable FILES_KEY holds a value of its own/);
		const prefixed = {files: {command: 'npx', env: {FILES_KEY: `sk_123${key('FILES_KEY')}`}}};
		expect(parsed(JSON.stringify(prefixed))).toMatch(/holds a value of its own/);
		// A default after the key would be a value of its own too.
		const fallback = {files: {command: 'npx', env: {FILES_KEY: `\${FILES_KEY:-hunter2}`}}};
		expect(parsed(JSON.stringify(fallback))).toMatch(/holds a value of its own/);
		const keyed = {files: {command: 'npx', env: {AUTH: `${key('USER')}:${key('PASS')}`}}};
		expect(parsed(JSON.stringify(keyed))).toMatchObject({env: {AUTH: `${key('USER')}:${key('PASS')}`}});
	});

	it('reads one claude mcp add line as Claude Code does, quotes, -- and all, without running it', () => {
		expect(parsed('claude mcp add --transport http sentry https://mcp.sentry.dev/mcp')).toEqual({
			name: 'sentry',
			transport: 'http',
			url: 'https://mcp.sentry.dev/mcp',
		});
		expect(
			parsed(
				`claude mcp add -t http corridor https://app.corridor.dev/api/mcp --header "Authorization: Bearer ${key('CORRIDOR_TOKEN')}"`,
			),
		).toEqual({
			name: 'corridor',
			transport: 'http',
			url: 'https://app.corridor.dev/api/mcp',
			headers: {Authorization: `Bearer ${key('CORRIDOR_TOKEN')}`},
		});
		expect(
			parsed(`claude mcp add my-server -e 'API_KEY=${key('API_KEY')}' -s user -- node ./my-server.js --some-flag`),
		).toEqual({
			name: 'my-server',
			transport: 'stdio',
			command: 'node',
			args: ['./my-server.js', '--some-flag'],
			env: {API_KEY: key('API_KEY')},
		});
		expect(parsed('claude mcp add --transport=sse \\\n  events "https://events.example.com/sse"')).toEqual({
			name: 'events',
			transport: 'sse',
			url: 'https://events.example.com/sse',
		});
		expect(parsed(`claude mcp add files npx some\\ mcp "two words" it\\'s`)).toMatchObject({
			command: 'npx',
			args: ['some mcp', 'two words', "it's"],
		});
		// -e and -H take each word after their value up to the next option or --, as Claude Code's do.
		expect(parsed(`claude mcp add two -e 'A_KEY=${key('A_KEY')}' 'B_KEY=${key('B_KEY')}' -- /bin/echo hi`)).toEqual({
			name: 'two',
			transport: 'stdio',
			command: '/bin/echo',
			args: ['hi'],
			env: {A_KEY: key('A_KEY'), B_KEY: key('B_KEY')},
		});
		expect(
			parsed(`claude mcp add -t http four https://example.com/mcp -H "X-A: ${key('A_KEY')}" "X-B: ${key('B_KEY')}"`),
		).toEqual({
			name: 'four',
			transport: 'http',
			url: 'https://example.com/mcp',
			headers: {'X-A': key('A_KEY'), 'X-B': key('B_KEY')},
		});
	});

	it('refuses a line that is anything else', () => {
		expect(parsed('claude mcp add my-server -e API_KEY=xxx -- node ./my-server.js')).toMatch(/needs a key/);
		expect(parsed('claude mcp add --client-id abc --transport http x https://x.example.com')).toMatch(
			/doesn’t take --client-id/,
		);
		expect(parsed('claude mcp add --web notion https://mcp.notion.com/mcp')).toMatch(/doesn’t take --web/);
		expect(parsed('claude mcp add x https://x.example.com; rm -rf ~')).toMatch(/one claude mcp add line/);
		expect(parsed('claude mcp add x "https://x.example.com')).toMatch(/one claude mcp add line/);
		expect(parsed('claude mcp add x $(cat ~/.token)')).toMatch(/one claude mcp add line/);
		expect(parsed('claude mcp add-json x {}')).toMatch(/one claude mcp add line/);
		expect(parsed('claude mcp add --transport http sentry')).toMatch(/one address/);
		expect(parsed('claude mcp add --transport ws x wss://x.example.com')).toMatch(/isn’t a transport/);
		expect(parsed('claude mcp add -- npx -y some-mcp')).toMatch(/needs a name/);
		expect(parsed('claude mcp add files npx -y some-mcp')).toMatch(/doesn’t take -y/);
		// The name taken as one more variable or header, which Claude Code refuses too.
		expect(parsed(`claude mcp add -e 'A_KEY=${key('A_KEY')}' 'B_KEY=${key('B_KEY')}' one -- /bin/echo hi`)).toBe(
			'one isn’t KEY=value',
		);
		expect(
			parsed(`claude mcp add -t http -H "X-A: ${key('A_KEY')}" "X-B: ${key('B_KEY')}" five https://example.com/mcp`),
		).toBe('five isn’t "Name: value"');
		expect(parsed('claude mcp add plugin:x https://x.example.com')).toMatch(/needs a name of 1 to 64/);
		expect(parsed('rm -rf ~')).toMatch(/Give an https address/);
		expect(shellWords('a \'b c\' "d\\"e" f\\ g # h')).toEqual(['a', 'b c', 'd"e', 'f g']);
		// A substitution runs something, even in double quotes; in single quotes it is text.
		for (const line of ['a "$(id)"', 'a "`id`"', 'a $(id)', 'a; b', 'a | b']) expect(shellWords(line)).toBeNull();
		expect(shellWords('a \'$(id)\' "$HOME"')).toEqual(['a', '$(id)', '$HOME']);
	});

	it('refuses a second command on a later line, and takes a trailing newline or comment', () => {
		expect(parsed('claude mcp add a -- npx a-mcp\nclaude mcp add b -- npx b-mcp')).toMatch(/one claude mcp add line/);
		expect(parsed('claude mcp add -t http x https://x.example.com/mcp\n# note\nrm -rf ~')).toMatch(
			/one claude mcp add line/,
		);
		expect(parsed('claude mcp add -t http x https://x.example.com/mcp # note\nrm -rf ~')).toMatch(
			/one claude mcp add line/,
		);
		expect(parsed('claude mcp add -t http x https://x.example.com/mcp\n\n# from the docs\n')).toMatchObject({
			name: 'x',
		});
		expect(parsed('claude mcp add --transport=sse \\\r\n  events "https://events.example.com/sse"\r\n')).toEqual({
			name: 'events',
			transport: 'sse',
			url: 'https://events.example.com/sse',
		});
		// In quotes a line break is the word's own.
		expect(shellWords("a 'b\nc'")).toEqual(['a', 'b\nc']);
	});

	it('refuses an address or an arg that looks like it holds a key of its own: it is written as a key', () => {
		const tavily = 'https://mcp.tavily.com/mcp/?tavilyApiKey=tvly-dev-AbC123dEf456GhI789jKl012';
		expect(parsed(tavily, 'tavily')).toMatch(/its address holds what looks like a key of its own: write it as a key/);
		expect(parsed('https://mcp.firecrawl.dev/fc-3f9a8b7c6d5e4f3a2b1c0d9e8f7a6b5c/v2/mcp', 'firecrawl')).toMatch(
			/its address holds/,
		);
		expect(parsed('https://mcp.example.com/s/123e4567-e89b-12d3-a456-426614174000/mcp', 'hook')).toMatch(
			/its address holds/,
		);
		expect(parsed('claude mcp add pay -- npx -y pay-mcp --api-key=sk_live_51HxYzAbCdEfGhIjKlMnOp')).toMatch(
			/an arg holds what looks like a key of its own/,
		);
		expect(parsed('claude mcp add db -- npx -y db-mcp postgresql://readonly:pass@db.example.com/x')).toMatch(
			/an arg holds/,
		);
		// An address as a command, written as a URL parser still reads it too.
		expect(parsed(JSON.stringify({x: {command: 'https:/mcp.example.com/mcp?token=abc'}}))).toMatch(
			/its command is an address/,
		);
		// A key in a setting's name's place, not quoted.
		const misplaced = parsed(
			JSON.stringify({x: {type: 'http', url: 'https://x.example.com/mcp', oauth: {}, 'Basic dXNlcjpwYXNz': 1}}),
		);
		expect(misplaced).toBe('x has settings a connector doesn’t keep: oauth, one not named here');
		// A program's own path may hold a hash, as a Nix store path does.
		const nix = '/nix/store/0c3i8hzr3w4s8d6x1qyl5vn6w2k8b0aa-mcp/bin/mcp';
		expect(parsed(JSON.stringify({nixed: {command: nix}}))).toMatchObject({name: 'nixed', command: nix});
		// Written as keys they pass: Claude Code fills them in, in addresses and args too.
		const keyed = `https://mcp.tavily.com/mcp/?tavilyApiKey=${key('TAVILY_API_KEY')}`;
		expect(parsed(keyed, 'tavily')).toMatchObject({url: keyed});
		expect(parsed(`claude mcp add pay -- npx -y pay-mcp '--api-key=${key('PAY_KEY')}'`)).toMatchObject({
			args: ['-y', 'pay-mcp', `--api-key=${key('PAY_KEY')}`],
		});
		expect(parsed('claude mcp add files -- npx -y @modelcontextprotocol/server-filesystem ./docs')).toMatchObject({
			command: 'npx',
		});
	});

	it('refuses a connector name claude would read as an option', () => {
		expect(parsed('https://x.example.com/mcp', '--help')).toMatch(/not starting with -/);
		expect(parsed(JSON.stringify({'-x': {type: 'http', url: 'https://x.example.com/mcp'}}))).toMatch(
			/not starting with -/,
		);
		expect(parsed('https://x.example.com/mcp', '_x')).toMatchObject({name: '_x'});
	});

	it('checks what the window sends before reading it', () => {
		expect(readConnectorInput({catalog: 'figma'})).toEqual({catalog: 'figma'});
		expect(readConnectorInput({text: 'https://x.example.com', name: 'x'})).toEqual({
			text: 'https://x.example.com',
			name: 'x',
		});
		for (const value of [
			null,
			'figma',
			{catalog: 1},
			{text: 'x', catalog: 'figma'},
			{text: 'x', run: true},
			{text: 'x'.repeat(70_000)},
		]) {
			expect(() => readConnectorInput(value)).toThrow('Invalid connector');
		}
		expect(isServerName('plugin:figma:figma')).toBe(true);
		expect(isServerName('claude.ai Gmail')).toBe(true);
		for (const value of ['', '-h', '--help', 'a\nb', 1, 'x'.repeat(201)]) expect(isServerName(value)).toBe(false);
	});
});

describe('the catalog', () => {
	const entry = (id: string) => {
		const found = SOLOCREW_CONNECTOR_CATALOG.find((each) => each.id === id);
		if (found === undefined) throw new Error(`${id} isn’t in the catalog`);
		return found;
	};

	it('offers Orca’s vendor-hosted servers and Figma, each at an https address', () => {
		const ids = SOLOCREW_CONNECTOR_CATALOG.map((each) => each.id);
		expect(new Set(ids).size).toBe(ids.length);
		expect(ids).toHaveLength(20);
		expect(entry('figma')).toMatchObject({url: 'https://mcp.figma.com/mcp', signIn: 'browser', category: 'design'});
		expect(entry('context7')).toMatchObject({signIn: 'none'});
		for (const each of SOLOCREW_CONNECTOR_CATALOG) {
			expect(catalogUrl(each)).toMatch(/^https:\/\/[^{}]+$/);
			expect(parseConnectorInput({catalog: each.id})).toEqual({
				name: each.id,
				transport: 'http',
				url: catalogUrl(each),
				catalog: each.id,
			});
		}
	});

	it('fills a URL’s blank with a site picked from its choices, or a host typed in', () => {
		expect(catalogUrl(entry('datadog'))).toBe('https://mcp.datadoghq.com/v1/mcp');
		expect(catalogUrl(entry('datadog'), 'datadoghq.eu')).toBe('https://mcp.datadoghq.eu/v1/mcp');
		expect(catalogUrl(entry('datadog'), 'evil.example.com')).toBeNull();
		expect(catalogUrl(entry('intercom'), 'eu.intercom.com')).toBe('https://mcp.eu.intercom.com/mcp');
		expect(catalogUrl(entry('gitlab'))).toBe('https://gitlab.com/api/v4/mcp');
		expect(catalogUrl(entry('gitlab'), ' gitlab.example.com ')).toBe('https://gitlab.example.com/api/v4/mcp');
		expect(catalogUrl(entry('gitlab'), 'gitlab.example.com:8443')).toBe('https://gitlab.example.com:8443/api/v4/mcp');
		expect(catalogUrl(entry('gitlab'), 'https://gitlab.example.com')).toBe('https://gitlab.example.com/api/v4/mcp');
		for (const host of [
			'gitlab.example.com/path',
			'someone@gitlab.example.com',
			'gitlab.example.com:0',
			'ftp://x.example.com',
			'a b',
		]) {
			expect(catalogUrl(entry('gitlab'), host)).toBeNull();
		}
		expect(catalogUrl(entry('figma'), 'anything')).toBeNull();
		// What was typed is filled in as it is, never as a replacement pattern.
		expect(catalogUrl(entry('gitlab'), 'https://a$&b.example.com')).toBe('https://a$&b.example.com/api/v4/mcp');
		expect(parseConnectorInput({catalog: 'datadog', variable: 'datadoghq.eu'})).toEqual({
			name: 'datadog',
			transport: 'http',
			url: 'https://mcp.datadoghq.eu/v1/mcp',
			catalog: 'datadog',
		});
		expect(parseConnectorInput({catalog: 'datadog', variable: 'nowhere'})).toMatch(/isn’t a site or address Datadog/);
		expect(parseConnectorInput({catalog: 'unknown'})).toMatch(/isn’t a connector SoloCrew offers/);
	});
});

describe('keys', () => {
	it('are named as the key store names them, so every one can be set there', () => {
		const sentry = {name: 'sentry', transport: 'http', url: 'https://mcp.sentry.dev/mcp'};
		const read = (token: string) =>
			readList(
				JSON.stringify({version: 1, connectors: [{...sentry, headers: {Authorization: `Bearer ${key(token)}`}}]}),
			);
		expect(read('SENTRY_TOKEN')?.connectors.map((each) => keysOf(each))).toEqual([['SENTRY_TOKEN']]);
		// Not a key the store could hold: a value of its own, then.
		expect(read('_TOKEN')?.problems).toEqual([expect.stringMatching(/needs a key/)]);
		expect(isKeyName('SENTRY_TOKEN') && !isKeyName('_TOKEN')).toBe(true);
	});
});

describe('the list', () => {
	it('reads the spec’s list as three connectors, written in Claude Code’s own form with the keys left in', () => {
		const read = readList(JSON.stringify({version: 1, connectors: [FIGMA, SENTRY, FILES]}));
		expect(read?.problems).toEqual([]);
		expect(read?.connectors.map((each) => claudeForm(each))).toEqual([
			{type: 'http', url: FIGMA.url},
			{type: 'http', url: SENTRY.url, headers: SENTRY.headers},
			{type: 'stdio', command: 'npx', args: ['-y', 'some-mcp'], env: FILES.env},
		]);
		expect(read?.connectors.map(keysOf)).toEqual([[], ['SENTRY_TOKEN'], ['FILES_KEY']]);
		// Keys in an address, a command or an arg are needed too.
		const keyed = readList(
			JSON.stringify({
				connectors: [
					{name: 'tavily', transport: 'http', url: `https://mcp.tavily.com/mcp/?tavilyApiKey=${key('TAVILY_KEY')}`},
					{name: 'db', transport: 'stdio', command: 'npx', args: ['-y', 'some-mcp', `--token=${key('DB_TOKEN')}`]},
				],
			}),
		);
		expect(keyed?.connectors.map(keysOf)).toEqual([['TAVILY_KEY'], ['DB_TOKEN']]);
	});

	it('skips and reports an entry that breaks its rules, and keeps what it doesn’t know', () => {
		const entries = [
			{...FIGMA, color: 'purple'},
			{name: 'plugin:figma:figma', transport: 'http', url: FIGMA.url},
			{name: 'plain', transport: 'http', url: 'http://example.com/mcp'},
			{name: 'leak', transport: 'http', url: SENTRY.url, headers: {Authorization: 'Bearer abc123'}},
			{name: 'nocommand', transport: 'stdio', args: []},
			{name: 'FIGMA', transport: 'http', url: 'https://other.example.com'},
			{name: 'socket', transport: 'ws', url: 'wss://x.example.com'},
			'not an entry',
			// A whole header as a name, and an address as a program's command: neither quoted, nor kept.
			{
				name: 'wrongheader',
				transport: 'http',
				url: SENTRY.url,
				headers: {'Authorization: Bearer abc123def456ghi789jkl': 'x'},
			},
			{name: 'urlcommand', transport: 'stdio', command: ' https://mcp.example.com/mcp?token=abc123def456ghi789jkl'},
			// A token as a header's name.
			{name: 'tokenheader', transport: 'http', url: SENTRY.url, headers: {'sk-proj-abc123def456ghi789jkl': 'literal'}},
		];
		const read = readList(JSON.stringify({version: 1, owner: 'kept', connectors: entries}));
		expect(read?.connectors.map((each) => each.name)).toEqual(['figma']);
		expect(read?.problems).toEqual([
			'Connector 2: needs a name of 1 to 64 letters, digits, - and _, not starting with -',
			'Connector 3: plain: needs an https address, or http://localhost or 127.0.0.1 with a port',
			`Connector 4: leak: the header Authorization holds a value of its own: it needs a key, written ${key('NAME')}`,
			'Connector 5: nocommand: needs the command that starts it',
			'Connector 6: another has the name FIGMA',
			'Connector 7: socket: its transport is http, sse or stdio',
			'Connector 8: isn’t an entry',
			'Connector 9: wrongheader: one of its headers has a name that isn’t one',
			'Connector 10: urlcommand: its command is an address: a server reached by its address has the transport http or sse',
			`Connector 11: tokenheader: one of its headers holds a value of its own: it needs a key, written ${key('NAME')}`,
		]);
		// Skipped for what they hold, not their name: what the app wrote for them stays (planConnectors).
		expect(read?.held).toEqual(['plain', 'leak', 'nocommand', 'socket', 'wrongheader', 'urlcommand', 'tokenheader']);
		expect(read?.raw.owner).toBe('kept');
		expect(read?.entries).toEqual(entries);
		// The first entry by a name keeps it, skipped or not: a later one by it never replaces it, nor its hold.
		const broken = {...SENTRY, headers: {Authorization: 'Bearer literal'}};
		expect(readList(JSON.stringify({connectors: [broken, {...SENTRY, name: 'Sentry'}]}))).toMatchObject({
			connectors: [],
			held: ['sentry'],
			problems: [expect.stringMatching(/^Connector 1: sentry: /), 'Connector 2: another has the name Sentry'],
		});
		expect(readList(null)?.connectors).toEqual([]);
		expect(readList('{"connectors": ')).toBeNull();
		expect(readList('{"connectors": {}}')).toBeNull();
		expect(readList('[]')).toBeNull();
		// A later version's list isn't read with this version's rules, nor written over.
		expect(readList(JSON.stringify({version: 2, connectors: [FIGMA]}))).toBeNull();
		// A file says its list: without one it is no list, never an empty one that would remove the app's servers.
		expect(readList(JSON.stringify({version: 1}))).toBeNull();
		expect(readList(JSON.stringify({version: 1, connectors: []}))?.connectors).toEqual([]);
		expect(readList(JSON.stringify({connectors: [FIGMA]}))?.connectors).toHaveLength(1);
	});
});

describe('what is written into a config', () => {
	const connectors = readList(JSON.stringify({connectors: [FIGMA, SENTRY, FILES]}))?.connectors as Array<Connector>;
	const form = (connector: Connector) => JSON.stringify(claudeForm(connector));
	const [figma, sentry, files] = connectors;
	// A record of what the app wrote: each name with the fingerprint of the server as it is there.
	const wrote = (servers: Record<string, unknown>, ...names: Array<string>) =>
		new Map(names.map((name) => [name, fingerprintOf(servers[name])]));

	it('adds what isn’t there, keeps what the app wrote as it is, and replaces what the app wrote differently', () => {
		const servers = {sentry: {type: 'http', url: 'https://old.example.com/mcp'}, files: claudeForm(files)};
		const plan = planConnectors(connectors, servers, wrote(servers, 'sentry', 'files'));
		expect(plan.steps).toEqual([
			{op: 'add', name: 'figma', json: form(figma), fingerprint: fingerprintOf(claudeForm(figma))},
			{op: 'remove', name: 'sentry', fingerprint: fingerprintOf(servers.sentry)},
			{op: 'add', name: 'sentry', json: form(sentry), fingerprint: fingerprintOf(claudeForm(sentry))},
		]);
		expect(plan.kept).toEqual(new Map([['files', fingerprintOf(claudeForm(files))]]));
		expect(Object.fromEntries(plan.states)).toEqual({figma: 'missing', sentry: 'missing', files: 'written'});
		expect(plan.changed).toBe(true);
	});

	it('leaves a server of the user’s own by a listed name, and removes only the app’s own the list dropped', () => {
		const servers = {
			figma: {type: 'http', url: 'https://mcp.figma.com/mcp', headers: {X: 'theirs'}},
			linear: {type: 'http', url: 'https://mcp.linear.app/mcp'},
			notion: {type: 'http', url: 'https://mcp.notion.com/mcp'},
		};
		const plan = planConnectors([figma], servers, wrote(servers, 'notion'));
		expect(plan.steps).toEqual([{op: 'remove', name: 'notion', fingerprint: fingerprintOf(servers.notion)}]);
		expect(plan.states.get('figma')).toBe('conflict');
		expect(plan.kept).toEqual(new Map());
	});

	it('takes a server the app wrote and the user changed since as the user’s own: never replaced or removed', () => {
		const record = wrote({figma: claudeForm(figma)}, 'figma');
		const changed = {figma: {type: 'http', url: 'https://figma.example.com/theirs'}};
		const plan = planConnectors([figma], changed, record);
		expect(plan).toMatchObject({steps: [], kept: new Map(), changed: true});
		expect(plan.states.get('figma')).toBe('conflict');
		// Taken off the list, it stays there: it only leaves the record.
		expect(planConnectors([], changed, record)).toMatchObject({steps: [], kept: new Map(), changed: true});
	});

	it('changes nothing when every server is as the app wrote it, and only the record for one gone by hand', () => {
		const servers = {figma: claudeForm(figma), files: {command: 'npx', args: ['-y', 'some-mcp'], env: files.env}};
		// A program written without type or args is the same to Claude Code.
		expect(planConnectors([figma, files], servers, wrote(servers, 'figma', 'files'))).toMatchObject({
			steps: [],
			changed: false,
		});
		const gone = new Map([...wrote(servers, 'figma'), ['gone', 'a'.repeat(64)]]);
		expect(planConnectors([figma], {figma: claudeForm(figma)}, gone)).toMatchObject({steps: [], changed: true});
	});

	it('keeps the app’s server for an entry the list skipped, until the entry is fixed or taken away', () => {
		const servers = {sentry: claudeForm(sentry), notion: {type: 'http', url: 'https://mcp.notion.com/mcp'}};
		const plan = planConnectors([], servers, wrote(servers, 'sentry', 'notion'), ['sentry']);
		expect(plan.steps).toEqual([{op: 'remove', name: 'notion', fingerprint: fingerprintOf(servers.notion)}]);
		expect(plan.kept).toEqual(new Map([['sentry', fingerprintOf(servers.sentry)]]));
		expect(plan.states.has('sentry')).toBe(false);
		// By its name in any case, as the list names it: renamed SENTRY as it broke a rule, it keeps sentry.
		expect(planConnectors([], servers, wrote(servers, 'sentry'), ['SENTRY'])).toMatchObject({
			steps: [],
			kept: new Map([['sentry', fingerprintOf(servers.sentry)]]),
		});
		// One the user changed since is theirs, held or not: it only leaves the record.
		const theirs = {sentry: {type: 'http', url: 'https://sentry.example.com/theirs'}};
		expect(planConnectors([], theirs, wrote(servers, 'sentry'), ['sentry'])).toMatchObject({
			steps: [],
			kept: new Map(),
		});
	});

	it('reads a record’s names and fingerprints, and nothing from one it can’t read', () => {
		const print = 'b'.repeat(64);
		expect(readRecord(JSON.stringify({version: 1, written: {figma: print, '-x': print, sentry: 'short'}}))).toEqual(
			new Map([['figma', print]]),
		);
		expect(readRecord(JSON.stringify({version: 1, written: ['figma']}))).toEqual(new Map());
		expect(readRecord('not json')).toEqual(new Map());
		expect(readRecord(null)).toEqual(new Map());
	});
});

describe('reading claude mcp list', () => {
	it('reads every server line, escape sequences taken out, never the diagnostics', () => {
		expect(parseMcpList(LISTED)).toEqual([
			{
				name: 'figma',
				transport: 'http',
				url: 'https://mcp.figma.com/mcp',
				host: 'https://mcp.figma.com',
				status: 'needs-sign-in',
				reason: null,
			},
			{
				name: 'sentry',
				transport: 'http',
				url: 'https://mcp.sentry.dev/mcp',
				host: 'https://mcp.sentry.dev',
				status: 'failed',
				reason:
					'Server rejected the configured Authorization header (HTTP 401). Check that the token is valid for this MCP endpoint — OAuth fallback is disabled when headers.Authorization is set. Error detail: {"error":"invalid_token","error_description":"Invalid access token"}',
			},
			{name: 'files', transport: 'stdio', url: null, host: 'false', status: 'not-checked', reason: null},
			{
				name: 'local',
				transport: 'sse',
				url: 'http://localhost:9/sse?token=abc#frag',
				host: 'http://localhost:9',
				status: 'failed',
				reason: 'Error dialing …',
			},
			{
				name: 'plugin:figma:figma',
				transport: 'http',
				url: 'https://mcp.figma.com/mcp',
				host: 'https://mcp.figma.com',
				status: 'connected',
				reason: null,
			},
			{
				name: 'claude.ai Gmail',
				transport: 'http',
				url: 'https://gmail.mcp.claude.com/mcp/7f3a9c2e-secret-path',
				host: 'https://gmail.mcp.claude.com',
				status: 'connected',
				reason: null,
			},
			{name: 'tracker', transport: 'stdio', url: null, host: 'npx', status: 'pending-approval', reason: null},
		]);
		expect(parseMcpList('No MCP servers configured. Use `claude mcp add` to add a server.\n')).toEqual([]);
	});

	it('lists a server whose status SoloCrew doesn’t know as failed, its status the reason', () => {
		const printed = [
			'tools: https://tools.example.com/mcp (HTTP) - ! Connected · tools fetch failed',
			'off: npx off-mcp - ⊘ Disabled for this project',
		].join('\n');
		expect(parseMcpList(printed)).toEqual([
			{
				name: 'tools',
				transport: 'http',
				url: 'https://tools.example.com/mcp',
				host: 'https://tools.example.com',
				status: 'failed',
				reason: 'Connected · tools fetch failed',
			},
			{name: 'off', transport: 'stdio', url: null, host: 'npx', status: 'failed', reason: 'Disabled for this project'},
		]);
	});

	it('takes any address, anything after a ? or #, and what looks like a secret out of a reason, 300 characters at most', () => {
		expect(cleanReason('Error dialing http://localhost:9[redacted]?token=REDACTED')).toBe('Error dialing …');
		expect(cleanReason('Bad request for /mcp?session=abc and more')).toBe('Bad request for /mcp');
		// A server's error may echo the token it was given.
		expect(cleanReason('Unauthorized: token sk1234567890abcdefghijk was rejected')).toBe(
			'Unauthorized: token … was rejected',
		);
		expect(cleanReason('Tenant 123e4567-e89b-12d3-a456-426614174000 unknown')).toBe('Tenant … unknown');
		expect(cleanReason('internationalization failed')).toBe('internationalization failed');
		expect(cleanReason('\u001b[31mred\u001b[39m\r\n')).toBe('red');
		expect(cleanReason('x'.repeat(400))).toHaveLength(300);
		// The keys it was given, the longest first, and before the cut, which would leave part of one.
		expect(cleanReason('Key pass-word-42 or pass-word-42-long refused', ['pass-word-42', 'pass-word-42-long'])).toBe(
			'Key … or … refused',
		);
		expect(cleanReason(`${'x '.repeat(148)}pass-word-42`, ['pass-word-42'])).not.toContain('pass');
		// A key claude filled into an address or a command never reaches a host either.
		const filled = [
			'tenant: https://the-tenant-value.example.com/mcp (HTTP) - ✔ Connected',
			'tool: the-tenant-value-mcp --x - ✔ Connected',
		].join('\n');
		expect(parseMcpList(filled, ['the-tenant-value']).map((server) => server.host)).toEqual(['', '…-mcp']);
		expect(stripEscapes('\u001b]8;;https://a.example.com\u0007text\u001b]8;;\u0007 \u001b[94mblue\u001b[39m\r')).toBe(
			'text blue',
		);
	});
});

describe('the sign-in’s address', () => {
	it('reads it from real output, OSC 8 link and colors and all, once its line is whole', () => {
		expect(readAuthorization(LOGIN_OUTPUT)).toEqual({url: AUTHORIZE, state: 'state-1', port: 62497});
		const partial = LOGIN_OUTPUT.slice(0, LOGIN_OUTPUT.indexOf('state=state-1') + 8);
		expect(readAuthorization(partial)).toBeNull();
		expect(readAuthorization('Starting authentication for "figma"…\r\n')).toBeNull();
	});

	it('refuses one that isn’t https, has no state, or comes back elsewhere than localhost’s /callback', () => {
		const printed = (url: string) => `Visit this URL to authorize:\r\n  ${url}\r\n`;
		const redirect = (to: string) =>
			`https://auth.example.com/authorize?state=s&redirect_uri=${encodeURIComponent(to)}`;
		expect(readAuthorization(printed(redirect('http://localhost:45555/callback')))).toMatchObject({port: 45555});
		expect(readAuthorization(printed('http://auth.example.com/authorize?state=s&redirect_uri=x'))).toBe('invalid');
		expect(
			readAuthorization(
				printed('https://auth.example.com/authorize?redirect_uri=http%3A%2F%2Flocalhost%3A1%2Fcallback'),
			),
		).toBe('invalid');
		for (const to of [
			'http://127.0.0.1:45555/callback',
			'http://localhost:45555/other',
			'https://evil.example.com/callback',
			'http://localhost/callback',
		]) {
			expect(readAuthorization(printed(redirect(to)))).toBe('invalid');
		}
	});

	it('takes only that port, /callback and that state as its redirect', () => {
		const authorization = {url: AUTHORIZE, state: 'state-1', port: 62497};
		const check = (url: string) => isCallback(new URL(url), authorization);
		expect(check('http://localhost:62497/callback?code=c&state=state-1')).toBe(true);
		expect(check('http://localhost:62498/callback?code=c&state=state-1')).toBe(false);
		expect(check('http://localhost:62497/callback/x?code=c&state=state-1')).toBe(false);
		expect(check('http://localhost:62497/callback?code=c&state=state-2')).toBe(false);
		expect(check('https://localhost:62497/callback?code=c&state=state-1')).toBe(false);
	});
});

describe('writing connectors into a config this Mac manages', () => {
	it('adds the list there with claude, in an empty folder of its own, and records what the app wrote', async () => {
		list('builder', [FIGMA, SENTRY, FILES, {name: 'notion', transport: 'http', url: 'https://mcp.notion.com/mcp'}]);
		const linear = {type: 'http', url: 'https://mcp.linear.app/mcp'};
		const notion = {type: 'http', url: 'https://notion.example.com/theirs'};
		const folder = config('builder', {linear, notion});
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(serversOf(folder)).toEqual({
			linear,
			notion,
			figma: {type: 'http', url: FIGMA.url},
			sentry: {type: 'http', url: SENTRY.url, headers: SENTRY.headers},
			files: {type: 'stdio', command: 'npx', args: ['-y', 'some-mcp'], env: FILES.env},
		});
		expect(recordOf(folder)).toEqual(['figma', 'files', 'sentry']);
		const neutral = path.join(paths.home, 'data', 'connector-check');
		expect(statSync(neutral).mode & 0o777).toBe(0o700);
		expect(callsOf(folder)).toEqual(
			['figma', 'sentry', 'files'].map((name) => ({
				args: ['mcp', 'add-json', '-s', 'user', name, expect.any(String)],
				cwd: realpathSync(neutral),
				config: folder,
			})),
		);
		// Recorded around every step, an add before it runs: an apply cut short leaves no server of the app's
		// without its record.
		expect(recordsSeen(folder)).toEqual([
			{name: 'figma', written: ['figma']},
			{name: 'sentry', written: ['figma', 'sentry']},
			{name: 'files', written: ['figma', 'files', 'sentry']},
		]);
		expect(fake.logs.join('\n')).toContain('"taken":["notion"]');
		// The keys stay keys: Claude Code fills them in.
		expect(readFileSync(path.join(folder, '.claude.json'), 'utf8')).toContain(key('SENTRY_TOKEN'));
	});

	it('keeps a server whose entry has since broken a rule, and says why, until the entry is fixed or taken away', async () => {
		list('builder', [FIGMA, SENTRY]);
		const folder = config('builder');
		await applyConnectorsHere(soloCrew, folder, 'builder');
		const written = serversOf(folder).sentry;
		list('builder', [FIGMA, {...SENTRY, headers: {Authorization: 'Bearer literal'}}]);
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(callsOf(folder)).toEqual([]);
		expect(serversOf(folder).sentry).toEqual(written);
		expect(recordOf(folder)).toEqual(['figma', 'sentry']);
		// A later entry by its name is the one skipped: it never replaces the server the first one holds.
		list('builder', [
			FIGMA,
			{...SENTRY, headers: {Authorization: 'Bearer literal'}},
			{...SENTRY, url: 'https://eu.sentry.example.com/mcp'},
		]);
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(callsOf(folder)).toEqual([]);
		expect(serversOf(folder).sentry).toEqual(written);
		expect(recordOf(folder)).toEqual(['figma', 'sentry']);
		await expect(connectorsHere(paths, soloCrew, folder, 'builder')).resolves.toMatchObject({
			servers: expect.arrayContaining([expect.objectContaining({name: 'sentry', source: 'solocrew'})]),
			problems: [
				expect.stringContaining('sentry: the header Authorization holds a value of its own'),
				'Connector 3: another has the name sentry',
			],
		});
		list('builder', [FIGMA]);
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(Object.keys(serversOf(folder))).toEqual(['figma']);
		expect(recordOf(folder)).toEqual(['figma']);
	});

	it('replaces what the list changed, removes what it dropped, and leaves the user’s own', async () => {
		list('builder', [FIGMA, SENTRY]);
		const folder = config('builder', {linear: {type: 'http', url: 'https://mcp.linear.app/mcp'}});
		await applyConnectorsHere(soloCrew, folder, 'builder');
		list('builder', [{...SENTRY, url: 'https://eu.sentry.example.com/mcp'}]);
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(callsOf(folder).map((call) => call.args.slice(1, 5))).toEqual([
			['remove', '-s', 'user', 'figma'],
			['remove', '-s', 'user', 'sentry'],
			['add-json', '-s', 'user', 'sentry'],
		]);
		expect(Object.keys(serversOf(folder)).sort()).toEqual(['linear', 'sentry']);
		expect(recordOf(folder)).toEqual(['sentry']);
		// Applied again, nothing is left to do: claude isn't run.
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(callsOf(folder)).toEqual([]);
		// The list emptied: the app's server goes, and the record with it.
		list('builder', []);
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(Object.keys(serversOf(folder))).toEqual(['linear']);
		expect(existsSync(path.join(folder, '.solocrew-connectors.json'))).toBe(false);
	});

	it('leaves a server the app wrote that the user changed since: never replaced, never removed', async () => {
		list('builder', [FIGMA]);
		const folder = config('builder');
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(readRecord(readFileSync(path.join(folder, '.solocrew-connectors.json'), 'utf8'))).toEqual(
			new Map([['figma', fingerprintOf({type: 'http', url: FIGMA.url})]]),
		);
		// The user replaces it by hand, under the same name.
		const theirs = {type: 'http', url: 'https://figma.example.com/theirs'};
		writeFileSync(path.join(folder, '.claude.json'), JSON.stringify({mcpServers: {figma: theirs}}));
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(callsOf(folder)).toEqual([]);
		expect(serversOf(folder)).toEqual({figma: theirs});
		// It is the user's now: it leaves the record, and stays when the list drops it.
		expect(existsSync(path.join(folder, '.solocrew-connectors.json'))).toBe(false);
		list('builder', []);
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(serversOf(folder)).toEqual({figma: theirs});
		expect(callsOf(folder)).toEqual([]);
	});

	it('looks again before each removal: one the user changes meanwhile is left as theirs', async () => {
		list('builder', [FIGMA, SENTRY]);
		const folder = config('builder');
		await applyConnectorsHere(soloCrew, folder, 'builder');
		const theirs = {type: 'http', url: 'https://sentry.example.com/mine'};
		// While figma is removed, the user changes sentry by hand.
		writeFileSync(path.join(folder, 'test-mcp-meanwhile.json'), JSON.stringify({figma: {sentry: theirs}}));
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		list('builder', []);
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(callsOf(folder).map((call) => call.args.slice(1, 5))).toEqual([['remove', '-s', 'user', 'figma']]);
		expect(serversOf(folder)).toEqual({sentry: theirs});
		expect(existsSync(path.join(folder, '.solocrew-connectors.json'))).toBe(false);
		expect(fake.logs.join('\n')).toContain('Left a server the user changed while its config was applied');
	});

	it('never reads or writes through a record that is a link, and runs nothing then', async () => {
		list('builder', [FIGMA]);
		const folder = config('builder');
		const elsewhere = path.join(root, 'linked-record.json');
		writeFileSync(elsewhere, '{"version":1,"written":{}}');
		symlinkSync(elsewhere, path.join(folder, '.solocrew-connectors.json'));
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow('Its record is a link');
		expect(callsOf(folder)).toEqual([]);
		expect(readFileSync(elsewhere, 'utf8')).toBe('{"version":1,"written":{}}');
		await expect(connectorsHere(paths, soloCrew, folder, 'builder')).resolves.toEqual({
			outcome: 'failed',
			reason: 'Its record is a link',
		});
		// Nor does the reading run claude, which would reach every server first.
		expect(callsOf(folder)).toEqual([]);
	});

	it('writes nothing where its folder leads once it is made a link, nor makes it again once taken away', async () => {
		list('builder', [FIGMA]);
		const folder = config('builder');
		// Made a link to another config after the configs' apply checked it, before the connector step ran.
		const other = config('other');
		renameSync(folder, `${folder}-moved`);
		symlinkSync(other, folder);
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(/made a link or taken away/);
		expect(callsOf(other)).toEqual([]);
		expect(serversOf(other)).toEqual({});
		expect(existsSync(path.join(other, '.solocrew-connectors.json'))).toBe(false);
		// Taken away: claude would make it again.
		rmSync(folder);
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(/made a link or taken away/);
		expect(existsSync(folder)).toBe(false);
	});

	it('does nothing at all for a name without a list where the app wrote nothing', async () => {
		const folder = config('builder');
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(existsSync(path.join(paths.home, 'data'))).toBe(false);
		expect(existsSync(path.join(folder, '.solocrew-connectors.json'))).toBe(false);
		expect(callsOf(folder)).toEqual([]);
	});

	it('says what claude refused, without its address, and records only what was written', async () => {
		list('builder', [FIGMA, SENTRY]);
		const folder = config('builder');
		writeFileSync(path.join(folder, 'test-mcp-refuse.json'), JSON.stringify(['sentry']));
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(
			/^sentry: Couldn’t add sentry: refused by …$/,
		);
		// Recorded while it ran, taken away once it failed.
		expect(recordsSeen(folder).at(-1)).toEqual({name: 'sentry', written: ['figma', 'sentry']});
		expect(recordOf(folder)).toEqual(['figma']);
	});

	it('keeps an add claude said failed whose server is there as written, and takes one that isn’t off the record', async () => {
		list('builder', [FIGMA, SENTRY]);
		const folder = config('builder');
		// claude writes figma and then fails, as one the timeout kills after its write, and refuses sentry.
		writeFileSync(path.join(folder, 'test-mcp-land-then-fail.json'), JSON.stringify(['figma']));
		writeFileSync(path.join(folder, 'test-mcp-refuse.json'), JSON.stringify(['sentry']));
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(/^sentry: /);
		expect(Object.keys(serversOf(folder))).toEqual(['figma']);
		expect(recordOf(folder)).toEqual(['figma']);
		// Applied again, figma is the app's as written: only sentry is left to add.
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		rmSync(path.join(folder, 'test-mcp-refuse.json'));
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(callsOf(folder).map((call) => call.args.slice(1, 5))).toEqual([['add-json', '-s', 'user', 'sentry']]);
	});

	it.each([
		['naming it', false, 'sentry: MCP server sentry already exists in user config'],
		['without its name', true, 'sentry: MCP server already exists in user config'],
	])(
		'never takes a server claude refused as there already, %s, for the app’s, however like it it is',
		async (_, unnamed, said) => {
			list('builder', [FIGMA, SENTRY]);
			const folder = config('builder');
			writeFileSync(path.join(folder, 'test-mcp-unnamed-exists.json'), JSON.stringify(unnamed));
			// While figma is added, the user adds sentry by hand, just as the app would write it.
			const same = {type: 'http', url: SENTRY.url, headers: SENTRY.headers};
			writeFileSync(path.join(folder, 'test-mcp-meanwhile.json'), JSON.stringify({figma: {sentry: same}}));
			await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(said);
			expect(recordOf(folder)).toEqual(['figma']);
			// The user's: taken off the list, it stays.
			rmSync(path.join(folder, 'test-mcp-meanwhile.json'));
			list('builder', [FIGMA]);
			await applyConnectorsHere(soloCrew, folder, 'builder');
			expect(serversOf(folder).sentry).toEqual(same);
		},
	);

	// A volume that ignores case (macOS's own, as a rule) spells one folder either way.
	it.skipIf(!existsSync(root.toUpperCase()))('takes one turn for a config folder however it is spelled', async () => {
		list('builder', [FIGMA, SENTRY]);
		const folder = config('builder');
		await Promise.all([
			applyConnectorsHere(soloCrew, folder, 'builder'),
			applyConnectorsHere(soloCrew, path.join(path.dirname(folder), 'BUILDER'), 'builder'),
		]);
		// The second waited for the first, so it found nothing left to do.
		expect(callsOf(folder).map((call) => call.args.slice(1, 5))).toEqual([
			['add-json', '-s', 'user', 'figma'],
			['add-json', '-s', 'user', 'sentry'],
		]);
		expect(recordOf(folder)).toEqual(['figma', 'sentry']);
	});

	it('keeps a server claude couldn’t remove the app’s, adds no replacement over it, and tries again next time', async () => {
		list('builder', [SENTRY]);
		const folder = config('builder');
		await applyConnectorsHere(soloCrew, folder, 'builder');
		const old = serversOf(folder).sentry;
		const recorded = readRecord(readFileSync(path.join(folder, '.solocrew-connectors.json'), 'utf8'));
		list('builder', [{...SENTRY, url: 'https://eu.sentry.example.com/mcp'}]);
		writeFileSync(path.join(folder, 'test-mcp-refuse-remove.json'), JSON.stringify(['sentry']));
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(
			'sentry: Couldn’t remove sentry: its config is locked',
		);
		expect(callsOf(folder).map((call) => call.args[1])).toEqual(['remove']);
		expect(serversOf(folder).sentry).toEqual(old);
		expect(readRecord(readFileSync(path.join(folder, '.solocrew-connectors.json'), 'utf8'))).toEqual(recorded);
		// Once claude can, the next apply replaces it.
		rmSync(path.join(folder, 'test-mcp-refuse-remove.json'));
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(serversOf(folder).sentry).toMatchObject({url: 'https://eu.sentry.example.com/mcp'});
	});

	it('takes a list that is there but can’t be read, a link whose target is gone, for no list, never an empty one', async () => {
		const file = list('builder', [FIGMA]);
		const folder = config('builder');
		await applyConnectorsHere(soloCrew, folder, 'builder');
		rmSync(file);
		symlinkSync(path.join(root, 'gone-for-now.json'), file);
		rmSync(path.join(folder, 'test-mcp-calls.jsonl'));
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(/isn’t a list SoloCrew can read/);
		// Nor one whose path can't be followed: configs/builder a file, not a folder.
		rmSync(path.dirname(file), {recursive: true});
		writeFileSync(path.dirname(file), 'not a folder');
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(/isn’t a list SoloCrew can read/);
		// Nor one behind configs/builder as a link whose folder is gone for now.
		rmSync(path.dirname(file));
		symlinkSync(path.join(root, 'gone-for-now'), path.dirname(file));
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(/isn’t a list SoloCrew can read/);
		expect(Object.keys(serversOf(folder))).toEqual(['figma']);
		expect(recordOf(folder)).toEqual(['figma']);
		expect(callsOf(folder)).toEqual([]);
	});

	it('reads a list or state file only when it is a file, without waiting on a pipe', async () => {
		const folder = config('builder');
		const file = list('builder', [FIGMA]);
		rmSync(file);
		execFileSync('/usr/bin/mkfifo', [file]);
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(/isn’t a list SoloCrew can read/);
		// The pipe goes before a list is written there again: opening one to write waits for a reader too.
		rmSync(file);
		list('builder', [FIGMA]);
		rmSync(path.join(folder, '.claude.json'));
		execFileSync('/usr/bin/mkfifo', [path.join(folder, '.claude.json')]);
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(
			'Its Claude state file can’t be read',
		);
		expect(callsOf(folder)).toEqual([]);
	});

	it('fails without claude, and on a list it can’t read, before changing anything', async () => {
		list('builder', [FIGMA]);
		const folder = config('builder');
		fake.claude = null;
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(/Claude Code isn’t installed/);
		writeFileSync(path.join(soloCrew, 'configs', 'builder', 'connectors.json'), '{"connectors": [');
		await expect(applyConnectorsHere(soloCrew, folder, 'builder')).rejects.toThrow(/isn’t a list/);
		expect(Object.keys(serversOf(folder))).toEqual([]);
	});
});

describe('the keys a start gets', () => {
	it('are its config’s connectors’ keys, in variables of their names, never one a start keeps for itself', async () => {
		list('builder', [
			SENTRY,
			{name: 'files', transport: 'stdio', command: 'npx', args: ['some-mcp', `--key=${key('FILES_KEY')}`]},
			{name: 'home', transport: 'stdio', command: 'some-mcp', args: [`--root=${key('HOME')}`]},
			// The model provider's code sets those: given here too, one variable could get two keys.
			{name: 'proxy', transport: 'stdio', command: 'some-mcp', args: [`--token=${key('ANTHROPIC_AUTH_TOKEN')}`]},
		]);
		await expect(connectorStartKeys(soloCrew, 'builder')).resolves.toEqual([
			{env: 'FILES_KEY', key: 'FILES_KEY'},
			{env: 'SENTRY_TOKEN', key: 'SENTRY_TOKEN'},
		]);
		await expect(connectorStartKeys(soloCrew, null)).resolves.toEqual([]);
		await expect(connectorStartKeys(soloCrew, 'nothing')).resolves.toEqual([]);
		writeFileSync(path.join(soloCrew, 'configs', 'builder', 'connectors.json'), '{"connectors": [');
		await expect(connectorStartKeys(soloCrew, 'builder')).resolves.toEqual([]);
	});

	it('know a device’s managed config by its path’s shape', () => {
		expect(managedNameThere('/Users/someone/SoloCrew/harness/claude/builder')).toBe('builder');
		expect(managedNameThere('/Users/someone/SoloCrew/harness/claude/not a name')).toBeNull();
		expect(managedNameThere('/Users/someone/.claude')).toBeNull();
	});
});

describe('reading a config’s connectors on this Mac', () => {
	it('lists them with the keys this Mac holds for its connectors, as an agent’s start has them, never showing one', async () => {
		list('builder', [SENTRY, {...FIGMA, headers: {Authorization: `Bearer ${key('FIGMA_TOKEN')}`}}]);
		const folder = config('builder', {sentry: {type: 'http', url: SENTRY.url, headers: SENTRY.headers}});
		await setKeyHere(paths, 'SENTRY_TOKEN', 'the-sentry-value');
		writeFileSync(path.join(folder, 'test-mcp-env.json'), JSON.stringify(['SENTRY_TOKEN', 'FIGMA_TOKEN']));
		// A server's error that echoes the key it was given.
		writeFileSync(
			path.join(folder, 'test-mcp-status.json'),
			JSON.stringify({sentry: '✘ Failed to connect — HTTP 401: the-sentry-value was refused'}),
		);
		// One the app inherited, which the store lacks: an agent's start unsets it, and so does the reading.
		vi.stubEnv('FIGMA_TOKEN', 'the-inherited-value');
		try {
			await expect(connectorsHere(paths, soloCrew, folder, 'builder')).resolves.toMatchObject({
				outcome: 'listed',
				servers: [expect.objectContaining({name: 'sentry', status: 'failed', reason: 'HTTP 401: … was refused'})],
			});
		} finally {
			vi.unstubAllEnvs();
		}
		expect(readFileSync(path.join(folder, 'test-mcp-env-seen.jsonl'), 'utf8')).toBe(
			`${JSON.stringify({SENTRY_TOKEN: true, FIGMA_TOKEN: false})}\n`,
		);
		expect(fake.logs.join('\n')).not.toContain('the-sentry-value');
	});

	it('gives the window each server’s host and status, never its address, and the list’s state there', async () => {
		list('builder', [FIGMA, SENTRY, {name: 'notion', transport: 'http', url: 'https://mcp.notion.com/mcp'}]);
		const folder = config('builder', {notion: {type: 'http', url: 'https://mcp.notion.com/mcp?token=theirs-secret'}});
		await applyConnectorsHere(soloCrew, folder, 'builder');
		writeFileSync(
			path.join(folder, 'test-mcp-status.json'),
			JSON.stringify({sentry: '✘ Failed to connect — Error dialing https://mcp.sentry.dev/mcp?session=secret-session'}),
		);
		writeFileSync(
			path.join(folder, 'test-mcp-extra.json'),
			JSON.stringify(['claude.ai Gmail: https://gmail.mcp.claude.com/mcp/7f3a9c2e-secret-path - ✔ Connected']),
		);
		const read = await connectorsHere(paths, soloCrew, folder, 'builder');
		expect(read).toEqual({
			outcome: 'listed',
			servers: [
				{
					name: 'notion',
					source: 'user',
					plugin: null,
					transport: 'http',
					host: 'https://mcp.notion.com',
					status: 'needs-sign-in',
					reason: null,
				},
				{
					name: 'figma',
					source: 'solocrew',
					plugin: null,
					transport: 'http',
					host: 'https://mcp.figma.com',
					status: 'needs-sign-in',
					reason: null,
				},
				{
					name: 'sentry',
					source: 'solocrew',
					plugin: null,
					transport: 'http',
					host: 'https://mcp.sentry.dev',
					status: 'failed',
					reason: 'Error dialing …',
				},
				{
					name: 'claude.ai Gmail',
					source: 'claude.ai',
					plugin: null,
					transport: 'http',
					host: 'https://gmail.mcp.claude.com',
					status: 'connected',
					reason: null,
				},
			],
			connectors: [
				{name: 'figma', transport: 'http', host: 'https://mcp.figma.com', catalog: 'figma', state: 'written', keys: []},
				{
					name: 'sentry',
					transport: 'http',
					host: 'https://mcp.sentry.dev',
					catalog: null,
					state: 'written',
					keys: ['SENTRY_TOKEN'],
				},
				{name: 'notion', transport: 'http', host: 'https://mcp.notion.com', catalog: null, state: 'conflict', keys: []},
			],
			problems: [],
		});
		const window = JSON.stringify(read);
		for (const secret of ['secret-path', 'secret-session', 'theirs-secret', '.com/mcp', 'Bearer'])
			expect(window).not.toContain(secret);
		// A config the app doesn't manage gets its servers alone.
		expect(await connectorsHere(paths, soloCrew, folder, null)).toMatchObject({connectors: null, problems: []});
	});

	it('lists a managed config that isn’t there yet without running claude, every connector missing', async () => {
		list('writer', [FIGMA]);
		await expect(connectorsHere(paths, soloCrew, harness('writer'), 'writer')).resolves.toEqual({
			outcome: 'listed',
			servers: [],
			connectors: [expect.objectContaining({name: 'figma', state: 'missing'})],
			problems: [],
		});
		expect(existsSync(harness('writer'))).toBe(false);
	});
});

describe('changing a list', () => {
	// The Macs an add knows of: this one alone.
	const HERE = [THIS_MAC];
	const applied: Array<string> = [];
	const apply = async (name: string): Promise<ReadonlyArray<SoloCrewConfigApplied>> => {
		applied.push(name);
		return [];
	};
	const listed = (name: string) =>
		JSON.parse(readFileSync(path.join(soloCrew, 'configs', name, 'connectors.json'), 'utf8')) as {
			connectors: Array<Record<string, unknown>>;
		} & Record<string, unknown>;

	beforeEach(() => {
		applied.length = 0;
	});

	it('adds a connector, keeps what the file had that the app doesn’t know, then applies the name', async () => {
		list('builder', [{...SENTRY, color: 'red'}, 'a hand-made entry'], {owner: 'kept'});
		await expect(addConnector(soloCrew, 'builder', {catalog: 'figma'}, apply, HERE)).resolves.toEqual({
			outcome: 'saved',
			applied: [],
		});
		expect(listed('builder')).toEqual({
			version: 1,
			owner: 'kept',
			connectors: [{...SENTRY, color: 'red'}, 'a hand-made entry', FIGMA],
		});
		expect(applied).toEqual(['builder']);
		await expect(
			addConnector(soloCrew, 'builder', {text: 'https://mcp.figma.com/mcp', name: 'FIGMA'}, apply, HERE),
		).resolves.toEqual({
			outcome: 'refused',
			reason: 'The list has FIGMA already',
		});
		await expect(
			addConnector(soloCrew, 'builder', {text: 'claude mcp add x -e K=literal -- npx x'}, apply, HERE),
		).resolves.toMatchObject({outcome: 'refused', reason: expect.stringMatching(/needs a key/)});
		expect(applied).toEqual(['builder']);
	});

	it('starts a list where there is none, with configs/<name>/ made, and refuses a file it can’t read', async () => {
		await expect(addConnector(soloCrew, 'writer', {catalog: 'context7'}, apply, HERE)).resolves.toMatchObject({
			outcome: 'saved',
		});
		const file = path.join(soloCrew, 'configs', 'writer', 'connectors.json');
		expect(statSync(file).mode & 0o777).toBe(0o644);
		expect(listed('writer').connectors).toEqual([
			{name: 'context7', transport: 'http', url: 'https://mcp.context7.com/mcp', catalog: 'context7'},
		]);
		writeFileSync(file, 'not json');
		await expect(removeConnector(soloCrew, 'writer', 'context7', apply)).resolves.toMatchObject({
			outcome: 'refused',
			reason: expect.stringMatching(/isn’t a list SoloCrew can read; fix it or take it away first/),
		});
		expect(readFileSync(file, 'utf8')).toBe('not json');
	});

	// Root opens any file.
	it.skipIf(process.getuid?.() === 0)('refuses to change a list it may not open, and a reading says so', async () => {
		const file = list('builder', [FIGMA]);
		const folder = config('builder');
		await applyConnectorsHere(soloCrew, folder, 'builder');
		chmodSync(file, 0o000);
		try {
			await expect(addConnector(soloCrew, 'builder', {catalog: 'context7'}, apply, HERE)).resolves.toMatchObject({
				outcome: 'refused',
				reason: expect.stringMatching(/^configs\/builder\/connectors\.json isn’t a list SoloCrew can read/),
			});
			await expect(connectorsHere(paths, soloCrew, folder, 'builder')).resolves.toMatchObject({
				outcome: 'listed',
				servers: [expect.objectContaining({name: 'figma', source: 'solocrew'})],
				connectors: [],
				problems: ['configs/builder/connectors.json isn’t a list SoloCrew can read'],
			});
		} finally {
			chmodSync(file, 0o644);
		}
		expect(applied).toEqual([]);
		expect(JSON.parse(readFileSync(file, 'utf8')).connectors).toEqual([FIGMA]);
		expect(fake.logs.join('\n')).toContain('"code":"EACCES"');
	});

	it('refuses a connector whose keys would be more than an agent’s start takes, and says so of a list with them', async () => {
		// Keys of 64 characters, 129 bytes each as a start hands them on (NAME=NAME, a space between): 7 fit in 1 KB.
		const long = (i: number) => `K${i}`.padEnd(64, 'X');
		const keyed = (i: number) => ({
			name: `s${i}`,
			transport: 'http',
			url: `https://s${i}.example.com/mcp`,
			headers: {Authorization: `Bearer ${key(long(i))}`},
		});
		const tooMany = {outcome: 'refused', reason: expect.stringMatching(/too many for an agent’s start/)};
		list('builder', [1, 2, 3, 4, 5, 6, 7].map(keyed));
		await expect(connectorStartKeys(soloCrew, 'builder')).resolves.toHaveLength(7);
		const text = `claude mcp add -t http s8 https://s8.example.com/mcp --header "Authorization: Bearer ${key(long(8))}"`;
		await expect(addConnector(soloCrew, 'builder', {text}, apply, HERE)).resolves.toEqual(tooMany);
		const s8 = {type: 'http', url: 'https://s8.example.com/mcp', headers: keyed(8).headers};
		const folder = config('builder', {s8});
		await expect(adoptConnector(soloCrew, {device: null, folder, name: 'builder'}, 's8', apply)).resolves.toEqual(
			tooMany,
		);
		expect(applied).toEqual([]);
		// A list that came with them anyway (synced, or edited by hand) gives a start none, and says why.
		list('builder', [1, 2, 3, 4, 5, 6, 7, 8].map(keyed));
		await expect(connectorStartKeys(soloCrew, 'builder')).resolves.toEqual([]);
		await expect(connectorsHere(paths, soloCrew, folder, 'builder')).resolves.toMatchObject({
			problems: [expect.stringMatching(/too many for an agent’s start/)],
		});
	});

	it('adds or adopts nothing by a name an entry the list skips has', async () => {
		// Skipped for its literal header, it has its name still: a second entry by it would be another server.
		const leak = {name: 'Figma', transport: 'http', url: FIGMA.url, headers: {Authorization: 'Bearer abc123'}};
		list('builder', [leak]);
		await expect(addConnector(soloCrew, 'builder', {catalog: 'figma'}, apply, HERE)).resolves.toEqual({
			outcome: 'refused',
			reason: 'The list has figma already',
		});
		const folder = config('builder', {figma: {type: 'http', url: FIGMA.url}});
		await expect(adoptConnector(soloCrew, {device: null, folder, name: 'builder'}, 'figma', apply)).resolves.toEqual({
			outcome: 'refused',
			reason: 'The list has Figma already',
		});
		expect(listed('builder').connectors).toEqual([leak]);
		expect(existsSync(path.join(folder, '.solocrew-connectors.json'))).toBe(false);
		expect(applied).toEqual([]);
	});

	it('removes an entry the list skips for breaking a rule, by its name in any case', async () => {
		const leak = {name: 'Leak', transport: 'http', url: SENTRY.url, headers: {Authorization: 'Bearer abc123'}};
		list('builder', [FIGMA, leak]);
		await expect(removeConnector(soloCrew, 'builder', 'leak', apply)).resolves.toMatchObject({outcome: 'saved'});
		expect(listed('builder').connectors).toEqual([FIGMA]);
		expect(applied).toEqual(['builder']);
	});

	it('removes a connector from the list, then applies the name', async () => {
		list('builder', [FIGMA, SENTRY]);
		await expect(removeConnector(soloCrew, 'builder', 'figma', apply)).resolves.toMatchObject({outcome: 'saved'});
		expect(listed('builder').connectors).toEqual([SENTRY]);
		await expect(removeConnector(soloCrew, 'builder', 'figma', apply)).resolves.toEqual({
			outcome: 'refused',
			reason: 'That connector isn’t in the list',
		});
		expect(applied).toEqual(['builder']);
	});

	it('refuses an address a config of that name reaches already from a plugin, as last read', async () => {
		list('builder', []);
		const folder = config('builder');
		writeFileSync(
			path.join(folder, 'test-mcp-extra.json'),
			JSON.stringify(['plugin:figma:figma: https://mcp.figma.com/mcp/ (HTTP) - ✔ Connected']),
		);
		await connectorsHere(paths, soloCrew, folder, 'builder');
		await expect(addConnector(soloCrew, 'Builder', {catalog: 'figma'}, apply, HERE)).resolves.toEqual({
			outcome: 'refused',
			reason: 'A config named builder reaches that server already, from the plugin figma',
		});
		await expect(addConnector(soloCrew, 'other', {catalog: 'figma'}, apply, HERE)).resolves.toMatchObject({
			outcome: 'saved',
		});
		// What a config on a Mac no longer paired reached says nothing.
		await expect(addConnector(soloCrew, 'builder', {catalog: 'figma'}, apply, ['some-device'])).resolves.toMatchObject({
			outcome: 'saved',
		});
		list('builder', []);
		// What a config of another SoloCrew folder reached says nothing about this one's.
		const another = mkdtempSync(path.join(root, 'another-solocrew-'));
		await expect(addConnector(another, 'builder', {catalog: 'figma'}, apply, HERE)).resolves.toMatchObject({
			outcome: 'saved',
		});
	});

	it('previews what an add would add, refused as an add refuses it, with nothing written', async () => {
		const file = list('preview', [FIGMA]);
		const before = readFileSync(file, 'utf8');
		const line = `claude mcp add --transport http sentry https://mcp.sentry.dev/mcp?org=one -H "Authorization: Bearer ${key('SENTRY_TOKEN')}"`;
		// Its host and key names, never the whole address nor a header's value.
		await expect(previewConnector(soloCrew, 'preview', {text: line}, HERE)).resolves.toEqual({
			outcome: 'understood',
			name: 'sentry',
			transport: 'http',
			host: 'https://mcp.sentry.dev',
			keys: ['SENTRY_TOKEN'],
		});
		await expect(
			previewConnector(soloCrew, 'preview', {text: JSON.stringify({files: claudeForm(FILES as Connector)})}, HERE),
		).resolves.toEqual({outcome: 'understood', name: 'files', transport: 'stdio', host: 'npx', keys: ['FILES_KEY']});
		// A name the list has, ignoring case, as an add says it.
		await expect(
			previewConnector(soloCrew, 'preview', {text: 'https://mcp.figma.com/mcp', name: 'FIGMA'}, HERE),
		).resolves.toEqual({
			outcome: 'refused',
			reason: 'The list has FIGMA already',
		});
		await expect(
			previewConnector(soloCrew, 'preview', {text: 'claude mcp add x -e K=literal -- npx x'}, HERE),
		).resolves.toMatchObject({outcome: 'refused', reason: expect.stringMatching(/needs a key/)});
		// A whole invocation put in `command` shows as its first word's file name.
		await expect(
			previewConnector(
				soloCrew,
				'preview',
				{text: JSON.stringify({run: {command: '/opt/bin/runner --token=ab-cd'}})},
				HERE,
			),
		).resolves.toEqual({outcome: 'understood', name: 'run', transport: 'stdio', host: 'runner', keys: []});
		// An address left without -t http is no program, to be kept whole in the list.
		const bare = await previewConnector(
			soloCrew,
			'preview',
			{text: 'claude mcp add linear https://mcp.linear.app/mcp?token=abc123def456ghi789jkl'},
			HERE,
		);
		expect(bare).toMatchObject({outcome: 'refused', reason: expect.stringMatching(/its command is an address/)});
		expect(JSON.stringify(bare)).not.toContain('abc123');
		// An address a config of that name reaches from a plugin, as last read.
		const folder = config('preview');
		writeFileSync(
			path.join(folder, 'test-mcp-extra.json'),
			JSON.stringify(['plugin:notion:notion: https://mcp.notion.com/mcp (HTTP) - ✔ Connected']),
		);
		await connectorsHere(paths, soloCrew, folder, 'preview');
		await expect(previewConnector(soloCrew, 'preview', {catalog: 'notion'}, HERE)).resolves.toEqual({
			outcome: 'refused',
			reason: 'A config named preview reaches that server already, from the plugin notion',
		});
		writeFileSync(file, 'not json');
		await expect(previewConnector(soloCrew, 'preview', {catalog: 'context7'}, HERE)).resolves.toEqual({
			outcome: 'refused',
			reason: 'configs/preview/connectors.json isn’t a list SoloCrew can read; fix it or take it away first',
		});
		writeFileSync(file, before);
		await previewConnector(soloCrew, 'preview', {catalog: 'context7'}, HERE);
		expect(readFileSync(file, 'utf8')).toBe(before);
		expect(applied).toEqual([]);
	});

	it('lets SoloCrew manage a server of the user’s own: into the list as it is, then recorded as the app’s', async () => {
		list('builder', []);
		const linear = {
			type: 'http',
			url: 'https://mcp.linear.app/mcp',
			headers: {Authorization: `Bearer ${key('LINEAR_TOKEN')}`},
		};
		const folder = config('builder', {
			linear,
			leaky: {type: 'http', url: 'https://x.example.com', headers: {Authorization: 'Bearer abc'}},
		});
		const from = {device: null, folder, name: 'builder'} as const;
		await expect(adoptConnector(soloCrew, from, 'linear', apply)).resolves.toMatchObject({outcome: 'saved'});
		expect(listed('builder').connectors).toEqual([
			{name: 'linear', transport: 'http', url: linear.url, headers: linear.headers},
		]);
		expect(recordOf(folder)).toEqual(['linear']);
		// Applied, it is the app's as it is: nothing to write.
		await applyConnectorsHere(soloCrew, folder, 'builder');
		expect(callsOf(folder)).toEqual([]);
		await expect(adoptConnector(soloCrew, from, 'linear', apply)).resolves.toMatchObject({outcome: 'refused'});
		// Its record lost (it couldn't be written, say): adopting it again records it, the list as it was.
		rmSync(path.join(folder, '.solocrew-connectors.json'));
		await expect(adoptConnector(soloCrew, from, 'linear', apply)).resolves.toMatchObject({outcome: 'saved'});
		expect(recordOf(folder)).toEqual(['linear']);
		expect(listed('builder').connectors).toHaveLength(1);
		// Another server by that name is refused.
		list('builder', [{name: 'linear', transport: 'http', url: 'https://linear.example.com/mcp'}]);
		rmSync(path.join(folder, '.solocrew-connectors.json'));
		await expect(adoptConnector(soloCrew, from, 'linear', apply)).resolves.toEqual({
			outcome: 'refused',
			reason: 'The list has linear already',
		});
		await expect(adoptConnector(soloCrew, from, 'leaky', apply)).resolves.toMatchObject({
			outcome: 'refused',
			reason: expect.stringMatching(/holds a value of its own: it needs a key/),
		});
		await expect(adoptConnector(soloCrew, from, 'nothere', apply)).resolves.toMatchObject({outcome: 'refused'});
		expect(applied).toEqual(['builder', 'builder']);
		// The list's linear and the user's Linear are two servers to Claude Code: refused, not recorded.
		list('builder', [{name: 'linear', transport: 'http', url: linear.url, headers: linear.headers}]);
		const cased = config('builder', {Linear: linear});
		await expect(adoptConnector(soloCrew, from, 'Linear', apply)).resolves.toEqual({
			outcome: 'refused',
			reason: 'The list has linear already',
		});
		expect(existsSync(path.join(cased, '.solocrew-connectors.json'))).toBe(false);
		// A record that is a link is never read or written through.
		const elsewhere = path.join(root, 'elsewhere-record.json');
		writeFileSync(elsewhere, '{}');
		symlinkSync(elsewhere, path.join(cased, '.solocrew-connectors.json'));
		list('builder', []);
		await expect(adoptConnector(soloCrew, from, 'Linear', apply)).resolves.toEqual({
			outcome: 'refused',
			reason: 'Its record is a link',
		});
		expect(readFileSync(elsewhere, 'utf8')).toBe('{}');
	});
});

describe.skipIf(!MAC)('signing in on this Mac', () => {
	const ended = (id: string) =>
		vi.waitFor(() => expect(loginStatus(id).state).not.toBe('waiting'), {timeout: 10_000, interval: 100});

	it('signs in with the keys this Mac holds for its config’s connectors, never logging or showing them', async () => {
		const folder = config('builder');
		await setKeyHere(paths, 'SENTRY_TOKEN', 'the-sentry-value');
		writeFileSync(path.join(folder, 'test-mcp-env.json'), JSON.stringify(['SENTRY_TOKEN', 'FIGMA_TOKEN']));
		// The server refuses the code, its error echoing the key.
		writeFileSync(
			path.join(folder, 'test-login.json'),
			JSON.stringify({fail: 'The server said the-sentry-value is wrong'}),
		);
		// One the app inherited, which the store lacks, is unset, as an agent's start unsets it.
		vi.stubEnv('FIGMA_TOKEN', 'the-inherited-value');
		const started = await startLoginHere(paths, folder, 'figma', ['SENTRY_TOKEN', 'FIGMA_TOKEN']).finally(() =>
			vi.unstubAllEnvs(),
		);
		expect(readFileSync(path.join(folder, 'test-mcp-env-seen.jsonl'), 'utf8')).toBe(
			`${JSON.stringify({SENTRY_TOKEN: true, FIGMA_TOKEN: false})}\n`,
		);
		pasteLogin(started.loginId, 'http://localhost:45555/callback?code=the-code&state=state-1');
		await ended(started.loginId);
		expect(loginStatus(started.loginId)).toEqual({state: 'failed', reason: 'The server said … is wrong'});
		expect(fake.logs.join('\n')).not.toContain('the-sentry-value');
	});

	it('runs claude mcp login under a terminal of its own, and takes the redirect pasted', async () => {
		const folder = config('builder');
		const started = await startLoginHere(paths, folder, 'figma');
		expect(started).toEqual({
			loginId: expect.any(String),
			url: expect.stringMatching(/^https:\/\/auth\.example\.com\//),
			port: 45555,
			needsPaste: false,
		});
		expect(loginUrl(started.loginId)).toBe(started.url);
		await expect(startLoginHere(paths, folder, 'figma')).rejects.toThrow(/under way/);
		expect(() => pasteLogin(started.loginId, 'http://localhost:45555/callback?code=c&state=state-2')).toThrow(
			/isn’t the address/,
		);
		expect(() => pasteLogin(started.loginId, 'http://localhost:45556/callback?code=c&state=state-1')).toThrow();
		// Claude's redirect is localhost's: another host with that port, path and state isn't it.
		expect(() => pasteLogin(started.loginId, 'http://elsewhere.example:45555/callback?code=c&state=state-1')).toThrow(
			/isn’t the address/,
		);
		expect(pasteLogin(started.loginId, 'http://localhost:45555/callback?code=the-code&state=state-1')).toEqual({
			state: 'waiting',
			reason: null,
		});
		await ended(started.loginId);
		expect(loginStatus(started.loginId)).toEqual({state: 'signed-in', reason: null});
		expect(readFileSync(path.join(folder, 'test-login-lines.txt'), 'utf8')).toBe(
			'http://localhost:45555/callback?code=the-code&state=state-1\n',
		);
		expect(callsOf(folder)).toEqual([
			{
				args: ['mcp', 'login', 'figma', '--no-browser'],
				cwd: realpathSync(path.join(paths.home, 'data', 'connector-check')),
				config: folder,
			},
		]);
		expect(() => loginUrl(started.loginId)).toThrow(/ended/);
		// Nothing of the sign-in is logged.
		expect(fake.logs.join('\n')).not.toMatch(/state-1|the-code|auth\.example\.com/);
	});

	it('ends a sign-in that is cancelled, claude with it, and says why claude failed, without addresses', async () => {
		const folder = config('builder');
		const started = await startLoginHere(paths, folder, 'figma');
		const pid = Number(readFileSync(path.join(folder, 'test-login.pid'), 'utf8'));
		const alive = () => {
			try {
				process.kill(pid, 0);
				return true;
			} catch {
				return false;
			}
		};
		expect(alive()).toBe(true);
		expect(cancelLogin(started.loginId)).toEqual({state: 'cancelled', reason: null});
		await vi.waitFor(() => expect(alive()).toBe(false), {timeout: 10_000, interval: 100});
		// claude is gone: the next sign-in for this config may start.
		writeFileSync(
			path.join(folder, 'test-login.json'),
			JSON.stringify({
				fail: 'Couldn’t complete authentication for "figma": https://auth.example.com/token?code=leak refused it',
			}),
		);
		const again = await startLoginHere(paths, folder, 'figma');
		pasteLogin(again.loginId, 'http://localhost:45555/callback?code=the-code&state=state-1');
		await ended(again.loginId);
		expect(loginStatus(again.loginId)).toEqual({
			state: 'failed',
			reason: 'Couldn’t complete authentication for "figma": … refused it',
		});
		expect(() => cancelLogin('nope')).toThrow('Unknown sign-in');
	}, 30_000);

	// A volume that ignores case (macOS's own, as a rule) spells one folder either way.
	it.skipIf(!existsSync(root.toUpperCase()))(
		'starts one sign-in for a config folder however it is spelled',
		async () => {
			const folder = config('builder');
			const started = await startLoginHere(paths, folder, 'figma');
			const pid = Number(readFileSync(path.join(folder, 'test-login.pid'), 'utf8'));
			await expect(startLoginHere(paths, path.join(path.dirname(folder), 'BUILDER'), 'figma')).rejects.toThrow(
				/under way/,
			);
			cancelLogin(started.loginId);
			await vi.waitFor(
				() =>
					expect(() => {
						process.kill(pid, 0);
					}).toThrow(),
				{timeout: 10_000, interval: 100},
			);
		},
		30_000,
	);

	it('hands claude a redirect longer than a terminal line takes', async () => {
		const folder = config('builder');
		const started = await startLoginHere(paths, folder, 'figma');
		const redirect = `http://localhost:45555/callback?code=${'c'.repeat(1500)}&state=state-1`;
		pasteLogin(started.loginId, redirect);
		await ended(started.loginId);
		expect(loginStatus(started.loginId)).toEqual({state: 'signed-in', reason: null});
		expect(readFileSync(path.join(folder, 'test-login-lines.txt'), 'utf8')).toBe(`${redirect}\n`);
	}, 30_000);

	it('fails at once for a config that isn’t one, and when claude gives no address', async () => {
		await expect(startLoginHere(paths, path.join(root, 'nowhere'), 'figma')).rejects.toThrow(/isn’t there yet/);
		await expect(startLoginHere(paths, config('builder'), 'missing-server')).rejects.toThrow(
			'No MCP server named "missing-server" found in any scope.',
		);
	});
});
