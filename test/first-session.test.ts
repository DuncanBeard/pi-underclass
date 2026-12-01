import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const piCli = fileURLToPath(new URL("../node_modules/@earendil-works/pi-coding-agent/dist/bundle/cli.js", import.meta.url));
const extension = fileURLToPath(new URL("../extensions/underclass.ts", import.meta.url));

test("Pi's first prompt uses the current API even with a stale saved model", async (t) => {
	const agentDir = await mkdtemp(join(tmpdir(), "pi-underclass-"));
	t.after(() => rm(agentDir, { recursive: true, force: true }));

	const requests: string[] = [];
	const server = createServer((req, res) => {
		const request = `${req.method} ${req.url}`;
		requests.push(request);
		req.resume();
		res.setHeader("Content-Type", "application/json");
		if (request === "GET /v1/models") {
			res.end(JSON.stringify({ data: [{ id: "auto", name: "Auto (Copilot)", owned_by: "underclass-copilot" }] }));
		} else {
			res.statusCode = req.method === "POST" ? 400 : 404;
			res.end(JSON.stringify({ error: { message: "stub response" } }));
		}
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => {
		server.close();
		server.closeAllConnections();
	});
	const address = server.address();
	assert.ok(address && typeof address !== "string");
	const url = `http://127.0.0.1:${address.port}`;

	await writeFile(join(agentDir, "models-store.json"), JSON.stringify({
		underclass: {
			checkedAt: Date.now(),
			models: [{
				id: "auto",
				name: "Auto (Copilot)",
				api: "openai-completions",
				provider: "underclass",
				baseUrl: `${url}/v1`,
				reasoning: false,
				input: ["text"],
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
				contextWindow: 128_000,
				maxTokens: 16_384,
			}],
		},
	}));

	const env = { ...process.env };
	delete env.PI_OFFLINE;
	const child = spawn(process.execPath, [piCli, "--no-session", "--no-extensions", "-e", extension, "--model", "underclass/auto", "-p", "hi"], {
		cwd: agentDir,
		env: {
			...env,
			PI_CODING_AGENT_DIR: agentDir,
			PI_SKIP_VERSION_CHECK: "1",
			PI_TELEMETRY: "0",
			UNDERCLASS_PROXY_KEY: "stub-key",
			UNDERCLASS_URL: url,
		},
		stdio: ["ignore", "ignore", "pipe"],
		timeout: 20_000,
		killSignal: "SIGKILL",
	});
	let stderr = "";
	child.stderr.setEncoding("utf8").on("data", (chunk) => {
		stderr += chunk;
	});
	const [, signal] = await once(child, "close");
	assert.equal(signal, null, `Pi was terminated: ${stderr}`);
	assert.equal(
		requests.find((request) => request.startsWith("POST ")),
		"POST /v1/responses",
		`Requests: ${requests.join(", ")}\n${stderr}`,
	);
});
