/**
 * underclass provider for Pi.
 *
 * Adds an `underclass` provider that talks to a running underclass proxy
 * (https://github.com/ghuntley/underclass), for example the Docker image on
 * http://127.0.0.1:8080.
 *
 *   /login underclass       asks for the URL and proxy key, checks them, stores them in auth.json
 *   UNDERCLASS_PROXY_KEY    used when nothing is stored (UNDERCLASS_URL overrides the URL)
 *
 * Models come from the proxy's live `/v1/models` catalog. Claude Code models are skipped:
 * underclass serves them only to the official Claude Code client. Each remaining model takes
 * its wire API, reasoning support, input modalities, and thinking map from Pi's GitHub Copilot /
 * ChatGPT Codex entry with the same ID (Pi's live catalog first, then the bundled one), because
 * underclass forwards request bodies to those upstreams unchanged. Limits come from underclass.
 */

import {
	type Api,
	type ApiKeyCredential,
	createProvider,
	type Model,
	openAICompletionsApi,
	openAIResponsesApi,
} from "@earendil-works/pi-ai/compat";
import { type BuiltinProvider, getBuiltinModels } from "@earendil-works/pi-ai/providers/all";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

const PROVIDER_ID = "underclass";
const DEFAULT_URL = "http://127.0.0.1:8080";
const ZERO_COST = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

interface CatalogEntry {
	id: string;
	name?: string;
	context_window?: number;
	max_input_tokens?: number;
	max_output_tokens?: number;
	owned_by?: string;
}

/** Origin without trailing slashes or `/v1`, so `http://host:8080/v1/` and `http://host:8080` match. */
function normalizeUrl(raw: string | undefined): string {
	const trimmed = (raw ?? "").trim().replace(/\/+$/, "").replace(/\/v1$/, "");
	return trimmed || DEFAULT_URL;
}

function endpoint(credential: ApiKeyCredential | undefined): { url: string; key: string | undefined } {
	return {
		url: normalizeUrl(credential?.env?.UNDERCLASS_URL ?? process.env.UNDERCLASS_URL),
		key: credential?.key || process.env.UNDERCLASS_PROXY_KEY || undefined,
	};
}

async function fetchCatalog(url: string, key: string, signal?: AbortSignal): Promise<CatalogEntry[]> {
	let response: Response;
	try {
		response = await fetch(`${url}/v1/models`, { headers: { Authorization: `Bearer ${key}` }, signal });
	} catch (error) {
		if (signal?.aborted) throw error;
		throw new Error(`Cannot reach underclass at ${url}. Is the server or container running?`);
	}
	if (response.status === 401) throw new Error(`underclass at ${url} rejected the proxy key`);
	if (!response.ok) throw new Error(`underclass at ${url} answered /v1/models with HTTP ${response.status}`);
	const body = (await response.json()) as { data?: CatalogEntry[] };
	return Array.isArray(body.data) ? body.data : [];
}

/** Claude Code models are served only to the official Claude Code client, over the Anthropic surface. */
function isUsable(entry: CatalogEntry): boolean {
	return entry.owned_by !== "underclass-claude";
}

/** Pi's model registry, captured at session start so templates include Pi's live catalog. */
let registry: { find(provider: string, id: string): Model<Api> | undefined } | undefined;

function lookup(provider: BuiltinProvider, id: string): Model<Api> | undefined {
	return registry?.find(provider, id) ?? (getBuiltinModels(provider).find((model) => model.id === id) as Model<Api> | undefined);
}

/** Pi's entry for the same model on the upstream underclass routes it to. */
function template(entry: CatalogEntry): Model<Api> | undefined {
	const providers: BuiltinProvider[] =
		entry.owned_by === "underclass-copilot" ? ["github-copilot"] : ["openai-codex", "github-copilot", "openai"];
	// Exact ID first, then the base model of a serving variant such as `gpt-5.6-sol-fast`.
	for (let id = entry.id; ; id = id.slice(0, id.lastIndexOf("-"))) {
		for (const provider of providers) {
			const match = lookup(provider, id);
			if (match) return match;
		}
		if (id.lastIndexOf("-") <= 0) return undefined;
	}
}

const RESPONSES_FAMILY = new Set<string>(["openai-responses", "openai-codex-responses"]);
// Copilot accepts these reasoning efforts on `auto` via Responses.
const COPILOT_AUTO_THINKING_LEVEL_MAP = {
	minimal: null,
	low: "low",
	medium: "medium",
	high: "high",
	xhigh: "xhigh",
	max: "max",
} satisfies Model<Api>["thinkingLevelMap"];

export function toModel(entry: CatalogEntry, url: string): Model<Api> {
	const base = template(entry);
	const isCodex = entry.owned_by === "underclass-codex";
	// Copilot's `auto` session can pick a model Copilot serves only on Responses (mai-code-2-flash, checked live).
	const isCopilotAuto = entry.owned_by === "underclass-copilot" && entry.id === "auto";
	// underclass routes Codex traffic to the Responses-only ChatGPT backend. Copilot Claude models
	// would use Anthropic Messages, which underclass does not serve for Copilot, so they fall back to
	// Copilot's Chat Completions; so do older Copilot models Pi does not know.
	const api = isCodex || isCopilotAuto || (base && RESPONSES_FAMILY.has(base.api)) ? "openai-responses" : "openai-completions";
	const sameFamily = base !== undefined && (api === "openai-responses" ? RESPONSES_FAMILY.has(base.api) : base.api === api);
	// Reasoning parameters differ between APIs, so keep the template's thinking only on the same API.
	// Copilot's Chat Completions accepts `reasoning_effort` low..max for Claude models whose Anthropic
	// entry has a thinking map (checked live), and rejects it for the rest (e.g. claude-haiku-4.5).
	const claudeEffort = !sameFamily && base?.api === "anthropic-messages" && base.reasoning && base.thinkingLevelMap !== undefined;
	const reasoning = isCopilotAuto || (sameFamily ? base.reasoning : claudeEffort || isCodex);
	const thinkingLevelMap = isCopilotAuto
		? COPILOT_AUTO_THINKING_LEVEL_MAP
		: sameFamily
			? base.thinkingLevelMap
			: claudeEffort
				? // Drop the Anthropic `off: null`: with `off` unmapped, thinking off sends no `reasoning_effort`,
					// which Copilot accepts, instead of being clamped up to `low`.
					(({ off: _off, ...levels }) => ({ minimal: "low", ...levels }))(base.thinkingLevelMap ?? {})
				: undefined;
	const compat =
		api === "openai-completions"
			? {
					...(sameFamily ? base.compat : {}),
					supportsStore: false,
					// underclass keeps a session on one subscription by its prompt_cache_key.
					promptCacheKeyMode: "enabled",
				}
			: sameFamily
				? base.compat
				: undefined;
	const limits = [entry.context_window, entry.max_input_tokens].filter((n): n is number => typeof n === "number" && n > 0);
	return {
		id: entry.id,
		name: entry.name || entry.id,
		api,
		provider: PROVIDER_ID,
		baseUrl: `${url}/v1`,
		reasoning,
		thinkingLevelMap: reasoning ? thinkingLevelMap : undefined,
		input: base?.input ?? ["text"],
		cost: ZERO_COST,
		// The input limit is what underclass and its upstreams enforce; the larger figure includes output.
		contextWindow: limits.length > 0 ? Math.min(...limits) : (base?.contextWindow ?? 128000),
		maxTokens: entry.max_output_tokens || base?.maxTokens || 16384,
		compat,
	} as Model<Api>;
}

export default function (pi: ExtensionAPI) {
	// Pi refreshes dynamic catalogs itself only in interactive mode, so refresh once per session.
	pi.on("session_start", async (_event, ctx) => {
		registry = ctx.modelRegistry;
		if (process.env.PI_OFFLINE) return;
		const refreshed = ctx.modelRegistry
			.refresh({ providers: [PROVIDER_ID], signal: AbortSignal.timeout(10_000) })
			.catch(() => undefined);
		// Pi selects the session model from disk; refreshing the registry doesn't replace it.
		const stored = ctx.model;
		if (stored?.provider !== PROVIDER_ID) return;
		await refreshed;
		const current = ctx.modelRegistry.find(PROVIDER_ID, stored.id);
		if (!current || ctx.model !== stored || JSON.stringify(current) === JSON.stringify(stored)) return;
		// setModel reapplies Pi's default thinking level, so preserve the session's level.
		const thinkingLevel = pi.getThinkingLevel();
		if (await pi.setModel(current)) pi.setThinkingLevel(thinkingLevel);
	});
	pi.registerProvider(
		createProvider({
			id: PROVIDER_ID,
			name: "underclass",
			baseUrl: `${DEFAULT_URL}/v1`,
			auth: {
				apiKey: {
					name: "underclass proxy key",
					async login(interaction) {
						const url = normalizeUrl(
							await interaction.prompt({
								type: "text",
								message: `underclass URL (Enter for ${DEFAULT_URL})`,
								placeholder: DEFAULT_URL,
							}),
						);
						const key = (
							await interaction.prompt({
								type: "secret",
								message: "underclass proxy key (UNDERCLASS_PROXY_KEY)",
							})
						).trim();
						if (!key) throw new Error("No proxy key entered");
						interaction.notify({ type: "progress", message: `Checking ${url}` });
						const catalog = await fetchCatalog(url, key, interaction.signal);
						const usable = catalog.filter(isUsable).length;
						interaction.notify({ type: "info", message: `underclass at ${url} offers ${usable} models to Pi` });
						return { type: "api_key", key, env: { UNDERCLASS_URL: url } };
					},
					async resolve({ ctx, credential }) {
						const key = credential?.key || (await ctx.env("UNDERCLASS_PROXY_KEY"));
						if (!key) return undefined;
						const url = normalizeUrl(credential?.env?.UNDERCLASS_URL ?? (await ctx.env("UNDERCLASS_URL")));
						return {
							auth: { apiKey: key, baseUrl: `${url}/v1` },
							// Pi passes only the key and this env to fetchModels, so the URL must travel here.
							env: { UNDERCLASS_URL: url },
							source: credential?.key ? "stored proxy key" : "UNDERCLASS_PROXY_KEY",
						};
					},
				},
			},
			models: [],
			async fetchModels({ credential, signal }) {
				const { url, key } = endpoint(credential?.type === "api_key" ? credential : undefined);
				if (!key) return [];
				const catalog = await fetchCatalog(url, key, signal);
				return catalog.filter(isUsable).map((entry) => toModel(entry, url));
			},
			api: {
				"openai-responses": openAIResponsesApi(),
				"openai-completions": openAICompletionsApi(),
			},
		}),
	);
}
