# Agents Instructions

Guide for the Apple app in this folder. See [docs/apple.md](../docs/apple.md) for what it does and how to build it.

- It is a client of the same API as the web app and `pm`. When the web app or the CLI gains or changes a feature, port it here, or
  say in the PR why not. The API is the source of truth for what a screen shows.
- macOS first, targeting the latest OS. Keep AppKit in `PM/Mac/` (or behind `#if os(macOS)`) so iOS can be added.
- The look is Linear's: dense, quiet, hairline dividers, one accent. Use `Theme`, `Components` and the existing row, chip and
  header views rather than new styling.
- Models and `APIClient` are `nonisolated`; UI is main-actor by default. Models decode snake_case, leave out fields the app does not
  use, and make anything that might be absent optional.
- New Swift files in `PM/` and `PMTests/` are picked up automatically (synchronised folders); do not edit `project.pbxproj` for them.
- Run `make test` from `apple/` before declaring work done; `PM_LIVE_API=1 make test` also checks the models against the running stack.
- Never run `make install-mac` unasked: it replaces `/Applications/PM.app`.
