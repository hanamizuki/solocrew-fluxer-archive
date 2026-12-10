# Test fixtures

`discord-plugin-server.ts.txt` is an unmodified copy of `external_plugins/discord/server.ts`
(plugin version 0.0.6) from
[anthropics/claude-plugins-official](https://github.com/anthropics/claude-plugins-official)
at commit `668a0c6542d1da594f2d49ddab382198abbddbb2`, licensed under the Apache License 2.0
(`discord-plugin-LICENSE.txt`). `SoloCrewPluginPatch.test.ts` patches it.

`fake-claude-mcp.cjs` is the fork's own stand-in for Claude Code's `claude mcp`, written for the
connector tests (`SoloCrewConnectors.test.ts`, and the device tests in `SoloCrewRemote.test.ts`).
