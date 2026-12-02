# pi-underclass

A [Pi](https://pi.dev) provider for a running [underclass](https://github.com/ghuntley/underclass) proxy, which pools ChatGPT/Codex and GitHub Copilot subscriptions behind one OpenAI-compatible endpoint.

## Install

```sh
pi install npm:@duncanbeard/pi-underclass
```

Or straight from GitHub: `pi install git:github.com/DuncanBeard/pi-underclass`.

Then, in Pi:

1. `/login underclass`. Press Enter for `http://127.0.0.1:8080` (or type your server's URL), then paste the proxy key (`UNDERCLASS_PROXY_KEY`). The key is checked against the server before it is saved.
2. `/model` and pick an `underclass/...` model.

Instead of logging in, you can set `UNDERCLASS_PROXY_KEY` and optionally `UNDERCLASS_URL` in the environment that starts Pi.

## What it does

- **Live model list** from underclass's `/v1/models`, refreshed at session start unless Pi is offline. If the session starts with an underclass model, Pi waits for the refresh so the first prompt can use the updated model definition. Claude Code models are skipped: underclass serves them only to the official Claude Code client.
- **Per-model settings** (API, reasoning, image input, thinking levels) come from Pi's own GitHub Copilot or ChatGPT Codex entry for the same model ID, falling back to the base model for serving variants such as `gpt-5.6-sol-fast`. Context and output limits come from underclass.
- **Responses API** for Codex, Copilot GPT models, and Copilot's `auto`; **Chat Completions** for Copilot's Claude and older GPT models. Copilot's `auto` offers thinking levels from `low` to `max`.
- **Thinking levels** for Copilot's Claude models map to Copilot's `reasoning_effort` (`low`…`max`). Thinking off sends no effort. Models Copilot rejects an effort for, such as `claude-haiku-4.5`, have thinking disabled. Copilot does not return Claude's reasoning text, so no thinking block is shown.
- **Session stickiness:** every request carries Pi's session ID as `prompt_cache_key`, which underclass uses to keep a session on one subscription.

## Limitations

- underclass lists its default Codex catalog even with no Codex account in the pool; picking one of those models then fails with "no accounts".
- Costs show as zero: usage is billed to the pooled subscriptions.

## Development

With Node.js 22.19 or later (with native TypeScript stripping), run `npm ci` to install dependencies, `npm run typecheck` to check types, and `npm test` to verify model mappings against Pi's built-in catalog. `npm test` also runs Pi against a stub proxy with a stale catalog, once per way to set the proxy URL (`/login underclass` and `UNDERCLASS_URL`), and checks that the first prompt uses models refreshed from that URL. No running proxy is needed for these checks.

## Releasing

The package is published to the public npm registry as `@duncanbeard/pi-underclass`. `publishConfig` in `package.json` pins the registry and public access, so these commands work even when your npm config points at a private feed.

1. Bump `version` in `package.json` and add a matching `## [x.y.z]` entry to `CHANGELOG.md`. Pi shows new changelog entries to users after they update.
2. Check what will be published (only `extensions/`, `README.md`, `CHANGELOG.md`, and `LICENSE`):

   ```sh
   npm pack --dry-run
   ```

3. Log in once per machine, then publish:

   ```sh
   npm login --registry https://registry.npmjs.org/
   npm publish
   ```

4. Tag and push the release so the git source matches:

   ```sh
   git tag vX.Y.Z
   git push origin main --tags
   ```

Users pick up the release with `pi update --extensions`.
