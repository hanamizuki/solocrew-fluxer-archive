// SPDX-License-Identifier: AGPL-3.0-or-later

// fork: Claude Code's `claude mcp` as far as SoloCrew's connectors use it, for the tests, on this Mac and on
// a test's device: `list`, `add-json -s user`, `remove -s user` and `login --no-browser`, printed as Claude
// Code 2.1.341 prints them. It keeps the servers in the config's state file as Claude Code does, and
// appends each run (its arguments, the folder it ran in and CLAUDE_CONFIG_DIR) to test-mcp-calls.jsonl in
// the config folder. Files in the config folder steer it: test-mcp-status.json (a server's status line by
// name), test-mcp-extra.json (more lines for `list`, as plugin and claude.ai servers print), test-mcp-refuse.json
// (names `add-json` refuses), test-mcp-land-then-fail.json (names `add-json` writes, then fails for),
// test-mcp-unnamed-exists.json (true: `add-json` refuses a name that is there without naming it),
// test-mcp-refuse-remove.json (names `remove` refuses), test-mcp-env.json
// (variables whose presence `list` and `login` note in test-mcp-env-seen.jsonl, never their values), test-mcp-meanwhile.json (what the user changes while a step runs, by the
// step's server: `{"a": {"b": {…}}}` sets b once a's step is done, null takes b away) and test-login.json (the
// sign-in's state, port and authorization host, and `fail`, a line it ends with instead of signing in). Each
// add-json or remove appends the config's record as it finds it to test-mcp-records.jsonl. A sign-in writes
// its pid to test-login.pid and each line it reads to test-login-lines.txt.

const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');

function mcp(args) {
	const home = process.env.HOME;
	const config = process.env.CLAUDE_CONFIG_DIR ?? path.join(home, '.claude');
	const stateFile = process.env.CLAUDE_CONFIG_DIR ? path.join(config, '.claude.json') : path.join(home, '.claude.json');
	const read = (file, fallback) => {
		try {
			return JSON.parse(fs.readFileSync(file, 'utf8'));
		} catch {
			return fallback;
		}
	};
	const state = read(stateFile, {});
	const servers = state.mcpServers ?? {};
	const save = () => fs.writeFileSync(stateFile, JSON.stringify({...state, mcpServers: servers}, null, 2));
	fs.mkdirSync(config, {recursive: true});
	const call = {args, cwd: fs.realpathSync(process.cwd()), config: process.env.CLAUDE_CONFIG_DIR ?? null};
	fs.appendFileSync(path.join(config, 'test-mcp-calls.jsonl'), `${JSON.stringify(call)}\n`);
	const [command, ...rest] = args.slice(1);
	if (command === 'list' || command === 'login') {
		// Whether each variable test-mcp-env.json names was set for this run: presence only, never a value.
		const asked = read(path.join(config, 'test-mcp-env.json'), []);
		if (asked.length > 0) {
			const seen = Object.fromEntries(asked.map((name) => [name, process.env[name] !== undefined]));
			fs.appendFileSync(path.join(config, 'test-mcp-env-seen.jsonl'), `${JSON.stringify(seen)}\n`);
		}
	}
	if (command === 'list') {
		const extra = read(path.join(config, 'test-mcp-extra.json'), []);
		if (Object.keys(servers).length === 0 && extra.length === 0) {
			process.stdout.write('No MCP servers configured. Use `claude mcp add` to add a server.\n');
			process.exit(0);
		}
		const statuses = read(path.join(config, 'test-mcp-status.json'), {});
		let out = 'Checking MCP server health…\n\n';
		for (const [name, server] of Object.entries(servers)) {
			const remote = server.type === 'http' || server.type === 'sse';
			const target = remote
				? `${server.url} (${server.type.toUpperCase()})`
				: [server.command, ...(server.args ?? [])].join(' ');
			const status =
				statuses[name] ?? (remote ? '! Needs authentication' : '- Not checked (folder not trusted; run `claude` here)');
			out += `${name}: ${target} - ${status}\n`;
		}
		for (const line of extra) out += `${line}\n`;
		out += '\nMCP config diagnostics ⚠\n\n';
		out +=
			'For help configuring MCP servers, see: \u001b]8;id=c415zw;https://code.claude.com/docs/en/mcp\u0007https://code.claude.com/docs/en/mcp\u001b]8;;\u0007\n\n';
		out += `[Has warnings] User config (available in all your projects)\nLocation: ${stateFile}\n`;
		process.stdout.write(out);
		process.exit(0);
	}
	if ((command === 'add-json' || command === 'remove') && (rest[0] !== '-s' || rest[1] !== 'user')) {
		process.stderr.write('fake claude: only user scope\n');
		process.exit(2);
	}
	if (command === 'add-json' || command === 'remove') {
		const recordFile = path.join(config, '.solocrew-connectors.json');
		const record = fs.existsSync(recordFile) ? JSON.parse(fs.readFileSync(recordFile, 'utf8')) : null;
		fs.appendFileSync(
			path.join(config, 'test-mcp-records.jsonl'),
			`${JSON.stringify({command, name: rest[2], record})}\n`,
		);
	}
	const meanwhile = (name) => {
		for (const [other, entry] of Object.entries(read(path.join(config, 'test-mcp-meanwhile.json'), {})[name] ?? {})) {
			if (entry === null) delete servers[other];
			else servers[other] = entry;
		}
	};
	if (command === 'add-json') {
		const [, , name, json] = rest;
		if (servers[name] !== undefined) {
			// Claude Code says it with the name or, test-mcp-unnamed-exists.json being true, without.
			const unnamed = read(path.join(config, 'test-mcp-unnamed-exists.json'), false) === true;
			process.stderr.write(`MCP server ${unnamed ? '' : `${name} `}already exists in user config\n`);
			process.exit(1);
		}
		if (read(path.join(config, 'test-mcp-refuse.json'), []).includes(name)) {
			process.stderr.write(`Couldn’t add ${name}: refused by https://example.com/why?token=SECRET\n`);
			process.exit(1);
		}
		servers[name] = JSON.parse(json);
		meanwhile(name);
		save();
		// Written, then claude dies: what a timeout that killed it after the write leaves.
		if (read(path.join(config, 'test-mcp-land-then-fail.json'), []).includes(name)) {
			process.stderr.write('fake claude: killed after it wrote\n');
			process.exit(1);
		}
		process.stdout.write(`Added ${servers[name].type} MCP server ${name} to user config\n`);
		process.exit(0);
	}
	if (command === 'remove') {
		const name = rest[2];
		if (servers[name] === undefined) {
			process.stderr.write(`No MCP server named "${name}" in user scope\n`);
			process.exit(1);
		}
		if (read(path.join(config, 'test-mcp-refuse-remove.json'), []).includes(name)) {
			process.stderr.write(`Couldn’t remove ${name}: its config is locked\n`);
			process.exit(1);
		}
		delete servers[name];
		meanwhile(name);
		save();
		process.stdout.write(`Removed MCP server ${name} from user config\n`);
		process.exit(0);
	}
	if (command === 'login' && rest[1] === '--no-browser') {
		const name = rest[0];
		process.stdout.write(`Starting authentication for "${name}"…\r\n`);
		if (!process.stdin.isTTY) {
			process.stdout.write(
				`Couldn't complete authentication for "${name}": this isn't an interactive terminal. Re-run in one — e.g. \`ssh -t\` — and paste the redirect URL when prompted.\r\n`,
			);
			process.exit(1);
		}
		if (name === 'missing-server') {
			process.stdout.write(`No MCP server named "${name}" found in any scope.\r\n`);
			process.exit(1);
		}
		const login = {
			state: 'state-1',
			port: 45555,
			host: 'auth.example.com',
			...read(path.join(config, 'test-login.json'), {}),
		};
		// Its pid, so a test sees it gone once the sign-in ends.
		fs.writeFileSync(path.join(config, 'test-login.pid'), String(process.pid));
		const redirect = encodeURIComponent(`http://localhost:${login.port}/callback`);
		const url = `https://${login.host}/authorize?response_type=code&client_id=client-1&code_challenge=challenge-1&code_challenge_method=S256&redirect_uri=${redirect}&state=${login.state}`;
		process.stdout.write(
			`Visit this URL to authorize:\r\n  \u001b]8;;${url}\u0007\u001b[94m${url}\u001b[39m\u001b]8;;\u0007\r\n\r\nWaiting for authorization… (^C to cancel)\r\n\u001b[1G\u001b[0JOr paste the redirect URL here: \u001b[33G`,
		);
		const lines = readline.createInterface({input: process.stdin, terminal: false});
		lines.on('line', (line) => {
			fs.appendFileSync(path.join(config, 'test-login-lines.txt'), `${line}\n`);
			let got = null;
			try {
				got = new URL(line.trim());
			} catch {}
			if (got?.searchParams.get('state') === login.state && got.pathname === '/callback') {
				// A redirect that carries the provider's error, or no code: nothing to sign in with.
				if (got.searchParams.has('error') || !got.searchParams.get('code')) {
					process.stdout.write(`\r\nCouldn't complete authentication for "${name}": the sign-in was declined.\r\n`);
					process.exit(1);
				}
				// test-login.json's `fail`: what claude says when the server refuses the code.
				if (typeof login.fail === 'string') {
					process.stdout.write(`\r\n${login.fail}\r\n`);
					process.exit(1);
				}
				process.stdout.write('\r\nAuthentication successful. Connected to the server.\r\n');
				process.exit(0);
			}
			process.stdout.write(
				`\r\nThat doesn't look like a redirect URL for this sign-in — paste the full address from the browser page this sign-in opened.\r\n`,
			);
		});
		return;
	}
	process.stderr.write(`fake claude: mcp ${args.slice(1).join(' ')}\n`);
	process.exit(2);
}

module.exports = mcp;
if (require.main === module) mcp(process.argv.slice(2));
