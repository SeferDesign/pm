# Agents Instructions

Guide for the Apple app in this folder. See [docs/apple.md](../docs/apple.md) for what it does and how to build it.

- It is a client of the same API as the web app and `pm`. When the web app or the CLI gains or changes a feature, port it here, or
  say in the PR why not. The API is the source of truth for what a screen shows.
- One target for the Mac, iPhone and iPad, targeting the latest OS. Keep AppKit in `PM/Mac/` (or behind `#if os(macOS)`) and UIKit
  behind `#if !os(macOS)`; platform differences go in `PM/Core/Platform.swift`. A change to a screen has to work on a 390 pt wide
  phone as well as a Mac window (rows wrap rather than truncate, controls go under the title).
- Nothing about the owner goes in the project: the team id and the default server live in the git-ignored `PM/LocalSigning.xcconfig`.
- The look is Linear's: dense, quiet, hairline dividers, one accent. Use `Theme`, `Components` and the existing row, chip and
  header views rather than new styling. A line between two parts of a page is `Hairline()`, never `Divider()` (which paints the system's separator as well and comes out about twice as dark as the card and chip borders); a menu's own `Divider()` is fine.
- Icons are Lucide's, as on the web: `Lucide("name")` or `Label("Title", icon: "name")` (`PM/UI/Icon.swift`), never an SF Symbol. A new
  icon goes in the list in `scripts/lucide.py`, which you run from `apple/` to rebuild the asset catalog.
- Accessibility: an icon-only button gets an `.accessibilityLabel`, a custom control that is not a `Button` or `Toggle` says what it is with `.accessibilityAddTraits`, and information is never carried by color alone (pair it with an icon or text). Motion respects `accessibilityReduceMotion`. The web side is checked by `jsx-a11y` in `npm run lint`; see the root `AGENTS.md`.
- A list that drops down from a control uses `RichMenuPicker`, which on the Mac is `RichDropdown`, not the system popover: its corner radius is a row's plus the gap around the rows (`DropdownShape`), so the panel and the highlight inside it are concentric. Another floating list takes its corners the same way (the launcher's 14 is 7 + 6).
- A color field uses `ColorField` (swatches, none, any color, a hex field), never a bare text box.
- Models and `APIClient` are `nonisolated`; UI is main-actor by default. Models decode snake_case, leave out fields the app does not
  use, and make anything that might be absent optional.
- New Swift files in `PM/` and `PMTests/` are picked up automatically (synchronised folders); do not edit `project.pbxproj` for them.
- CI runs `make test` on a macOS runner (job `apple`) when `apple/` or `contracts/` change, and nothing else of this folder: `make test-ios` and `PM_LIVE_API=1` are yours. After `npm run contracts:update`, `make test-contracts` is the quick check that the models still decode them.
- Run `make test` and `make test-ios` (needs `SIMULATOR_ID` in `apple/.env`) from `apple/` before declaring work done; `PM_LIVE_API=1 make test` also checks the models against the running stack.
- Never run `make install-mac` or `make install-iphone` unasked: they replace the installed app. `make install-simulator` is fine.
- The launcher (`PM/UI/LauncherView.swift`) is part of every new feature: add a command, a result or an empty-state line for it, or say in the PR why not (see the root `AGENTS.md`). Keep it quick: lines come from `AppSession`'s data, not new requests on each showing.
- On the Mac a page's own controls (view switches, filters, New …, Edit, Delete) go in the window's toolbar (`.toolbar { … }` on the page), not its title row; the iPhone and iPad keep them in `PageTitle` (`#if !os(macOS)`). A plan's own buttons (Approve & book, Save, Undo, Re-run, Unbook, Discard) are the exception: on the Mac they sit right-aligned in the plan's title row, beside "Plan" and the day (`PlanBody`'s `top`), not in the toolbar; the iPhone and iPad keep them in the plan's header. An action on other content (Record meeting on the Meeting form) stays beside that content. The Mac has one window: `Window`, not `WindowGroup`, so a `seferpm://` link never opens a second. See docs/apple.md.
- Mac toolbar controls (the page's own, centred in `.principal`) are done one way, as Upcoming's, Plan's and Today's are: attach `.macTrailingToolbar()` before the page's `.toolbar` and add the page to the `centered` list in `RootView` (`newTaskToolbar(centered:)`), or Search and New task land in the wrong place. A segmented `Picker` takes its natural width, `.fixedSize()`, never `.frame(width:)` (a fixed width leaves slack in the capsule). Related controls that are not segmented (menus, icon toggles) go in a `ControlGroup`, one capsule with hairlines between the parts, like `StepControl`; a bare control group in `.principal` merges into one lump, and `ToolbarSpacer(.fixed)` there spreads the capsules far apart. A filter box is `SearchField` in a row under the title (Projects, Notes, Tasks), not the system's `.searchable` in the toolbar (it lands after Search and New task and reads as a second Search).
