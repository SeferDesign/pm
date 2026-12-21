## Approach
- Think before acting. Read existing files before writing code.
- Be concise in output but thorough in reasoning.
- Prefer editing over rewriting whole files.
- Do not re-read files you have already read.
- Test your code before declaring done.
- No sycophantic openers or closing fluff.
- Keep solutions simple and direct. No over-engineering.
- If unsure: say so. Never guess or invent file paths.
- User instructions always override this file.

## Efficiency
- Read before writing. Understand the problem before coding.
- No redundant file reads. Read each file once.
- One focused coding pass. Avoid write-delete-rewrite cycles.
- Test once, fix if needed, verify once. No unnecessary iterations.
- Aim for about 50 tool calls on a typical task. This is a guide, not a cap: multi-file work (a schema migration plus UI, a refactor) legitimately needs more, so spend what the task needs and avoid wasted calls rather than cutting corners to fit.

## Keep every client in step
- When a feature is added or changed, apply it to every client that exposes it: the web app and the Apple app in `apple/` (Mac, iPhone and iPad), plus their docs. If a client can't or shouldn't get it, say which one and why in the PR. The `pm` CLI is the exception: see the next section.

## The CLI is thin
- The `pm` CLI is not a full client. It is a conduit for `pm agent` (which runs launches, notes and usage on this Mac) and a quick way to see and change tasks, clients and projects, for people and for AI agents. Don't add a CLI command or flag for a new feature by default: skip it, and say in the PR that the CLI is skipped on purpose.
- It keeps: sign-in and config, `status`, `agent`, listing/showing/searching tasks, clients and projects, quick CRUD on them (make, edit, start, finish, drop, delete), and the notes commands that serve the agent's sync.
- It does not get: planning, anything calendar related, connecting or configuring sources and accounts (webhooks, Linear ties, onboarding), notifications, usage and reports, or working on a task (starting an agent, opening a terminal or the editor, prompts, pull request follow-ups). Those live in the web and Apple apps.
- `main_tests.rs` (`the_command_line_keeps_to_core_commands`) lists every command, so adding one is a deliberate edit there. Change `docs/cli.md` with it.

## Cloud and accounts
- Nothing specific to the owner (names, emails, domains, AWS account or zone ids, the GitHub repo, Biz or Tailscale addresses, branding) goes in tracked files: it comes from `.env` (documented in `.env.sample`), the cloud secrets, or GitHub variables. Tests and docs use `example.com` and made-up names. Bundle and launchd identifiers (`com.seferdesign.*`) are the one exception.
- pm has users (`api/src/routing/auth.js`, same design as Biz) and every `/v1` route needs a signed-in user or a credential. A new route needs no extra work, but a new *public* route must be added to `publicPosts` in `api/src/app.js` on purpose.
- Infrastructure is `cdk/` (a port of Biz's), deployed by `.github/workflows/deploy.yml` on every push to `main`; `npm run cloud -- <command>` operates it (see `docs/operations.md`). Don't deploy from here unasked: it needs AWS credentials and changes production.
- Anything that reads from this Mac (repos, T3, the `~/.pm/notes` copies of your notes) goes through `pm agent`, never the server. Notes live in pm; the agent syncs them (`api/src/pm-notes.js`, `cli/src/pm_notes.rs`).
- Production needs a secret for anything new that is not in `cdk/host/deploy.sh`'s list (and `docs/operations.md`).

## Brand and style
- pm's look is Sefer Design Co.'s, taken from the brand package, never copied: `@seferdesign/brand` on the web (`web/app/globals.css` imports `css/pm`, `tailwind` and the page shell, `@seferdesign/ui/shell`: `page-heading`, `record-form`, `task-row` and the rest; add pm-only classes beside it, never a copy of a shared one). The basic components (`Button`, `Badge`, `Alert`, `Card`, `Empty`, `Table`, `Tabs`, `Input`, `Textarea`, `Kbd`, `Skeleton`, `Spinner`, `Toaster`, `PageHeading`) come from `@seferdesign/ui`; `web/components/ui/` keeps only what the package lacks (`dialog`, `sheet`, `sidebar`), and a variant an app needs is added to the package, not here and `SeferBrand` on Apple (`Theme` in `apple/PM/UI/Theme.swift` only names `BrandTheme.pm`, `BrandFont` and `BrandLayout`).
- Follow the guidelines in `node_modules/@seferdesign/brand/guidelines/` (or https://github.com/SeferDesign/brand/tree/main/guidelines). Take colors, type, radius and motion from the package (roles such as `bg-muted`, `var(--primary)`, `Theme.secondary`), never a literal value, and icons from Lucide.
- `npm run lint` enforces it: the `brandLiterals` ESLint block (no color value in web code) and `brand literals web|apple` (counts color values and non-Lucide icons; `apple/.brand-literals.json` is a baseline that only goes down, never raise it). A color that is data (a client's color) says so on its line: `// eslint-disable-next-line brand/no-color-literals -- why` on the web, `brand-allow` in a comment on Apple.
- A value the package lacks (a role, a size, a motion) is added to the tokens in the brand repo and released, not to pm. Raise it in the PR.
- Where this file and the guidelines disagree, this file wins for pm; say so in the PR so the guideline can change.

## Wording
- In anything the user reads (web, CLI, Mac app, docs, API messages), say "AI", not "Claude". Name Claude only where the specific system matters: connecting or setting it up (the Claude subscription, `claude -p`, Claude Code on PATH), model names, and T3 provider names. Code identifiers and API fields (`use_claude`, `source: 'claude'`) keep their names.

## Descriptions from other systems
- Show a task's description (the `body` pulled from GitHub, ClickUp, Linear or a note) as Markdown: web `components/Markdown.js`, Mac `MarkdownView`. Never render raw HTML from it. The CLI prints the source text, which reads fine in a terminal.

## Dropdowns and colors
- Don't add a plain `<select>` or `Picker` where the options have something to show: a source (GitHub, ClickUp, Linear logo), a client's color, an account's avatar, an icon. Use `RichSelect` (web, `@seferdesign/ui`; `FilterSelect` inside a GET form) and `RichMenuPicker` (Apple, `SeferUI`), with `BrandIcon` / `SourceLogo` for sources. A plain select is fine when there is nothing to add (a number of days).
- Every item of a menu (a dropdown, a right-click or context menu) has an icon: Lucide's on the web (`<Icon />` inside the item), `Button("Title", icon: "name")` in the Apple app, with `.menuIcons()` on the menu's content (a macOS menu shows only titles without it) and `Label("Open in X", source:)` for a source's own logo. Keep the two in step.
- Group a menu's items by what they do, and let the wrapper draw the lines: `DropdownMenuGroups` on the web (`@seferdesign/ui`), one `Section` per group in the Apple app. Both skip an empty group and never double a divider, so the two stay in step. Don't place `DropdownMenuSeparator` or `Divider()` by hand to split groups.
- Any color field uses `ColorPicker` (`@seferdesign/ui`): swatches, none, any color and a hex field. Never a bare text box for a color.

## Filter bars
- A page's filters are one `FilterBar` (web `web/components/FilterBar.js`, `@seferdesign/ui`'s with Next's `Link`, a GET form that keeps its choices in the address; Apple `FilterBar` from `SeferUI`): Select at the left, then the search box and the filters, each only its icon until something is chosen (`FilterSelect`, `RichMenuPicker` with `collapsedAt`), then Filter and Clear. Don't build a page's own row of filters; a control that acts at once (Needs Me's email menu) goes in the bar's `end` slot.

## Accessibility
- `npm run lint` checks the web markup with `jsx-a11y`: every control has a name (icon-only buttons need `aria-label`), every input a label (wrap it in a `<label>`, or add a `controlComponents` entry to the `a11y()` call in `eslint.config.js` for a new field component; the rules are the shared block of `@seferdesign/ui/eslint`), and anything clickable can be reached and used with the keyboard. Fix a finding rather than disabling it.
- Motion respects `prefers-reduced-motion` (`web/app/globals.css`); don't add animation that needs to move to be understood. The Apple app gets the same from SwiftUI: give icon-only buttons an `.accessibilityLabel`.

## The launcher
- Consider the launcher (`apple/PM/UI/LauncherView.swift`: the ⌃⌥Space window on the Mac, a sheet on iPhone and iPad) in every new feature. Ask whether it deserves a command (an action people will want without opening a page), a search result, or a line in its empty state (something that needs attention now, such as *Up next* or *Needs you*), and add it, or say in the PR why not.
- Keep it fast: build lines from what `AppSession` already keeps fresh rather than asking the server again, read anything new together with what is already read, and never block the first frame on the network. `docs/apple.md` lists what it shows.

## Installing what you change
- After changing anything in `cli/` (including what `pm agent` runs), install it yourself: `npm run cli:install`, then `pm agent install` so the background agent runs the new binary. Don't ask me to. Check with `pm --help` or the new command.
- After changing `api/` or `web/`, run `npm run restart` (the stack serves built code) and check the page or endpoint responds.
- The Mac app is the exception: `make install-mac` replaces `/Applications/PM.app`, so only run it when I ask (`apple/AGENTS.md`).

## Show your work
- When I ask for a new feature or a change to how something looks, send me a screenshot of it working (at phone width too if the screen has a compact layout), not just a description.
- When a new feature is ready for review, include one or more screenshots in your response automatically, without waiting to be asked. Show only as many as I need to judge the work (usually one per distinct layout or state); don't pad with extras unless I ask for something specific.
- Take screenshots from the local stack, which runs on made-up demo data (`api/src/demo-data.js`, see the README): nothing private is in it, and it can't change anything at a source. Don't connect real accounts to it to get a screenshot; add what a screen needs to the demo data instead.
- Don't commit screenshots to this repo (no `docs/screenshots/`) and don't embed them in pull request descriptions. Show them in the reply only; keep the files in the scratchpad.

## What you need from me
- End every turn where you're blocked on me, or where the next step needs me, with a short
"**What I need from you**" section. Numbered, one concrete action per item: exactly what to do, where (which site, app, file or person), and what to send back. e.g. "Log into CommBank NetBank and export Jan to Jun 2026 as CSV, then drop it in 'inbox/'", not "I need the bank data'.
- If there are several, put the quickest or most blocking one first, and say what you'll get on with in the meantime.
- Never bury a request for me in the middle of a long update.
