# Changelog

## Unreleased

- The model list refreshes from the URL saved by `/login underclass`, such as `http://127.0.0.1:8081`. It used to refresh from `http://127.0.0.1:8080` unless `UNDERCLASS_URL` was set.
- The first session after an update uses the refreshed underclass model mapping instead of a stale saved one. This fixes Copilot `auto` still using Chat Completions on the first run.
- Copilot's `auto` offers thinking levels from `low` to `max`.
- Copilot's `auto` model uses the Responses API. On Chat Completions, Copilot answered 400 `no_available_model_endpoints` for its pick, `mai-code-2-flash`.

## [0.1.0] - 2026-11-30

- First release: `/login underclass`, live model catalog, Copilot Claude thinking levels.
