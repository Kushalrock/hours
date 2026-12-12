# Contributing to Hours

Start with the [local development setup](README.md#run-locally). Use a separate account and database for testing. The integration suite creates temporary users and records.

For a bug, include the Hours version or commit, platform, steps to reproduce, expected behavior, and actual behavior. For a feature, describe the task you want to accomplish and where it belongs in the daily workflow. Use fictional tasks and calendar entries in examples.

## Working on a change

1. Create a branch from the current main branch. Keep domain rules in `packages/shared` when multiple clients need the same behavior.
2. Exercise the affected screen or API. For a sync change, also check an existing account and a second client. For an MCP change, check read-only access and proposals separately.
3. Run the checks below from the repository root with the development PostgreSQL database running.
4. For a user-visible change, add a short entry under **Unreleased** in the [changelog](CHANGELOG.md).
5. Open a pull request describing the behavior before and after, the checks you ran, and any database or configuration changes. Include a screenshot for visible changes.

```sh
bun run typecheck
bun test packages/shared apps/server
bun run build:web
```

Server integration tests can skip when PostgreSQL is unavailable. For desktop or Android changes, use the platform's [desktop](apps/desktop/README.md) or [Android](apps/android/README.md) build instructions.

Follow the [Code of Conduct](CODE_OF_CONDUCT.md). Report suspected vulnerabilities through the [security policy](SECURITY.md). Contributions are accepted under the repository's [GPLv3 license](LICENSE).
