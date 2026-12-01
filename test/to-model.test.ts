import assert from "node:assert/strict";
import { test } from "node:test";
import { getBuiltinModel } from "@earendil-works/pi-ai/providers/all";
import { toModel } from "../extensions/underclass.ts";

type Entry = Parameters<typeof toModel>[0];
type Model = ReturnType<typeof toModel>;
type Mapping = Pick<Model, "api" | "reasoning" | "thinkingLevelMap" | "compat" | "input" | "contextWindow" | "maxTokens">;

function inherited({ reasoning, thinkingLevelMap, compat, input, contextWindow, maxTokens }: Model) {
	return { reasoning, thinkingLevelMap, compat, input, contextWindow, maxTokens };
}

const completionsCompat = { supportsStore: false, promptCacheKeyMode: "enabled" } as const;
const unknownCopilot: Mapping = {
	api: "openai-completions",
	reasoning: false,
	thinkingLevelMap: undefined,
	compat: completionsCompat,
	input: ["text"],
	contextWindow: 128_000,
	maxTokens: 16_384,
};

const codexSol = getBuiltinModel("openai-codex", "gpt-5.6-sol");
const copilotSol = getBuiltinModel("github-copilot", "gpt-5.6-sol");
const fable = getBuiltinModel("github-copilot", "claude-fable-5");
const haiku = getBuiltinModel("github-copilot", "claude-haiku-4.5");
const copilotResponses: Mapping = { ...inherited(copilotSol), api: "openai-responses" };

const cases: { name: string; entry: Entry; expected: Mapping }[] = [
	{
		name: "Codex uses Responses and inherits the Codex catalog settings",
		entry: { id: "gpt-5.6-sol", owned_by: "underclass-codex" },
		expected: { ...inherited(codexSol), api: "openai-responses" },
	},
	{
		name: "Codex still uses Responses with reasoning for an unknown model",
		entry: { id: "unknown-model", owned_by: "underclass-codex" },
		expected: { ...unknownCopilot, api: "openai-responses", reasoning: true, compat: undefined },
	},
	{
		name: "Copilot auto uses Responses and offers low through max reasoning",
		entry: { id: "auto", owned_by: "underclass-copilot" },
		expected: {
			...unknownCopilot,
			api: "openai-responses",
			reasoning: true,
			thinkingLevelMap: { minimal: null, low: "low", medium: "medium", high: "high", xhigh: "xhigh", max: "max" },
			compat: undefined,
		},
	},
	{
		name: "Copilot Claude maps thinking to Chat Completions effort without an off mapping",
		entry: { id: "claude-fable-5", owned_by: "underclass-copilot" },
		expected: {
			...inherited(fable),
			api: "openai-completions",
			reasoning: true,
			thinkingLevelMap: { minimal: "low", xhigh: "xhigh", max: "max" },
			compat: completionsCompat,
		},
	},
	{
		name: "Copilot Haiku uses Chat Completions without reasoning",
		entry: { id: "claude-haiku-4.5", owned_by: "underclass-copilot" },
		expected: {
			...inherited(haiku),
			api: "openai-completions",
			reasoning: false,
			thinkingLevelMap: undefined,
			compat: completionsCompat,
		},
	},
	{
		name: "Copilot GPT inherits reasoning and compatibility from its Responses template",
		entry: { id: "gpt-5.6-sol", owned_by: "underclass-copilot" },
		expected: copilotResponses,
	},
	{
		name: "an unknown Copilot model defaults to Chat Completions",
		entry: { id: "unknown-model", owned_by: "underclass-copilot" },
		expected: unknownCopilot,
	},
	{
		name: "a Copilot serving variant inherits its base model's settings",
		entry: { id: "gpt-5.6-sol-fast", owned_by: "underclass-copilot" },
		expected: copilotResponses,
	},
	{
		name: "limits use max_input_tokens when it is smaller and honor max_output_tokens",
		entry: {
			id: "gpt-5.6-sol",
			name: "GPT Sol",
			owned_by: "underclass-copilot",
			context_window: 200_000,
			max_input_tokens: 180_000,
			max_output_tokens: 20_000,
		},
		expected: { ...copilotResponses, contextWindow: 180_000, maxTokens: 20_000 },
	},
	{
		name: "limits use context_window when it is smaller than max_input_tokens",
		entry: { id: "gpt-5.6-sol", owned_by: "underclass-copilot", context_window: 180_000, max_input_tokens: 200_000 },
		expected: { ...copilotResponses, contextWindow: 180_000 },
	},
];

for (const { name, entry, expected } of cases) {
	test(name, () => {
		assert.deepStrictEqual(toModel(entry, "http://127.0.0.1:8080"), {
			id: entry.id,
			name: entry.name ?? entry.id,
			provider: "underclass",
			baseUrl: "http://127.0.0.1:8080/v1",
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
			...expected,
		});
	});
}
