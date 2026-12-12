//! `pm`: every client project and task in one place, from the terminal. It talks to the pm API (the local Docker stack
//! by default) and starts work on this Mac. Run `pm --help`, or see docs/cli.md.

mod agent;
mod api;
mod clock;
mod config;
#[cfg(test)]
mod contract_tests;
mod launch;
mod notes;
mod pm_notes;
mod oauth;
mod out;

use std::path::Path;

use anyhow::{Context, Result};
use clap::{Args, Parser, Subcommand};
use serde_json::{Value, json};

use crate::api::{Api, encode, query};
use crate::config::Config;
use crate::launch::Action;
use crate::out::{Out, coded};

const VERSION: &str = env!("PM_VERSION");

#[derive(Parser)]
#[command(name = "pm", version = VERSION, about = "Every client project and task in one place, and a launchpad for the work", arg_required_else_help = true)]
struct Cli {
    /// Print one JSON object instead of text.
    #[arg(long, global = true)]
    json: bool,
    #[command(subcommand)]
    command: Cmd,
}

// Parsed once per run, so the size of the largest variant does not matter.
#[allow(clippy::large_enum_variant)]
#[derive(Subcommand)]
enum Cmd {
    /// Sign in to an API: opens your browser (or a code for a terminal with none). The local stack needs no sign-in.
    Login(LoginArgs),
    /// Sign out: end this computer's sign-in on the server and forget it here.
    Logout,
    /// Send your notes folder to a pm that cannot read it (the cloud one). `pm agent` does this by itself when notes change.
    PushNotes,
    /// Change saved settings.
    Config(ConfigArgs),
    /// Show the API, the sources that are set up, the agent, and task counts.
    Status,
    /// List open tasks (focus and in-progress first).
    #[command(alias = "tasks")]
    Ls(ListArgs),
    /// Show one task with its branch and prompt.
    Show { id: u64 },
    /// Print a task as a prompt for an agent.
    Prompt {
        id: u64,
        /// Copy it to the clipboard instead.
        #[arg(long)]
        copy: bool,
    },
    /// Print the address of a task's page in pm (the link a note turns into a chip).
    Url {
        id: u64,
        /// Copy it to the clipboard instead.
        #[arg(long)]
        copy: bool,
    },
    /// Plan a task for a day (pm keeps it; nothing changes at the source): today, tomorrow, monday, a date, or none.
    Plan {
        id: u64,
        /// today, tomorrow, monday (the next one), +N (days from now), YYYY-MM-DD, or none to clear it.
        when: String,
    },
    /// Change a task's due date at its source (ClickUp, Linear or Jira; GitHub issues have none): today, tomorrow, monday, a date, or none.
    Due {
        id: u64,
        /// today, tomorrow, monday (the next one), +N (days from now), YYYY-MM-DD, or none to remove the due date.
        when: String,
    },
    /// Change a task's description at its source (GitHub, ClickUp or Linear), as Markdown: from TEXT, from --file (- for stdin), or --clear.
    Describe {
        id: u64,
        /// The new description.
        #[arg(conflicts_with_all = ["file", "clear"])]
        text: Option<String>,
        /// Read the description from a file (- for standard input).
        #[arg(long, value_name = "PATH", conflicts_with = "clear")]
        file: Option<String>,
        /// Remove the description.
        #[arg(long)]
        clear: bool,
    },
    /// Move a Linear task to another project (client/project, or its id), in Linear too. The project has to follow a Linear project or team.
    Move {
        id: u64,
        /// The project to move it to: client/project, or its id.
        project: String,
    },
    /// What needs working on now: open tasks that are overdue or planned or due today or tomorrow.
    Today,
    /// Open tasks with a day (planned, else due): overdue, today, tomorrow, this week, later.
    Upcoming,
    /// What changed at GitHub, ClickUp, Linear and Jira since you last looked (then marks it seen, unless --keep).
    Changes {
        /// Leave it marked as unseen.
        #[arg(long)]
        keep: bool,
    },
    /// A client's week as text for an update: done, in progress, coming up.
    Summary {
        /// Client slug.
        client: String,
        /// How many days back (and ahead) to look.
        #[arg(long, default_value_t = 7)]
        days: u32,
        /// Copy it to the clipboard instead of printing it.
        #[arg(long)]
        copy: bool,
    },
    /// Make a task at GitHub, ClickUp or Linear, in the project's repository, list or team, assigned to you (not Jira: pm cannot make Jira issues).
    New(NewArgs),
    /// Onboard a client: make it in pm with an optional first project, and when the work is managed in Linear (internal), its initiative and project there too. --github-repo also makes a GitHub repository for the project.
    Onboard(OnboardArgs),
    /// Onboard a project for a client that is already a Linear initiative: make the project in Linear, inside the initiative, and in pm, following it. --github-repo also makes a GitHub repository for it.
    OnboardProject(OnboardProjectArgs),
    /// Make a GitHub repository, in your account or an organization you belong to. Private and empty unless you say otherwise; --project makes a project follow it.
    NewRepo(NewRepoArgs),
    /// Start a task: in GitHub, ClickUp, Linear or Jira, assign it to you (and move it to a working status).
    Start { id: u64 },
    /// Finish a task: close it in GitHub, or move it to its done status in ClickUp, Linear or Jira.
    Done { id: u64 },
    /// Open a task again: reopen it in GitHub, or move it back to its open status in ClickUp, Linear or Jira.
    Reopen { id: u64 },
    /// Close a task as not planned: close it as not planned in GitHub, or cancel it in ClickUp, Linear or Jira.
    Drop { id: u64 },
    /// Delete a task at its source (Linear, ClickUp or Jira; GitHub cannot delete issues, so it closes it as not planned). Asks first.
    Delete {
        id: u64,
        /// Do not ask: needed when there is no terminal to ask on.
        #[arg(long)]
        yes: bool,
    },
    /// Star a task so it shows under Focus (--off removes it).
    Focus {
        id: u64,
        #[arg(long)]
        off: bool,
    },
    /// Start an agent on a task on this Mac, in the app chosen for the project or in Settings (T3 Code by default).
    Launch(LaunchArgs),
    /// A task's pull request: where its checks and review stand, what is failing or open. `--rerun` runs the failed checks again.
    Pr {
        id: u64,
        /// Ask GitHub to run the pull request's failed checks again.
        #[arg(long)]
        rerun: bool,
    },
    /// Open a project's repository in the editor.
    Open {
        project: String,
        /// Which folder, for a project with more than one (its name or path).
        #[arg(long)]
        repo: Option<String>,
    },
    /// Biz (optional): list its clients, bring them in, or tie pm clients to them. Connect it with `pm connect biz`.
    Biz {
        #[command(subcommand)]
        command: Option<BizSub>,
    },
    /// Linear's projects and initiatives, and which pm projects and clients are tied to them; make a pm project or client from one.
    LinearTies {
        #[command(subcommand)]
        command: Option<LinearSub>,
    },
    /// Plan a day or a week from your calendars and tasks: a proposal, then book it to put it on your calendar.
    Agenda(AgendaArgs),
    /// Your Google calendars: which to plan around and which to ignore (connect an account with `pm connect google`).
    Calendars {
        #[command(subcommand)]
        command: Option<CalendarsSub>,
    },
    /// Show or change how planning works: your working hours, breaks, block lengths, AI.
    Planning(PlanningArgs),
    /// Find tasks, projects, clients and notes files by name.
    Search {
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// Open a project's or client's GitHub repository, ClickUp, Linear or Jira places, or notes: `pm go site clickup`.
    Go {
        /// Project id, slug or client/slug, or @client for a client's places.
        project: String,
        /// github, clickup, linear, jira or notes. Without one, every link is listed.
        kind: Option<String>,
    },
    /// Open a project's or client's notes (a document in the notes app, a folder in Finder), or list them. A project
    /// without notes of its own uses its client's. Notes are for reading: pm makes no tasks from them.
    Notes {
        /// Project id, slug or client/slug, or @client for a client.
        #[arg(required_unless_present = "unlinked", conflicts_with = "unlinked")]
        project: Option<String>,
        /// List the notes files instead of opening them.
        #[arg(long)]
        list: bool,
        /// List the documents and folders in the notes folder that no client has yet.
        #[arg(long)]
        unlinked: bool,
    },
    /// Show or change settings shared with the web app.
    Settings {
        /// The app notes files open in: obsidian, zed, vscode or cursor.
        #[arg(long)]
        notes_app: Option<String>,
        /// The app agents start in: t3 (T3 Code), claude (Claude Code) or codex.
        #[arg(long, value_parser = ["t3", "claude", "codex"])]
        agent_app: Option<String>,
        /// Where ClickUp links open in the web app: app (the ClickUp desktop app) or web (the browser).
        #[arg(long, value_parser = ["app", "web"])]
        clickup_links: Option<String>,
        /// Where Linear links open in the web app: app (the Linear desktop app) or web (the browser).
        #[arg(long, value_parser = ["app", "web"])]
        linear_links: Option<String>,
        /// Which Biz to connect to: live or local. Switching disconnects your Biz account and unties its clients.
        #[arg(long, value_parser = ["live", "local"])]
        biz_environment: Option<String>,
        /// Go ahead with a switch that disconnects your Biz account.
        #[arg(long, requires = "biz_environment")]
        yes: bool,
    },
    /// Open a project's Rex session.
    Rex {
        project: String,
        /// Which folder, for a project with more than one (its name or path).
        #[arg(long)]
        repo: Option<String>,
    },
    /// Notes written in pm (web, Mac, iPhone and iPad), kept in step with `~/.pm/notes/` by `pm agent`.
    Note(NoteCmd),
    /// The Meeting workflow: start a note for a client (and one of its projects) with an agenda, notes and action items to fill in.
    Meeting(MeetingArgs),
    /// List clients.
    Clients,
    /// Add or change a client.
    Client(ClientCmd),
    /// List projects.
    Projects {
        #[arg(long)]
        client: Option<String>,
        /// active (default), paused, done or all.
        #[arg(long)]
        status: Option<String>,
    },
    /// Show, add or change a project.
    Project(ProjectCmd),
    /// Refresh GitHub, ClickUp, Linear and Jira tasks and link new notes folders to clients, or just one (markdown, github, clickup, linear, jira).
    Sync { source: Option<String> },
    /// Live updates: where GitHub, ClickUp, Linear and Jira send webhooks and whether each is working. `pm webhooks github --new-secret`
    /// makes a signing secret (shown once); `--secret` sets the one Linear gives you; `--create` makes the webhook at ClickUp or Linear.
    Webhooks {
        /// github, clickup, linear or jira; without one, all are listed.
        source: Option<String>,
        /// Make a new signing secret and show it.
        #[arg(long)]
        new_secret: bool,
        /// Use this signing secret (the one Linear shows when you make its webhook, or the one you gave Jira's).
        #[arg(long)]
        secret: Option<String>,
        /// For clickup or linear: make a webhook in each workspace your connected accounts can see (Linear needs a workspace admin).
        #[arg(long)]
        create: bool,
    },
    /// List connected accounts and whether each works; `pm accounts check|reconnect|enable|disable|delete <id>` manage one.
    Accounts {
        #[command(subcommand)]
        command: Option<AccountsSub>,
    },
    /// Connect a GitHub, ClickUp or Linear account: opens the sign-in page in your browser. Jira has no sign-in page:
    /// `pm connect jira --site acme --email you@example.com --token <API token>`.
    Connect {
        /// github, clickup, linear, jira, google or biz.
        provider: String,
        /// Print the sign-in link and exit instead of waiting for you to finish.
        #[arg(long)]
        no_wait: bool,
        /// Jira: the site, such as acme or acme.atlassian.net.
        #[arg(long)]
        site: Option<String>,
        /// Jira: the email address of the Atlassian account.
        #[arg(long)]
        email: Option<String>,
        /// Jira: an API token (id.atlassian.com/manage-profile/security/api-tokens). Asked for when left out.
        #[arg(long)]
        token: Option<String>,
    },
    /// GitHub repositories your accounts can see, to attach to a project (`pm project edit <p> --github <name>`).
    Repos {
        /// Only those whose name contains this.
        query: Option<String>,
        /// Ask GitHub again instead of using the last five minutes' answer.
        #[arg(long)]
        refresh: bool,
    },
    /// Linear teams and projects your accounts can see, to follow (`pm project edit <p> --add-linear team:ENG`).
    Linear {
        /// Only those whose name or place contains this.
        query: Option<String>,
        /// Ask Linear again instead of using the last five minutes' answer.
        #[arg(long)]
        refresh: bool,
    },
    /// Jira projects your accounts can see, to follow (`pm project edit <p> --add-jira WEB`).
    Jira {
        /// Only those whose name or place contains this.
        query: Option<String>,
        /// Ask Jira again instead of using the last five minutes' answer.
        #[arg(long)]
        refresh: bool,
    },
    /// ClickUp spaces, folders and lists your accounts can see, to follow (`pm project edit <p> --add-clickup space:<id>`).
    Lists {
        /// Only those whose name or place contains this.
        query: Option<String>,
        /// Ask ClickUp again instead of using the last five minutes' answer.
        #[arg(long)]
        refresh: bool,
    },
    /// Delete an account (same as `pm accounts delete`).
    #[command(hide = true)]
    Disconnect { id: u64 },
    /// Run launches queued from the web app on this Mac.
    Agent(AgentArgs),
}

#[derive(Args)]
struct LoginArgs {
    /// The API, such as https://api.pm.example.com or http://localhost:9101 for the local stack.
    #[arg(long)]
    url: Option<String>,
    /// Sign in with a code you enter on any device, for a terminal that cannot open a browser (chosen for you over SSH).
    #[arg(long, conflicts_with_all = ["password", "token"])]
    device: bool,
    /// Sign in with your email and password (PM_EMAIL and PM_PASSWORD work too), keeping an API key instead of a browser sign-in.
    #[arg(long, conflicts_with = "token")]
    password: bool,
    /// With --password: your email.
    #[arg(long)]
    email: Option<String>,
    /// With --password: a two-factor code.
    #[arg(long)]
    otp: Option<String>,
    /// An API key or token to save as it is (a personal key from Account settings, or API_ACCESS_TOKEN for the local stack).
    #[arg(long)]
    token: Option<String>,
}

#[derive(Args)]
struct ConfigArgs {
    /// The editor command for `pm open` and editor launches, such as zed or "code -n".
    #[arg(long)]
    editor: Option<String>,
    /// Your notes folder on this Mac, which `pm agent` sends to a pm that cannot read it (the cloud one). "" forgets it.
    #[arg(long)]
    notes: Option<String>,
}

#[derive(Args)]
struct ListArgs {
    #[arg(long)]
    client: Option<String>,
    #[arg(long)]
    project: Option<String>,
    /// markdown, github, clickup, linear or jira.
    #[arg(long)]
    source: Option<String>,
    /// open (default), active, done or all.
    #[arg(long)]
    state: Option<String>,
    /// Only starred tasks.
    #[arg(long)]
    focus: bool,
    /// Search titles.
    #[arg(long, short)]
    q: Option<String>,
    #[arg(long, default_value_t = 200)]
    limit: u32,
}

#[derive(Args)]
struct LaunchArgs {
    id: u64,
    /// Start an agent in a new worktree, in the project's app, else the one chosen in Settings (the default).
    #[arg(long, group = "action")]
    agent: bool,
    /// Start the agent in this app: t3, claude or codex (instead of the project's or Settings').
    #[arg(long, group = "action", value_parser = ["t3", "claude", "codex"])]
    app: Option<String>,
    /// Start a T3 thread: the same as --app t3.
    #[arg(long, group = "action")]
    t3: bool,
    /// Open a tab in the project's Rex session.
    #[arg(long, group = "action")]
    rex: bool,
    /// Open the repository in the editor.
    #[arg(long, group = "action")]
    editor: bool,
    /// Copy the task as a prompt.
    #[arg(long, group = "action")]
    copy: bool,
    /// With T3 Code: start a new thread even if one for this task is still open (normally pm switches to that one).
    #[arg(long, conflicts_with_all = ["rex", "editor", "copy"])]
    new: bool,
    /// Send an agent back to the task's pull request to fix its failing checks (the prompt is made from what GitHub says is failing).
    #[arg(long, conflicts_with_all = ["rex", "editor", "copy", "new", "address_review"])]
    fix_ci: bool,
    /// Send an agent back to the task's pull request to answer its review comments.
    #[arg(long, conflicts_with_all = ["rex", "editor", "copy", "new", "fix_ci"])]
    address_review: bool,
    /// Which of the project's folders, when it has more than one (its name or path). Not needed to switch to a thread that is already open.
    #[arg(long, conflicts_with = "copy")]
    repo: Option<String>,
    /// The T3 Code provider instance for this thread (use with --model); the project's choice otherwise.
    #[arg(long, requires = "model", conflicts_with_all = ["rex", "editor", "copy"])]
    provider: Option<String>,
    /// The T3 Code model for this thread (use with --provider).
    #[arg(long, requires = "provider", conflicts_with_all = ["rex", "editor", "copy"])]
    model: Option<String>,
}

#[derive(Args)]
struct AgendaArgs {
    /// day (default) or week.
    #[arg(default_value = "day", value_parser = ["day", "week"])]
    kind: String,
    /// The day (YYYY-MM-DD), or any day of the week; today if left out, or tomorrow once it is 2pm or later.
    date: Option<String>,
    /// Plan by project (events read "Client - project") or by task; your planning setting if left out.
    #[arg(long, value_parser = ["project", "task"])]
    by: Option<String>,
    /// Ask for this change (to a plan made now, or with --id to an existing one), in your own words.
    #[arg(long, short = 'i')]
    instruction: Option<String>,
    /// Use the plan with this id instead of making a new one (to book, unbook, show or change it).
    #[arg(long)]
    id: Option<u64>,
    /// Make the rule-based plan without asking AI.
    #[arg(long = "no-ai", alias = "no-claude")]
    no_claude: bool,
    /// With --id: ignore the calendar events whose title contains this, so their time is free (then `--rerun` to plan again). Repeat for more.
    #[arg(long, requires = "id")]
    ignore: Vec<String>,
    /// With --id: count events you ignored again (a title, or "all").
    #[arg(long, requires = "id")]
    unignore: Vec<String>,
    /// With --id: plan again from scratch with the same request and settings, counting ignored events as free.
    #[arg(long, requires = "id", conflicts_with_all = ["book", "unbook", "discard"])]
    rerun: bool,
    /// Put the plan on your calendar after showing it.
    #[arg(long, alias = "lock")]
    book: bool,
    /// Take a booked plan off your calendar.
    #[arg(long, alias = "unlock", conflicts_with = "book")]
    unbook: bool,
    /// Remove the plan (and its calendar events).
    #[arg(long, conflicts_with_all = ["book", "unbook"])]
    discard: bool,
    /// Show the newest plan for the day or week instead of making one.
    #[arg(long)]
    show: bool,
}

#[derive(Args)]
struct NewArgs {
    /// The task's title (leave out with --destinations).
    title: Option<String>,
    /// The project it belongs to: client/project, or its id. Its repository, list or team decides where the task is made.
    #[arg(short, long)]
    project: String,
    /// A longer description (Markdown).
    #[arg(short, long)]
    body: Option<String>,
    /// Where, when the project follows more than one place: part of the name shown by --destinations ("Backlog").
    #[arg(long = "in")]
    destination: Option<String>,
    /// Leave it unassigned (the default is to assign it to you).
    #[arg(long)]
    unassigned: bool,
    /// A due date: today, tomorrow, monday, +N or YYYY-MM-DD. ClickUp and Linear only: GitHub issues have none.
    #[arg(long, value_name = "DATE")]
    due: Option<String>,
    /// List where this project's tasks can be made instead of making one.
    #[arg(long, conflicts_with_all = ["title", "body", "destination", "unassigned", "due"])]
    destinations: bool,
}

/// What onboarding takes to make a GitHub repository for the new project.
#[derive(Args)]
struct RepoFlags {
    /// Also make a GitHub repository for the project, and have the project follow it. Private, and named like the project, unless you give a name (--github-repo=name).
    #[arg(long, value_name = "NAME", num_args = 0..=1, default_missing_value = "", require_equals = true)]
    github_repo: Option<String>,
    /// Who owns that repository: an organization, or your own login (the default). `pm new-repo --owners` lists them.
    #[arg(long, value_name = "LOGIN", requires = "github_repo")]
    github_owner: Option<String>,
    /// Make that repository public instead of private.
    #[arg(long, requires = "github_repo")]
    public: bool,
}

#[derive(Args)]
struct NewRepoArgs {
    /// The repository's name (letters, numbers, dots, hyphens and underscores).
    #[arg(required_unless_present = "owners")]
    name: Option<String>,
    /// Who owns it: an organization you belong to, or your own login (the default). With --owners, see the choices.
    #[arg(long, value_name = "LOGIN")]
    owner: Option<String>,
    /// Make it public instead of private.
    #[arg(long)]
    public: bool,
    /// A short description for the repository.
    #[arg(short, long)]
    description: Option<String>,
    /// A project (client/project, or its id) that should follow the new repository.
    #[arg(short, long, value_name = "PROJECT")]
    project: Option<String>,
    /// List where a repository can be made (your accounts and their organizations) instead of making one.
    #[arg(long, conflicts_with_all = ["owner", "public", "description", "project"])]
    owners: bool,
}

#[derive(Args)]
struct OnboardArgs {
    /// The client's name. Internal work also makes a Linear initiative with it.
    name: String,
    /// internal: managed in Linear, which gets the initiative (and project). external: only added to pm.
    #[arg(long, value_parser = ["internal", "external"])]
    management: String,
    /// A first project, by name. Internal work also makes it in Linear, inside the initiative.
    #[arg(short, long)]
    project: Option<String>,
    /// The Linear team the project belongs to: its key or part of its name (needed with --project when you have more than one team).
    #[arg(long)]
    team: Option<String>,
    #[command(flatten)]
    repo: RepoFlags,
}

#[derive(Args)]
struct OnboardProjectArgs {
    /// The client, by its slug. It has to be tied to a Linear initiative.
    client: String,
    /// The new project's name, made in Linear and in pm.
    name: String,
    /// The Linear team the project belongs to: its key or part of its name (needed when you have more than one team).
    #[arg(long)]
    team: Option<String>,
    #[command(flatten)]
    repo: RepoFlags,
}

#[derive(Subcommand)]
enum CalendarsSub {
    /// Read each Google account's calendar list again.
    Sync,
    /// Plan around these calendars (ids as `pm calendars` shows them).
    Use {
        #[arg(required = true)]
        ids: Vec<u64>,
    },
    /// Never read these calendars when planning.
    Ignore {
        #[arg(required = true)]
        ids: Vec<u64>,
    },
    /// Add planned events to this existing calendar (its id), or with no id to each account's main calendar. pm never makes a calendar.
    Target { id: Option<u64> },
}

#[derive(Args, Default)]
struct PlanningArgs {
    /// The working day starts at this time, such as 8:30am.
    #[arg(long)]
    work_start: Option<String>,
    /// The working day ends at this time, such as 4:30pm.
    #[arg(long)]
    work_end: Option<String>,
    /// Working days, 0 (Sunday) to 6 (Saturday), such as 1,2,3,4,5.
    #[arg(long)]
    workdays: Option<String>,
    /// A fixed break in every working day: "Lunch 12pm-12:30pm". Repeat for more; "none" clears them.
    #[arg(long = "break")]
    breaks: Vec<String>,
    /// Minutes kept clear for lunch when no event with "lunch" in its name falls in the lunch window (0 turns it off).
    #[arg(long)]
    lunch: Option<u32>,
    /// The lunch window, such as 10am-2pm.
    #[arg(long)]
    lunch_window: Option<String>,
    /// Minutes of room kept around meetings and between blocks.
    #[arg(long)]
    buffer: Option<u32>,
    /// Minutes a task is given when nothing says how long it takes.
    #[arg(long)]
    default_minutes: Option<u32>,
    /// The shortest a task with no estimate and no subtasks is squeezed to, in minutes (30 by default).
    #[arg(long)]
    shortest_task: Option<u32>,
    /// The longest such a task is stretched to, in minutes (90 by default).
    #[arg(long)]
    longest_task: Option<u32>,
    #[arg(long)]
    min_block: Option<u32>,
    #[arg(long)]
    max_block: Option<u32>,
    /// The most task minutes to plan in one day.
    #[arg(long)]
    max_day: Option<u32>,
    /// What a plan is made of by default: project (events read "Client - project") or task.
    #[arg(long, value_parser = ["project", "task"])]
    by: Option<String>,
    /// Let AI propose plans (needs pm agent): on or off.
    #[arg(long = "ai", alias = "claude", value_name = "on|off", value_parser = ["on", "off"])]
    claude: Option<String>,
    /// Your own preferences, given to the AI with every request ("" clears them).
    #[arg(long)]
    preferences: Option<String>,
    /// The time zone to plan in (default: your Mac's, as pm runs it).
    #[arg(long)]
    timezone: Option<String>,
    /// The address of pm's web app, which project events link back to ("" uses the address you book from).
    #[arg(long)]
    app_url: Option<String>,
}

#[derive(Subcommand)]
enum BizSub {
    /// Create a pm client for each Biz client that has none, or tie the pm client of the same name.
    Import {
        /// Only these Biz client ids.
        ids: Vec<String>,
    },
    /// Tie a pm client to a Biz client (by the id `pm biz` shows).
    Link { biz_id: String, client: String },
    /// Untie a pm client from its Biz client.
    Unlink { client: String },
}

/// What can be done to one connected account, by the id `pm accounts` shows.
#[derive(Subcommand)]
enum AccountsSub {
    /// Test whether the account still works.
    Check { id: u64 },
    /// Sign in to the account again (opens the provider's sign-in page; for Jira, give a new API token).
    Reconnect {
        id: u64,
        /// Print the sign-in link and exit instead of waiting for you to finish.
        #[arg(long)]
        no_wait: bool,
        /// Jira: the new API token. Asked for when left out.
        #[arg(long)]
        token: Option<String>,
    },
    /// Switch an account back on. It is tested first; if it no longer works, you are taken through reconnecting it.
    Enable {
        id: u64,
        /// If it no longer works, print the sign-in link and exit instead of waiting for you to finish.
        #[arg(long)]
        no_wait: bool,
        /// Jira: a new API token, for when it no longer works. Asked for when left out.
        #[arg(long)]
        token: Option<String>,
    },
    /// Switch an account off: pm keeps it but stops using it.
    Disable { id: u64 },
    /// Forget an account. Projects pinned to it go back to any connected account. Access is not revoked at the provider.
    Delete { id: u64 },
}

#[derive(Subcommand)]
enum LinearSub {
    /// Make a pm project that follows a Linear project (its short id, or part of its name).
    Project {
        linear_project: String,
        /// The pm client it is for (defaults to the client tied to the project's initiative).
        #[arg(long)]
        client: Option<String>,
        /// The pm project's name (defaults to the Linear project's).
        #[arg(long)]
        name: Option<String>,
    },
    /// Make a pm client tied to a Linear initiative (its id, or part of its name).
    Client {
        initiative: String,
        /// The pm client's name (defaults to the initiative's).
        #[arg(long)]
        name: Option<String>,
    },
}

#[derive(Args)]
struct NoteCmd {
    #[command(subcommand)]
    command: NoteSub,
}

#[derive(Args)]
struct MeetingArgs {
    /// The client (slug or name).
    client: String,
    /// One of the client's projects (id, slug or client/slug).
    #[arg(long)]
    project: Option<String>,
    /// The note's title. Default: "Meeting <date>".
    #[arg(long)]
    title: Option<String>,
    /// The day it is for, YYYY-MM-DD. Default: today.
    #[arg(long)]
    date: Option<String>,
}

#[derive(Subcommand)]
enum NoteSub {
    /// List notes, newest first.
    Ls {
        /// Only this project's, its tasks' included (id, slug or client/slug).
        #[arg(long)]
        project: Option<String>,
        /// Only this client's, its projects' and tasks' included.
        #[arg(long, conflicts_with = "project")]
        client: Option<String>,
        /// Only this task's (its pm id).
        #[arg(long, conflicts_with_all = ["project", "client"])]
        task: Option<i64>,
    },
    /// Start a note, tied to a task, project, client or nothing. Its file goes in the client's and project's folder.
    New {
        title: String,
        /// Tie it to this task (its pm id).
        #[arg(long, conflicts_with_all = ["project", "client"])]
        task: Option<i64>,
        #[arg(long)]
        project: Option<String>,
        #[arg(long, conflicts_with = "project")]
        client: Option<String>,
        /// Its text (Markdown). Without it the note starts with its title as a heading.
        #[arg(long)]
        content: Option<String>,
    },
    /// Print a note's Markdown.
    Show { id: i64 },
    /// The projects (not finished) and open tasks beside a note: its client's, or just its project's.
    Outline { id: i64 },
    /// Delete a note (here and, at the next sync, its file).
    Rm { id: i64 },
    /// Tie a note to a task, project or client, or to nothing (`--none`). Its file moves to match at the next sync.
    Tie {
        id: i64,
        #[arg(long, conflicts_with_all = ["project", "client", "none"])]
        task: Option<i64>,
        #[arg(long, conflicts_with_all = ["client", "none"])]
        project: Option<String>,
        #[arg(long, conflicts_with = "none")]
        client: Option<String>,
        #[arg(long, required_unless_present_any = ["task", "project", "client"])]
        none: bool,
    },
    /// Sync `~/.pm/notes/` with pm now. `pm agent` does it by itself every little while.
    Sync,
    /// How the last sync of `~/.pm/notes/` went, how many notes are waiting for the next one, and the conflict copies.
    Status,
    /// Ask AI to turn part of a note (or all of it) into tasks (needs `pm agent`). Prints them; `--create` makes them.
    Tasks {
        id: i64,
        /// The passage, as text. Without --text or --lines, the whole note.
        #[arg(long, conflicts_with = "lines")]
        text: Option<String>,
        /// The passage, as a range of the note's lines: 12-20 (or 12 for one line).
        #[arg(long)]
        lines: Option<String>,
        /// Create the proposed tasks, in the note's project (or --project) at its first destination.
        #[arg(long)]
        create: bool,
        #[arg(long, requires = "create")]
        project: Option<String>,
        /// A due date for the created tasks: today, tomorrow, monday, +N or YYYY-MM-DD for all of them, or 2=tomorrow for the second
        /// one only (as numbered in the list). Repeat it for several. ClickUp and Linear only: GitHub issues have none.
        #[arg(long, requires = "create")]
        due: Vec<String>,
    },
}

#[derive(Args)]
struct ClientCmd {
    #[command(subcommand)]
    command: ClientSub,
}

#[derive(Subcommand)]
enum ClientSub {
    /// Add a client.
    Add {
        name: String,
        #[arg(long)]
        color: Option<String>,
        /// Its notes document or folder, relative to the notes folder.
        #[arg(long, alias = "folder")]
        notes: Option<String>,
        /// Have agents open a pull request when they finish (`--auto-pr true`); off unless set.
        #[arg(long)]
        auto_pr: Option<bool>,
    },
    /// Change a client.
    Edit {
        client: String,
        #[arg(long)]
        name: Option<String>,
        /// A "#rrggbb" color of your own. A client tied to a Linear initiative follows its color until you set one; "" goes back to following it.
        #[arg(long)]
        color: Option<String>,
        /// Its notes document or folder, relative to the notes folder ("" to clear).
        #[arg(long, alias = "folder")]
        notes: Option<String>,
        /// Choose its notes document in a Finder dialog.
        #[arg(long, conflicts_with_all = ["notes", "choose_notes_folder"])]
        choose_notes: bool,
        /// Choose its notes folder in a Finder dialog.
        #[arg(long, conflicts_with = "notes")]
        choose_notes_folder: bool,
        /// Standing instructions for agents working for this client, added to every prompt ("" clears them).
        #[arg(long)]
        instructions: Option<String>,
        /// Have agents open a pull request when they finish: true or false. Projects follow this unless they set their own.
        #[arg(long)]
        auto_pr: Option<bool>,
        /// `--archive true` hides it everywhere; `--archive false` shows it again.
        #[arg(long)]
        archive: Option<bool>,
        /// Tie it to a Linear initiative (its id, or part of its name); "none" unties it. Its projects are then offered first for this client's projects.
        #[arg(long)]
        linear_initiative: Option<String>,
        /// Tie it to a ClickUp workspace (its id, or part of its name); "none" unties it. Its lists are then offered first for this client's projects.
        #[arg(long)]
        clickup_workspace: Option<String>,
    },
}

#[derive(Args)]
struct ProjectCmd {
    #[command(subcommand)]
    command: ProjectSub,
}

#[derive(Args, Default)]
struct ProjectFields {
    /// A repository folder on this Mac. Repeat for a project with more than one folder. Replaces the project's folders;
    /// --repo "" clears them.
    #[arg(long)]
    repo: Vec<String>,
    /// A GitHub repository, owner/name or URL. Repeat for a project with more than one. Replaces the project's repositories;
    /// --github "" clears them.
    #[arg(long)]
    github: Vec<String>,
    /// A ClickUp list, folder or space to follow: its URL, a list id, or space:<id> / folder:<id>. Repeat for more.
    /// Replaces the project's set; --clickup "" clears it.
    #[arg(long)]
    clickup: Vec<String>,
    /// The GitHub account (id or login) that reads the repository ("" for any connected account).
    #[arg(long)]
    github_account: Option<String>,
    /// The ClickUp account (id or login) that reads the list ("" for any connected account).
    #[arg(long)]
    clickup_account: Option<String>,
    /// A Linear team or project to follow: a team key (ENG), team:<key>, project:<id>, or a Linear URL. Repeat for
    /// more. Replaces the project's set; --linear "" clears it.
    #[arg(long)]
    linear: Vec<String>,
    /// The Linear account (id or login) that reads the teams and projects ("" for any connected account).
    #[arg(long)]
    linear_account: Option<String>,
    /// A Jira project to follow: its key (WEB), project:<key>, or a link to the project or one of its issues. Repeat for
    /// more. Replaces the project's set; --jira "" clears it.
    #[arg(long)]
    jira: Vec<String>,
    /// The Jira account (id or email) that reads the projects ("" for any connected account).
    #[arg(long)]
    jira_account: Option<String>,
    /// Standing instructions for agents working on this project, added to every prompt ("" clears them).
    #[arg(long)]
    instructions: Option<String>,
    /// The app this project's agents start in: t3, claude or codex ("default" follows the choice in Settings).
    #[arg(long, value_parser = ["t3", "claude", "codex", "default"])]
    agent_app: Option<String>,
    /// The T3 Code provider instance for this project's threads (use with --agent-model), such as claudeAgent.
    #[arg(long)]
    agent_provider: Option<String>,
    /// The model for this project's threads (use with --agent-provider).
    #[arg(long)]
    agent_model: Option<String>,
    /// Open a pull request when an agent finishes: on, off, or client (follow the client's setting, the default).
    #[arg(long, value_parser = ["on", "off", "client"])]
    auto_pr: Option<String>,
    /// Which GitHub, ClickUp, Linear and Jira issues to pull: mine (assigned to the connected account, the default) or all.
    #[arg(long, value_parser = ["mine", "all"])]
    assigned: Option<String>,
    /// Branch new worktrees start from (defaults to origin's default branch).
    #[arg(long)]
    base: Option<String>,
    /// Notes document or folder, relative to the notes folder ("" to use the client's).
    #[arg(long)]
    notes: Option<String>,
    #[arg(long)]
    description: Option<String>,
}

#[derive(Subcommand)]
enum ProjectSub {
    /// Show a project and its open tasks.
    Show { project: String },
    /// Add a project to a client.
    Add {
        client: String,
        name: String,
        #[command(flatten)]
        fields: ProjectFields,
    },
    /// Remove a project from pm (its notes file stays).
    Rm { project: String },
    /// Change a project.
    Edit {
        project: String,
        #[arg(long)]
        name: Option<String>,
        /// active, paused or done.
        #[arg(long)]
        status: Option<String>,
        /// Also follow this ClickUp list, folder or space (repeatable).
        #[arg(long, conflicts_with = "clickup")]
        add_clickup: Vec<String>,
        /// Stop following the ClickUp list, folder or space with this id (repeatable).
        #[arg(long, conflicts_with = "clickup")]
        remove_clickup: Vec<String>,
        /// Also follow this Linear team or project (repeatable).
        #[arg(long, conflicts_with = "linear")]
        add_linear: Vec<String>,
        /// Stop following the Linear team (by key) or project (by id) (repeatable).
        #[arg(long, conflicts_with = "linear")]
        remove_linear: Vec<String>,
        /// Also follow this Jira project (repeatable).
        #[arg(long, conflicts_with = "jira")]
        add_jira: Vec<String>,
        /// Stop following the Jira project with this key (repeatable).
        #[arg(long, conflicts_with = "jira")]
        remove_jira: Vec<String>,
        /// Also follow this GitHub repository (repeatable).
        #[arg(long, conflicts_with = "github")]
        add_github: Vec<String>,
        /// Stop following this GitHub repository, as owner/name (repeatable).
        #[arg(long, conflicts_with = "github")]
        remove_github: Vec<String>,
        /// Also use this folder (repeatable).
        #[arg(long, conflicts_with = "repo")]
        add_repo: Vec<String>,
        /// Stop using this folder, given by its path or its name (repeatable).
        #[arg(long, conflicts_with = "repo")]
        remove_repo: Vec<String>,
        /// Choose a repository folder in a Finder dialog and add it to the project's folders (--repo replaces them).
        #[arg(long, conflicts_with = "repo")]
        choose_repo: bool,
        /// Choose the notes document in a Finder dialog (it has to be inside the notes folder).
        #[arg(long, conflicts_with = "notes")]
        choose_notes: bool,
        /// Choose the notes folder in a Finder dialog.
        #[arg(long, conflicts_with_all = ["notes", "choose_notes"])]
        choose_notes_folder: bool,
        #[command(flatten)]
        fields: ProjectFields,
    },
}

#[derive(Args)]
struct AgentArgs {
    #[command(subcommand)]
    command: Option<AgentSub>,
    /// Claim and run at most one launch, then exit.
    #[arg(long)]
    once: bool,
}

#[derive(Subcommand)]
enum AgentSub {
    /// Keep the agent running in the background with launchd.
    Install,
    /// Stop and remove the background agent.
    Uninstall,
}

fn main() {
    let json_requested = std::env::args().any(|argument| argument == "--json");
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        Err(error) if json_requested && error.use_stderr() => {
            println!("{}", out::usage_failure(&error.to_string()));
            std::process::exit(2);
        }
        Err(error) => error.exit(),
    };
    let out = Out { json: cli.json };
    if let Err(error) = run(cli.command, &out) {
        if out.json {
            println!("{}", out::failure(&error));
        } else {
            eprintln!("pm: {error:#}");
        }
        std::process::exit(1);
    }
}

fn run(command: Cmd, out: &Out) -> Result<()> {
    let mut config = config::load()?;
    match command {
        Cmd::Login(args) => return login(config, args, out),
        Cmd::Logout => return logout(config, out),
        Cmd::Config(args) => {
            if let Some(editor) = args.editor {
                config.editor = Some(editor).filter(|editor| !editor.trim().is_empty());
            }
            if let Some(notes) = args.notes {
                config.notes = Some(notes.trim().to_string()).filter(|notes| !notes.is_empty());
                if let Some(folder) = config.notes.as_deref().filter(|folder| !Path::new(folder).is_dir()) {
                    out.say(format!("Note: {folder} is not a folder (saved anyway)"));
                }
            }
            let path = config::save(&config)?;
            out.done(format!("Saved {}", path.display()), json!({ "editor": config.editor, "notes": config.notes }));
            return Ok(());
        }
        Cmd::Agent(AgentArgs { command: Some(AgentSub::Install), .. }) => return agent::install(out),
        Cmd::Agent(AgentArgs { command: Some(AgentSub::Uninstall), .. }) => return agent::uninstall(out),
        _ => {}
    }
    let api = Api::for_config(&config);
    let editor = config.editor();
    match command {
        Cmd::Login(_) | Cmd::Logout | Cmd::Config(_) => unreachable!(),
        Cmd::PushNotes => notes_push(&config, &api, out),
        Cmd::Status => status(&api, out),
        Cmd::Ls(args) => {
            let path = format!("/tasks{}", query(&[
                ("client", args.client), ("project", args.project), ("source", args.source), ("state", args.state),
                ("focus", args.focus.then(|| "true".into())), ("q", args.q), ("limit", Some(args.limit.to_string())),
            ]));
            let tasks = api.get(&path)?;
            let list = tasks.as_array().cloned().unwrap_or_default();
            let text = if list.is_empty() { "No tasks.".to_string() } else { nested_lines(&list).join("\n") };
            out.done(text, json!({ "tasks": tasks }));
            Ok(())
        }
        Cmd::Show { id } => {
            let task = api.get(&format!("/tasks/{id}"))?;
            out.done(task_details(&task), json!({ "task": task }));
            Ok(())
        }
        Cmd::Prompt { id, copy } => {
            let task = api.get(&format!("/tasks/{id}"))?;
            if copy {
                let outcome = launch::run(Action::Copy, None, Some(&task), None, &launch::Extras::default())?;
                out.done(outcome.message, json!({ "branch": task["branch"], "prompt": task["prompt"] }));
            } else {
                out.done(str_of(&task, "prompt"), json!({ "branch": task["branch"], "prompt": task["prompt"] }));
            }
            Ok(())
        }
        Cmd::Url { id, copy } => {
            // The task must exist; the address is the server's own web address with the task's page on it.
            let task = api.get(&format!("/tasks/{id}"))?;
            let session = api.get("/session")?;
            let web = session["web_url"].as_str().ok_or_else(|| coded("not_found", "the server does not know its web address; set PUBLIC_APP_URL on it"))?;
            let url = format!("{}/tasks/{}", web.trim_end_matches('/'), task["id"].as_u64().unwrap_or(id));
            if copy {
                launch::copy_text(&url)?;
                out.done(format!("Copied {url}"), json!({ "url": url }));
            } else {
                out.done(url.clone(), json!({ "url": url }));
            }
            Ok(())
        }
        Cmd::Plan { id, when } => {
            let day = plan_day(&when, &today())?;
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "planned_for": day }))?;
            out.done(match &day { Some(day) => format!("Planned for {day}: {}", task_line(&task)), None => format!("Cleared the plan: {}", task_line(&task)) }, json!({ "task": task }));
            Ok(())
        }
        Cmd::Due { id, when } => {
            let day = plan_day(&when, &today())?;
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "due_date": day }))?;
            let message = task.get("message").and_then(Value::as_str).unwrap_or("Changed the due date");
            out.done(format!("{message}: {}", task_line(&task)), json!({ "task": task }));
            Ok(())
        }
        Cmd::Describe { id, text, file, clear } => {
            let body = match (text, file, clear) {
                (_, _, true) => Value::Null,
                (Some(text), _, _) => json!(text),
                (None, Some(path), _) => json!(read_description(&path)?),
                (None, None, false) => return Err(coded("invalid_input", "Give the description: pm describe 12 \"text\", --file PATH, or --clear")),
            };
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "body": body }))?;
            let message = task.get("message").and_then(Value::as_str).unwrap_or("Changed the description");
            out.done(format!("{message}: {}", task_line(&task)), json!({ "task": task }));
            Ok(())
        }
        Cmd::Move { id, project } => {
            let project = project_id(&api, &project)?;
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "project": project }))?;
            let message = task.get("message").and_then(Value::as_str).unwrap_or("Moved");
            out.done(format!("{message}: {}", task_line(&task)), json!({ "task": task }));
            Ok(())
        }
        Cmd::Today => {
            let tasks = api.get("/tasks?scheduled=true&limit=500")?;
            let list: Vec<Value> = tasks.as_array().cloned().unwrap_or_default().into_iter().filter(|task| is_due_soon(task, &today())).collect();
            let text = if list.is_empty() { "Nothing is overdue, or planned or due today or tomorrow. `pm upcoming` shows what is further out.".to_string() } else { upcoming_text(&list, &today()) };
            out.done(text, json!({ "tasks": list }));
            Ok(())
        }
        Cmd::Upcoming => {
            let tasks = api.get("/tasks?scheduled=true&limit=500")?;
            let list = tasks.as_array().cloned().unwrap_or_default();
            let text = if list.is_empty() { "Nothing is scheduled. Plan a task with `pm plan <id> today`.".to_string() } else { upcoming_text(&list, &today()) };
            out.done(text, json!({ "tasks": tasks }));
            Ok(())
        }
        Cmd::Changes { keep } => {
            let changes = api.get("/changes?limit=100")?;
            let lines: Vec<String> = changes["events"].as_array().cloned().unwrap_or_default().iter().map(|event| format!(
                "{} {:<14} {}  ({}{})", if event["unseen"].as_bool() == Some(true) { "*" } else { " " }, change_verb(str_of(event, "kind")), str_of(event, "title"),
                str_of(event, "source"), Some(str_of(event, "client_name")).filter(|name| !name.is_empty()).map(|name| format!(", {name}")).unwrap_or_default())).collect();
            let text = if lines.is_empty() { "Nothing has changed yet.".to_string() } else { format!("{}\n(* = new since you last looked)", lines.join("\n")) };
            if !keep && num(&changes, "unseen") > 0 {
                api.post("/changes/seen", &json!({}))?;
            }
            out.done(text, json!({ "changes": changes }));
            Ok(())
        }
        Cmd::Summary { client, days, copy } => {
            let summary = api.get(&format!("/clients/{}/summary?days={days}", encode(&client)))?;
            let markdown = str_of(&summary, "markdown").to_string();
            if copy {
                launch::copy_text(&markdown)?;
                out.done("Copied the summary.", json!({ "summary": summary }));
            } else {
                out.done(markdown.trim_end(), json!({ "summary": summary }));
            }
            Ok(())
        }
        Cmd::New(args) => new_task(&api, args, out),
        Cmd::Onboard(args) => onboard(&api, args, out),
        Cmd::OnboardProject(args) => onboard_project(&api, args, out),
        Cmd::NewRepo(args) => new_repo(&api, args, out),
        Cmd::Start { id } => set_status(&api, id, "in_progress", out),
        Cmd::Done { id } => set_status(&api, id, "done", out),
        Cmd::Reopen { id } => set_status(&api, id, "open", out),
        Cmd::Drop { id } => set_status(&api, id, "dropped", out),
        Cmd::Delete { id, yes } => delete_task(&api, id, yes, out),
        Cmd::Focus { id, off } => {
            let task = api.patch(&format!("/tasks/{id}"), &json!({ "focus": !off }))?;
            out.done(format!("{} {}", if off { "Unstarred" } else { "Starred" }, str_of(&task, "title")), json!({ "task": task }));
            Ok(())
        }
        Cmd::Launch(args) => {
            let task = api.get(&format!("/tasks/{}", args.id))?;
            let project = match task.get("project_id").and_then(Value::as_i64) {
                Some(id) => Some(api.get(&format!("/projects/{id}"))?),
                None => None,
            };
            let action = if args.rex { Action::Rex } else if args.editor { Action::Editor } else if args.copy { Action::Copy } else {
                // The app asked for, else the project's, else the one chosen in Settings (asked of the API only when it is needed).
                let asked = args.app.as_deref().or(args.t3.then_some("t3"));
                let setting = if asked.is_some() || project.as_ref().is_some_and(|project| !str_of(project, "agent_app").is_empty()) { None } else { api.get("/settings").ok().map(|settings| str_of(&settings, "agent_app").to_string()) };
                launch::agent_app(asked, project.as_ref(), setting.as_deref())
            };
            // A follow-up on the pull request: the server writes the prompt from what GitHub says (a failing check, an open comment).
            let followup = if args.fix_ci { Some("fix_ci") } else if args.address_review { Some("address_review") } else { None };
            let prompt = match followup {
                Some(kind) => Some(str_of(&api.get(&format!("/tasks/{}/pull-request/prompt?kind={kind}", args.id))?, "prompt").to_string()),
                None => None,
            };
            let extras = launch::Extras { new_thread: args.new, prompt, provider: args.provider, model: args.model, repo: args.repo };
            let outcome = launch::run(action, project.as_ref(), Some(&task), editor.as_deref(), &extras)?;
            // An agent started for a task that is not started yet starts it too, as the server does for a launch from the web app.
            // The agent is already running, so a source that refuses (no in-progress status) only costs a note.
            let starts_task = matches!(action, Action::T3 | Action::Claude | Action::Codex) && followup.is_none()
                && str_of(&task, "state") == "open" && str_of(&task, "kind") != "pr";
            let started = if starts_task { api.patch(&format!("/tasks/{}", args.id), &json!({ "status": "in_progress" })).ok().map(|changed| str_of(&changed, "message").to_string()).filter(|message| !message.is_empty()) } else { None };
            let message = match &started { Some(started) => format!("{}\n{started}", outcome.message), None => outcome.message.clone() };
            out.done(&message, json!({ "message": outcome.message, "url": outcome.url, "started": started }));
            Ok(())
        }
        Cmd::Pr { id, rerun } => pull_request(&api, id, rerun, out),
        Cmd::Open { project, repo } => launch_project(&api, &project, Action::Editor, repo, editor.as_deref(), out),
        Cmd::Biz { command } => {
            match command {
                None => {
                    let found = api.get("/biz/clients")?;
                    if found["connected"].as_bool() != Some(true) {
                        return Err(coded("invalid_input", "Biz is not connected. Run `pm connect biz` (Biz has to be running)"));
                    }
                    let lines: Vec<String> = found["clients"].as_array().cloned().unwrap_or_default().iter().map(|client| {
                        let tie = match (client["client"]["slug"].as_str(), client["suggested"]["slug"].as_str()) {
                            (Some(slug), _) => format!("-> {slug}"),
                            (None, Some(slug)) => format!("(same name as {slug}; `pm biz import` ties them)"),
                            _ => "(not in pm; `pm biz import` creates it)".to_string(),
                        };
                        format!("{:>5}  {:<32} {tie}", str_of(client, "id"), str_of(client, "name"))
                    }).collect();
                    out.done(if lines.is_empty() { "Biz has no clients.".to_string() } else { lines.join("\n") }, json!({ "biz": found }));
                }
                Some(BizSub::Import { ids }) => {
                    let result = api.post("/biz/import", &if ids.is_empty() { json!({}) } else { json!({ "ids": ids }) })?;
                    let names = |key: &str| result[key].as_array().cloned().unwrap_or_default().iter().map(|client| str_of(client, "name").to_string()).collect::<Vec<_>>().join(", ");
                    out.done(format!("Created: {}\nTied to existing clients: {}", Some(names("created")).filter(|text| !text.is_empty()).unwrap_or_else(|| "none".into()),
                        Some(names("linked")).filter(|text| !text.is_empty()).unwrap_or_else(|| "none".into())), json!({ "result": result }));
                }
                Some(BizSub::Link { biz_id, client }) => {
                    let saved = api.patch(&format!("/clients/{}", encode(&client)), &json!({ "biz_client_id": biz_id }))?;
                    out.done(format!("Tied {} to Biz client {biz_id}", str_of(&saved, "name")), json!({ "client": saved }));
                }
                Some(BizSub::Unlink { client }) => {
                    let saved = api.patch(&format!("/clients/{}", encode(&client)), &json!({ "biz_client_id": "" }))?;
                    out.done(format!("Untied {} from Biz", str_of(&saved, "name")), json!({ "client": saved }));
                }
            }
            Ok(())
        }
        Cmd::LinearTies { command } => linear_ties(&api, command, out),
        Cmd::Agenda(args) => agenda(&api, args, out),
        Cmd::Calendars { command } => {
            match command {
                Some(CalendarsSub::Sync) => {
                    let result = api.post("/calendars/sync", &json!({}))?;
                    out.done(format!("{} calendars{}", result["calendars"].as_array().map_or(0, Vec::len),
                        result["problems"].as_array().filter(|list| !list.is_empty()).map(|list| format!("\n{}", list.iter().filter_map(Value::as_str).collect::<Vec<_>>().join("\n"))).unwrap_or_default()), json!({ "result": result }));
                }
                Some(CalendarsSub::Target { id }) => {
                    let found = api.get("/calendars")?;
                    let chosen = match id {
                        Some(id) => Some(found["calendars"].as_array().cloned().unwrap_or_default().into_iter().find(|calendar| num(calendar, "id") == id as i64)
                            .ok_or_else(|| coded("not_found", format!("no calendar {id}; `pm calendars` lists them")))?),
                        None => None,
                    };
                    let target = chosen.as_ref().map(|calendar| json!({ "account_id": calendar["account_id"], "calendar_id": calendar["google_id"] }));
                    api.patch("/planning/settings", &json!({ "target_calendar": target }))?;
                    out.done(match &chosen { Some(calendar) => format!("Planned events will be added to {}", str_of(calendar, "name")), None => "Planned events will go on each account's main calendar".to_string() }, json!({ "target": target }));
                }
                Some(sub @ (CalendarsSub::Use { .. } | CalendarsSub::Ignore { .. })) => {
                    let (ids, used) = match sub { CalendarsSub::Use { ids } => (ids, true), CalendarsSub::Ignore { ids } => (ids, false), _ => unreachable!() };
                    let mut calendars = Vec::new();
                    for id in ids { calendars.push(api.patch(&format!("/calendars/{id}"), &json!({ "include_busy": used }))?); }
                    let names: Vec<&str> = calendars.iter().map(|calendar| str_of(calendar, "name")).collect();
                    out.done(format!("{} {}", if used { "Planning around" } else { "Ignoring" }, names.join(", ")), json!({ "calendars": calendars }));
                }
                None => {
                    let found = api.get("/calendars")?;
                    let lines: Vec<String> = found["calendars"].as_array().cloned().unwrap_or_default().iter().map(|calendar| format!(
                        "{:>3}  {:<6} {:<32} {}{}", num(calendar, "id"), if calendar["include_busy"].as_bool() == Some(true) { "use" } else { "ignore" },
                        str_of(calendar, "name"), str_of(calendar, "account_login"), if calendar["is_target"].as_bool() == Some(true) { "  (planned events go here)" } else { "" })).collect();
                    out.done(if lines.is_empty() { "No calendars. Connect Google with `pm connect google`.".to_string() } else { lines.join("\n") }, json!({ "calendars": found }));
                }
            }
            Ok(())
        }
        Cmd::Planning(args) => planning(&api, args, out),
        Cmd::Search { text } => {
            let found = api.get(&format!("/search{}", query(&[("q", Some(text.join(" ")))])))?;
            let mut lines = Vec::new();
            for task in found["tasks"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("task     {}", task_line(&task).trim_start()));
            }
            for project in found["projects"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("project  {}", project_line(&project).trim_start()));
            }
            for client in found["clients"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("client   {}  {}", str_of(&client, "slug"), str_of(&client, "name")));
            }
            for note in found["notes"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("note     {}", str_of(&note, "file")));
            }
            out.done(if lines.is_empty() { "Nothing found.".to_string() } else { lines.join("\n") }, json!({ "results": found }));
            Ok(())
        }
        Cmd::Go { project, kind } => {
            let session = api.get("/session")?;
            let (entities, notes_paths): (Vec<Value>, Vec<String>) = match project.strip_prefix('@') {
                Some(client) => {
                    let found = api.get(&format!("/clients/{}", encode(client)))?;
                    let path = str_of(&found, "notes_folder").to_string();
                    (found["projects"].as_array().cloned().unwrap_or_default(), vec![path])
                }
                None => {
                    let found = api.get(&format!("/projects/{}", encode(&project)))?;
                    let notes = api.get(&format!("/projects/{}/notes", encode(&project)))?;
                    (vec![found], vec![str_of(&notes, "path").to_string()])
                }
            };
            let found = quick_links(&entities, &notes_paths, &session);
            let wanted: Vec<&(String, String, String)> = found.iter().filter(|(source, _, _)| kind.as_deref().is_none_or(|kind| kind == source)).collect();
            if wanted.is_empty() {
                return Err(coded("not_found", format!("no {} links for {project}", kind.as_deref().unwrap_or("quick"))));
            }
            if kind.is_none() {
                let lines: Vec<String> = wanted.iter().map(|(source, label, url)| format!("{source:<8} {label}  {url}")).collect();
                out.done(lines.join("\n"), json!({ "links": wanted.iter().map(|(source, label, url)| json!({ "source": source, "label": label, "url": url })).collect::<Vec<_>>() }));
                return Ok(());
            }
            for (_, _, url) in &wanted {
                if !std::process::Command::new("open").arg(url).status().map(|status| status.success()).unwrap_or(false) {
                    return Err(coded("launch_failed", format!("could not open {url}")));
                }
            }
            out.done(wanted.iter().map(|(_, label, _)| format!("Opened {label}")).collect::<Vec<_>>().join("\n"), json!({ "opened": wanted.iter().map(|(_, _, url)| url).collect::<Vec<_>>() }));
            Ok(())
        }
        Cmd::Notes { project, list, unlinked } => {
            if unlinked {
                let found = api.get("/notes/unlinked")?;
                let lines: Vec<String> = found.as_array().cloned().unwrap_or_default().iter().map(|item| format!(
                    "{:<40} {:<9} {}", str_of(item, "path"), if str_of(item, "kind") == "dir" { "folder" } else { "document" }, str_of(item, "modified"))).collect();
                out.done(if lines.is_empty() { "Every note belongs to a client.".into() } else { lines.join("\n") }, json!({ "unlinked": found }));
                return Ok(());
            }
            let session = api.get("/session")?;
            let root = session["notes_root"].as_str().ok_or_else(|| coded("invalid_input", "no notes folder is set (NOTES_DIR)"))?;
            let app = session["notes_app"].as_str().unwrap_or("obsidian");
            let open = |url: &str| -> Result<()> {
                let opened = std::process::Command::new("open").arg(url).status().map(|status| status.success()).unwrap_or(false);
                if opened { Ok(()) } else { Err(coded("launch_failed", format!("could not open {url}"))) }
            };
            // A project, or "@client".
            let reference = project.unwrap_or_default();
            let notes = match reference.strip_prefix('@') {
                Some(client) => api.get(&format!("/clients/{}/notes", encode(client)))?,
                None => api.get(&format!("/projects/{}/notes", encode(&reference)))?,
            };
            let path = str_of(&notes, "path").to_string();
            if path.is_empty() {
                return Err(coded("invalid_input", "no notes document or folder yet. Set one with `pm client edit <client> --choose-notes`"));
            }
            let files = notes["files"].as_array().cloned().unwrap_or_default();
            if list {
                let lines: Vec<String> = files.iter().map(|file| format!("{:<44} {}  {}", str_of(file, "file"), str_of(file, "modified"), str_of(file, "title"))).collect();
                out.done(format!("{path}{}\n{}", if notes["fallback"].as_bool() == Some(true) { " (the client's)" } else { "" }, lines.join("\n")), json!({ "notes": notes }));
                return Ok(());
            }
            let full = format!("{}/{}", root.trim_end_matches('/'), path);
            if str_of(&notes, "kind") == "dir" {
                open(&full)?;
                out.done(format!("Opened {path} in Finder"), json!({ "path": full }));
            } else {
                let url = notes_url(app, root, &path, None);
                open(&url)?;
                out.done(format!("Opened {path} in {app}"), json!({ "url": url, "file": path, "app": app }));
            }
            Ok(())
        }
        Cmd::Settings { notes_app, agent_app, clickup_links, linear_links, biz_environment, yes } => {
            let mut changes = json!({});
            if let Some(app) = notes_app { changes["notes_app"] = json!(app); }
            if let Some(app) = agent_app { changes["agent_app"] = json!(app); }
            if let Some(links) = clickup_links { changes["clickup_links"] = json!(links); }
            if let Some(links) = linear_links { changes["linear_links"] = json!(links); }
            if let Some(environment) = biz_environment {
                changes["biz_environment"] = json!(environment);
                changes["force"] = json!(yes);
            }
            let settings = if changes.as_object().is_some_and(|map| map.is_empty()) { api.get("/settings")? } else { api.patch("/settings", &changes)? };
            let choices = settings["notes_apps"].as_array().map(|list| list.iter().filter_map(Value::as_str).collect::<Vec<_>>().join(", ")).unwrap_or_default();
            out.done(format!(
                "Notes app      {}  (one of {choices})\nAgent app      {}  (t3, claude or codex)\nClickUp links  {}  (app or web)\nLinear links   {}  (app or web)\nBiz            {}  (live or local)",
                str_of(&settings, "notes_app"), Some(str_of(&settings, "agent_app")).filter(|app| !app.is_empty()).unwrap_or("t3"), str_of(&settings, "clickup_links"), str_of(&settings, "linear_links"), str_of(&settings, "biz_environment"),
            ), json!({ "settings": settings }));
            Ok(())
        }
        Cmd::Rex { project, repo } => launch_project(&api, &project, Action::Rex, repo, editor.as_deref(), out),
        Cmd::Clients => {
            let clients = api.get("/clients")?;
            let text = clients.as_array().map(|list| list.iter().map(|client| format!(
                "{:<24} {:>3} projects {:>4} open {:>3} in progress",
                str_of(client, "slug"), num(client, "project_count"), num(client, "open_count"), num(client, "active_count"),
            )).collect::<Vec<_>>().join("\n")).filter(|text| !text.is_empty()).unwrap_or_else(|| "No clients.".into());
            out.done(text, json!({ "clients": clients }));
            Ok(())
        }
        Cmd::Note(NoteCmd { command }) => note_command(command, &api, out),
        Cmd::Meeting(args) => meeting(&api, args, out),
        Cmd::Client(ClientCmd { command: ClientSub::Add { name, color, notes, auto_pr } }) => {
            let client = api.post("/clients", &json!({ "name": name, "color": color, "notes_folder": notes, "auto_pr": auto_pr.unwrap_or(false) }))?;
            out.done(format!("Added client {} ({})", str_of(&client, "name"), str_of(&client, "slug")), json!({ "client": client }));
            Ok(())
        }
        Cmd::Client(ClientCmd { command: ClientSub::Edit { client, name, color, notes, choose_notes, choose_notes_folder, instructions, auto_pr, archive, linear_initiative, clickup_workspace } }) => {
            let mut body = json!({});
            if let Some(name) = name { body["name"] = json!(name); }
            if let Some(color) = color { body["color"] = json!(color); }
            if let Some(notes) = notes { body["notes_folder"] = json!(notes); }
            if choose_notes || choose_notes_folder {
                let label = str_of(&api.get(&format!("/clients/{}", encode(&client)))?, "name").to_string();
                body["notes_folder"] = json!(choose_notes_path(&api, if choose_notes { "file" } else { "folder" }, &label)?);
            }
            if let Some(archive) = archive { body["archived"] = json!(archive); }
            if let Some(auto_pr) = auto_pr { body["auto_pr"] = json!(auto_pr); }
            if let Some(instructions) = instructions { body["instructions"] = json!(instructions); }
            if let Some(wanted) = linear_initiative { body["linear_initiative"] = pick_tie(&api, "/accounts/linear/initiatives", "initiatives", "Linear initiative", &wanted)?; }
            if let Some(wanted) = clickup_workspace { body["clickup_workspace"] = pick_tie(&api, "/accounts/clickup/workspaces", "workspaces", "ClickUp workspace", &wanted)?; }
            let client = api.patch(&format!("/clients/{}", encode(&client)), &body)?;
            out.done(format!("Saved client {} ({})", str_of(&client, "name"), str_of(&client, "slug")), json!({ "client": client }));
            Ok(())
        }
        Cmd::Projects { client, status } => {
            let projects = api.get(&format!("/projects{}", query(&[("client", client), ("status", status)])))?;
            let text = projects.as_array().map(|list| list.iter().map(project_line).collect::<Vec<_>>().join("\n"))
                .filter(|text| !text.is_empty()).unwrap_or_else(|| "No projects.".into());
            out.done(text, json!({ "projects": projects }));
            Ok(())
        }
        Cmd::Project(ProjectCmd { command }) => project(&api, command, out),
        Cmd::Sync { source } => {
            let results = api.post("/sync", &json!({ "source": source }))?;
            let text = results.as_object().map(|map| map.iter().map(|(name, result)| format!(
                "{:<9} {} {} tasks{}", name, if result["ok"].as_bool() == Some(true) { "ok  " } else { "FAIL" }, num(result, "count"),
                result.get("message").and_then(Value::as_str).map(|message| format!(" ({message})")).unwrap_or_default(),
            )).collect::<Vec<_>>().join("\n")).unwrap_or_default();
            out.done(text, json!({ "results": results }));
            Ok(())
        }
        Cmd::Agent(args) => agent::run(&api, &config, editor.as_deref(), args.once, out),
        Cmd::Webhooks { source, new_secret, secret, create } => webhooks(&api, source.as_deref(), new_secret, secret, create, out),
        Cmd::Accounts { command: Some(command) } => accounts_command(&api, command, out),
        Cmd::Accounts { command: None } => {
            let listing = api.get("/accounts")?;
            let accounts = listing["accounts"].as_array().cloned().unwrap_or_default();
            let mut lines: Vec<String> = accounts.iter().map(|account| format!("{}  {}", account_line(account), account_status(account))).collect();
            for provider in ["github", "clickup", "linear", "jira"] {
                let status = &listing["providers"][provider];
                if status["token_connect"].as_bool() == Some(true) {
                    if status["oauth"].as_bool() != Some(true) {
                        lines.push(format!("{provider}: TOKEN_ENCRYPTION_KEY is not set, so accounts cannot be kept (see docs/accounts.md)"));
                    }
                } else if status["oauth"].as_bool() != Some(true) {
                    lines.push(format!("{provider}: sign-in not set up (set {}_CLIENT_ID and _CLIENT_SECRET; see docs/accounts.md)", provider.to_uppercase()));
                }
                if status["environment_token"].as_bool() == Some(true) {
                    lines.push(format!("{provider}: the environment token is tried after connected accounts"));
                }
            }
            let text = if lines.is_empty() { "No accounts connected. Run `pm connect github`, `pm connect clickup`, `pm connect linear` or `pm connect jira`.".into() } else { lines.join("\n") };
            out.done(text, json!({ "accounts": listing["accounts"], "providers": listing["providers"] }));
            Ok(())
        }
        Cmd::Connect { provider, no_wait, site, email, token } => connect(&api, &provider, no_wait, JiraLogin { site, email, token }, "Connected", out),
        Cmd::Repos { query, refresh } => {
            let found = api.get(&format!("/accounts/github/repos{}", api::query(&[("refresh", refresh.then(|| "true".into()))])))?;
            let repos: Vec<Value> = found["repos"].as_array().cloned().unwrap_or_default().into_iter()
                .filter(|repo| matches(query.as_deref(), &[str_of(repo, "full_name")])).collect();
            let mut lines: Vec<String> = repos.iter().map(|repo| format!("{:<45} {}{}", str_of(repo, "full_name"),
                if repo["private"].as_bool() == Some(true) { "private, " } else { "" }, str_of(repo, "account"))).collect();
            lines.extend(problems(&found));
            out.done(if lines.is_empty() { "No repositories found.".into() } else { lines.join("\n") }, json!({ "repos": repos, "problems": found["problems"] }));
            Ok(())
        }
        Cmd::Lists { query, refresh } => list_locations(&api, "clickup", query.as_deref(), refresh, "No ClickUp spaces, folders or lists found.", out),
        Cmd::Jira { query, refresh } => list_locations(&api, "jira", query.as_deref(), refresh, "No Jira projects found.", out),
        Cmd::Linear { query, refresh } => list_locations(&api, "linear", query.as_deref(), refresh, "No Linear teams or projects found.", out),
        Cmd::Disconnect { id } => accounts_command(&api, AccountsSub::Delete { id }, out),
    }
}

#[derive(Clone, Copy, PartialEq, Debug)]
enum LoginMethod {
    Browser,
    Device,
    Password,
}

/// How to sign in: a password when asked for (or when a script sets PM_PASSWORD), otherwise the browser, or a code when
/// there is no browser to open.
fn choose_login_method(args: &LoginArgs, env: &dyn Fn(&str) -> Option<String>) -> LoginMethod {
    if args.password || env("PM_PASSWORD").is_some() {
        LoginMethod::Password
    } else if args.device || oauth::looks_headless(env) {
        LoginMethod::Device
    } else {
        LoginMethod::Browser
    }
}

fn login(mut config: Config, args: LoginArgs, out: &Out) -> Result<()> {
    let env = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
    let url = api::normalize_url(&args.url.clone().unwrap_or_else(|| config.url()));
    // Always say which server this is for, since it may have come from a flag, the environment, or an earlier login.
    out.say(format!("Signing in to {url}"));

    // A key or token you already have: saved as it is.
    if let Some(token) = args.token.clone() {
        let api = Api::new(&url, &token);
        let session = api.get("/session")?;
        config.url = Some(url.clone());
        config.token = Some(token);
        config.oauth = None;
        let path = config::save(&config)?;
        out.done(format!("Signed in to {url}. Saved to {}", path.display()), json!({ "url": url, "session": session }));
        return Ok(());
    }

    let label = format!("pm CLI on {}", agent::hostname());
    let method = choose_login_method(&args, &env);
    let (token, oauth_login, email) = match method {
        LoginMethod::Password => {
            let (key, email) = login_with_password(&url, &args, out, &env, &label)?;
            (Some(key), None, email)
        }
        LoginMethod::Browser | LoginMethod::Device => {
            let (login, email) = login_with_oauth(&url, method == LoginMethod::Device, out, &env, &label)?;
            (None, Some(login), email)
        }
    };
    // An earlier browser sign-in is replaced, so end it on the server.
    if let Some(old) = config.oauth.take() {
        oauth::revoke(&Config { url: Some(url.clone()), oauth: Some(old), ..Config::default() });
    }
    config.url = Some(url.clone());
    config.token = token;
    config.oauth = oauth_login;
    config.email = Some(email.clone());
    let path = config::save(&config)?;
    // The background agent reads the settings once, when it starts.
    if agent::restart_if_installed() {
        out.say("Restarted pm agent so it uses this sign-in.");
    }
    // Prove the saved sign-in works.
    let session = Api::for_config(&config).get("/session")?;
    out.done(format!("Signed in as {email}. Saved to {}", path.display()), json!({ "url": url, "email": email, "method": match method { LoginMethod::Browser => "browser", LoginMethod::Device => "device", LoginMethod::Password => "password" }, "session": session }));
    Ok(())
}

/// Signs in through the web page, in the browser or with a code. The tokens are short-lived and renew themselves.
fn login_with_oauth(url: &str, device: bool, out: &Out, env: &dyn Fn(&str) -> Option<String>, label: &str) -> Result<(config::OAuthLogin, String)> {
    let api = Api::bare(url);
    let endpoints = oauth::discover(&api)?;
    let client_id = oauth::register(&api, &endpoints, label)?;
    let tokens = if device {
        let start = oauth::device_start(&api, &endpoints, &client_id)?;
        // These lines are the instructions, so they go to stderr even with --json, which keeps stdout for the result.
        eprintln!("To sign in, open this page on any device:\n\n  {}\n\nand enter the code:\n\n  {}\n", start.verification_uri, start.user_code);
        if let Some(complete) = &start.verification_uri_complete {
            eprintln!("(Or open {complete} directly.) Waiting for you to approve...");
        }
        oauth::device_wait(&api, &endpoints, &client_id, &start)?
    } else {
        oauth::browser_login(&api, &endpoints, &client_id, env("PM_NO_BROWSER").is_none())?
    };
    let email = oauth::email_for(&api, &endpoints, &tokens.access_token).unwrap_or_else(|| "your account".to_string());
    out.say("Approved.");
    Ok((oauth::login_from(&endpoints, &client_id, tokens), email))
}

/// For scripts: trade an email and password for an API key that does not expire (revoke it under Account settings).
fn login_with_password(url: &str, args: &LoginArgs, out: &Out, env: &dyn Fn(&str) -> Option<String>, label: &str) -> Result<(String, String)> {
    let email = match args.email.clone().or_else(|| env("PM_EMAIL")) {
        Some(email) if !email.is_empty() => email,
        _ if out.json => return Err(coded("invalid_input", "pass --email (or set PM_EMAIL): --json never asks questions")),
        _ => {
            eprint!("Email: ");
            let mut typed = String::new();
            std::io::stdin().read_line(&mut typed).context("could not read the email")?;
            typed.trim().to_string()
        }
    };
    let password = match env("PM_PASSWORD") {
        Some(password) => password,
        None if out.json => return Err(coded("invalid_input", "set PM_PASSWORD: --json never asks for a password")),
        None => rpassword::prompt_password("Password: ").context("could not read the password")?,
    };
    let api = Api::bare(url);
    let mut body = json!({ "email": email, "password": password });
    if let Some(otp) = &args.otp {
        body["otp_attempt"] = json!(otp);
    }
    let (status, response) = api.call("POST", "/auth/login", Some(&body), Some(""))?;
    if status != 200 {
        let detail = response.get("error").and_then(Value::as_str).unwrap_or("sign-in failed");
        return Err(coded("unauthorized", format!("{detail}{}", if args.otp.is_none() { " (add --otp CODE if you use two-factor)" } else { "" })));
    }
    let session = response.get("access_token").and_then(Value::as_str).context("the API did not return a session")?.to_string();
    let key = format!("pmk_{}", oauth::make_verifier());
    let (status, response) = api.call("POST", "/auth/api-keys", Some(&json!({ "label": label, "key": key })), Some(&session))?;
    // The session was only needed to make the key.
    let _ = api.call("POST", "/auth/logout", None, Some(&session));
    if status != 201 {
        return Err(anyhow::anyhow!("could not save an API key: {}", response.get("error").and_then(Value::as_str).unwrap_or("HTTP error")));
    }
    Ok((key, email))
}

fn logout(mut config: Config, out: &Out) -> Result<()> {
    oauth::revoke(&config);
    let was = config.email.take();
    config.token = None;
    config.oauth = None;
    let path = config::save(&config)?;
    if agent::restart_if_installed() {
        out.say("Restarted pm agent so it stops using this sign-in.");
    }
    out.done(format!("Signed out{}. Saved {}", was.map(|email| format!(" {email}")).unwrap_or_default(), path.display()), json!({ "signed_out": true }));
    Ok(())
}

/// The lines `from-to` (1-based, inclusive) of a text, or one line `n`.
fn note_lines(content: &str, range: &str) -> Result<String> {
    let bad = || coded("invalid_input", format!("--lines takes a line or a range like 12-20, not {range}"));
    let (from, to) = match range.split_once('-') {
        Some((from, to)) => (from.trim().parse::<usize>().map_err(|_| bad())?, to.trim().parse::<usize>().map_err(|_| bad())?),
        None => { let line = range.trim().parse::<usize>().map_err(|_| bad())?; (line, line) }
    };
    if from == 0 || to < from {
        return Err(bad());
    }
    let picked: Vec<&str> = content.lines().skip(from - 1).take(to - from + 1).collect();
    if picked.is_empty() {
        return Err(coded("invalid_input", format!("the note has no line {from}")));
    }
    Ok(picked.join("\n"))
}

fn note_command(command: NoteSub, api: &Api, out: &Out) -> Result<()> {
    match command {
        NoteSub::Ls { project, client, task } => {
            let path = format!("/notes/pm{}", api::query(&[("project", project.map(|reference| project_id(api, &reference)).transpose()?.map(|id| id.to_string())), ("client", client), ("task", task.map(|id| id.to_string()))]));
            let notes = api.get(&path)?;
            let lines: Vec<String> = notes.as_array().cloned().unwrap_or_default().iter().map(|note| format!(
                "{:>5}  {:<40} {:<28} {:<16} {}", num(note, "id"), str_of(note, "title"), note_tie(note), clock::ago(str_of(note, "updated_at")), str_of(note, "path"))).collect();
            out.done(if lines.is_empty() { "No notes yet. Start one with `pm note new <title>`.".into() } else { lines.join("\n") }, json!({ "notes": notes }));
            Ok(())
        }
        NoteSub::New { title, task, project, client, content } => {
            let project = project.map(|reference| project_id(api, &reference)).transpose()?;
            let note = api.post("/notes/pm", &json!({ "title": title, "task": task, "project": project, "client": client, "content": content }))?;
            out.done(format!("Started note {}, {} ({})", num(&note, "id"), note_tie(&note), str_of(&note, "path")), json!({ "note": note }));
            Ok(())
        }
        NoteSub::Tie { id, task, project, client, none } => {
            let project = project.map(|reference| project_id(api, &reference)).transpose()?;
            let body = if none { json!({ "task": null, "project": null, "client": null }) } else { json!({ "task": task, "project": project, "client": client }) };
            let note = api.put(&format!("/notes/pm/{id}"), &body)?;
            out.done(format!("Note {} is now {} ({})", num(&note, "id"), note_tie(&note), str_of(&note, "path")), json!({ "note": note }));
            Ok(())
        }
        NoteSub::Show { id } => {
            let note = api.get(&format!("/notes/pm/{id}"))?;
            out.done(str_of(&note, "content"), json!({ "note": note }));
            Ok(())
        }
        NoteSub::Outline { id } => {
            let outline = api.get(&format!("/notes/pm/{id}/outline"))?;
            out.done(outline_text(&outline), json!({ "outline": outline }));
            Ok(())
        }
        NoteSub::Rm { id } => {
            let note = api.get(&format!("/notes/pm/{id}"))?;
            api.delete(&format!("/notes/pm/{id}"))?;
            out.done(format!("Deleted {}", str_of(&note, "path")), json!({ "deleted": id }));
            Ok(())
        }
        NoteSub::Sync => {
            let report = pm_notes::sync_folder(api, &notes::today(), true)?;
            out.done(format!("{} ({})", report.summary(), pm_notes::folder()?.display()), json!({ "folder": pm_notes::folder()?, "sent": report.sent, "received": report.received, "deleted_here": report.deleted_here, "deleted_there": report.deleted_there, "moved": report.moved, "conflicts": report.conflicts }));
            Ok(())
        }
        NoteSub::Status => {
            let state = api.get("/notes/sync")?;
            let last = &state["last"];
            let when = if last.is_null() { "never reported (is pm agent running?)".to_string() } else if last["ok"].as_bool() == Some(true) {
                format!("{}, {}", clock::ago(str_of(last, "at")), str_of(last, "summary").trim_end_matches('.').to_lowercase())
            } else {
                format!("failed {}: {}", clock::ago(str_of(last, "at")), str_of(last, "error"))
            };
            let waiting = state["waiting"].as_i64().map_or("unknown".to_string(), |count| count.to_string());
            let copies = state["conflict_copies"].as_i64().unwrap_or(0);
            let text = format!(
                "Agent      {}\nLast sync  {when}\nWaiting    {waiting} of {} notes\nConflicts  {}",
                if state["agent"]["online"].as_bool() == Some(true) { format!("running on {}", str_of(&state["agent"], "host")) } else { "not running (pm agent install)".into() },
                num(&state, "notes"),
                if copies == 0 { "none".to_string() } else { format!("{copies} conflict cop{} to merge and delete (named \"… (conflict date).md\")", if copies == 1 { "y" } else { "ies" }) },
            );
            out.done(text, json!({ "sync": state }));
            Ok(())
        }
        NoteSub::Tasks { id, text, lines, create, project, due } => {
            let note = api.get(&format!("/notes/pm/{id}"))?;
            let selection = match (text, lines) {
                (Some(text), _) => text,
                (None, Some(range)) => note_lines(str_of(&note, "content"), &range)?,
                (None, None) => str_of(&note, "content").to_string(),
            };
            let asked = api.post(&format!("/notes/pm/{id}/tasks"), &json!({ "selection": selection }))?;
            let launch = num(&asked, "id");
            out.say("Asking AI (through pm agent)…");
            let started = std::time::Instant::now();
            let answer = loop {
                let answer = api.get(&format!("/notes/pm/suggestions/{launch}"))?;
                match str_of(&answer, "status") {
                    "done" => break answer,
                    "failed" | "expired" => return Err(anyhow::anyhow!("{}", str_of(&answer, "message"))),
                    _ if started.elapsed() > std::time::Duration::from_secs(300) => return Err(anyhow::anyhow!("AI did not answer within five minutes")),
                    _ => std::thread::sleep(std::time::Duration::from_secs(2)),
                }
            };
            let tasks = answer["tasks"].as_array().cloned().unwrap_or_default();
            if tasks.is_empty() {
                out.done("AI found no tasks in that passage.", json!({ "tasks": tasks }));
                return Ok(());
            }
            if !create {
                let list: Vec<String> = tasks.iter().enumerate().map(|(index, task)| {
                    let body = str_of(task, "body");
                    format!("{}. {}{}", index + 1, str_of(task, "title"), if body.is_empty() { String::new() } else { format!("\n   {}", body.replace('\n', "\n   ")) })
                }).collect();
                out.done(format!("{}\n\nAdd --create to make them.", list.join("\n")), json!({ "tasks": tasks }));
                return Ok(());
            }
            let target = match project {
                Some(reference) => project_id(api, &reference)?,
                None => answer["project"]["id"].as_i64().or_else(|| note["project"]["id"].as_i64())
                    .ok_or_else(|| coded("invalid_input", "the note is not in a project's folder: say which with --project"))?,
            };
            let days = task_due_days(&due, tasks.len(), &today())?;
            let mut made = Vec::new();
            for (task, day) in tasks.iter().zip(days) {
                let mut body = json!({ "project": target, "title": str_of(task, "title"), "body": str_of(task, "body") });
                if let Some(day) = day { body["due_date"] = json!(day); }
                let created = api.post("/tasks", &body)?;
                out.say(str_of(&created, "message"));
                made.push(created);
            }
            out.done(format!("Created {} task{}", made.len(), if made.len() == 1 { "" } else { "s" }), json!({ "created": made }));
            Ok(())
        }
    }
}

/// What a note is tied to, in a few words: "task SDC-19", "project Site rebuild", "client Acme Co", "standalone".
/// What sits beside a note, as a tree: its client (or project), the projects and their open tasks.
fn outline_text(outline: &Value) -> String {
    if outline["client"].is_null() {
        return "This note is not tied to a client, so there are no projects or tasks to show.".into();
    }
    let task_line = |task: &Value, indent: &str| format!("{indent}{:<12} {}{}", str_of(task, "external_id"), str_of(task, "title"),
        if str_of(task, "due_date").is_empty() { String::new() } else { format!("  (due {})", str_of(task, "due_date")) });
    let mut lines = vec![if outline["project"].is_null() { str_of(&outline["client"], "name").to_string() } else { format!("{} · {}", str_of(&outline["client"], "name"), str_of(&outline["project"], "name")) }];
    for project in outline["projects"].as_array().cloned().unwrap_or_default() {
        lines.push(format!("  {} ({})", str_of(&project, "name"), str_of(&project, "status")));
        let tasks = project["tasks"].as_array().cloned().unwrap_or_default();
        if tasks.is_empty() { lines.push("    No open tasks".into()); }
        lines.extend(tasks.iter().map(|task| task_line(task, "    ")));
    }
    let loose = outline["tasks"].as_array().cloned().unwrap_or_default();
    if !loose.is_empty() {
        lines.push("  No project".into());
        lines.extend(loose.iter().map(|task| task_line(task, "    ")));
    }
    lines.join("\n")
}

fn meeting(api: &Api, args: MeetingArgs, out: &Out) -> Result<()> {
    let project = args.project.map(|reference| project_id(api, &reference)).transpose()?;
    let note = api.post("/workflows/meeting", &json!({ "client": args.client, "project": project, "title": args.title, "date": args.date }))?;
    out.done(format!("Started note {}, {} ({})", num(&note, "id"), note_tie(&note), str_of(&note, "path")), json!({ "note": note }));
    Ok(())
}

fn note_tie(note: &Value) -> String {
    match str_of(note, "tie") {
        "task" => format!("task {}", str_of(&note["task"], "external_id")),
        "project" => format!("project {}", str_of(&note["project"], "name")),
        "client" => format!("client {}", str_of(&note["client"], "name")),
        _ => "standalone".into(),
    }
}

/// A project's id from its id, slug or client/slug.
fn project_id(api: &Api, reference: &str) -> Result<i64> {
    let project = api.get(&format!("/projects/{}", encode(reference)))?;
    project["id"].as_i64().ok_or_else(|| coded("not_found", format!("no project {reference}")))
}

fn notes_push(config: &Config, api: &Api, out: &Out) -> Result<()> {
    let folder = notes::folder(config).ok_or_else(|| coded("invalid_input", "no notes folder: run `pm config --notes <folder>` (or set PM_NOTES_DIR)"))?;
    if !notes::wanted(api) {
        return Err(coded("conflict", "this pm reads the notes folder directly, so there is nothing to send"));
    }
    let found = notes::collect(&folder);
    let result = notes::push(api, &folder, &found)?;
    out.done(
        format!("Sent {} notes from {} ({} changed, {} removed)", num(&result, "files"), folder.display(), num(&result, "written"), num(&result, "removed")),
        json!({ "result": result }),
    );
    Ok(())
}

/// One line for a source's webhook: live, waiting for its first event, or not set up.
fn webhook_state(hook: &Value) -> String {
    if hook["live"].as_bool() == Some(true) {
        format!("live, last event {} ({} so far)", clock::ago(str_of(hook, "seen_at")), num(hook, "count"))
    } else if hook["secret_set"].as_bool() == Some(true) {
        "set up, waiting for the first event".into()
    } else {
        "not set up (the timed sync is used)".into()
    }
}

fn webhooks(api: &Api, source: Option<&str>, new_secret: bool, secret: Option<String>, create: bool, out: &Out) -> Result<()> {
    if let Some(source) = source.filter(|source| !["github", "clickup", "linear", "jira"].contains(source)) {
        return Err(coded("invalid_input", format!("{source} is not github, clickup, linear or jira")));
    }
    if (new_secret || secret.is_some() || create) && source.is_none() {
        return Err(coded("invalid_input", "say which source: github, clickup, linear or jira"));
    }
    if create && !matches!(source, Some("clickup" | "linear")) {
        return Err(coded("invalid_input", "--create is for clickup and linear, where pm makes the webhook through their API"));
    }
    if new_secret && secret.is_none() && matches!(source, Some("linear" | "clickup")) {
        return Err(coded("invalid_input", if source == Some("linear") { "Linear makes its own signing secret: add the webhook in Linear, then run `pm webhooks linear --secret <secret>` with the one it shows, or let pm make it with `pm webhooks linear --create`" } else { "ClickUp makes its own signing secret: run `pm webhooks clickup --create`" }));
    }
    if let (Some(source), true) = (source, new_secret || secret.is_some()) {
        let made = api.post(&format!("/webhooks/{source}/secret"), &json!({ "secret": secret }))?;
        let kept = secret.is_some();
        out.done(format!("Send {source} webhooks to\n  {}\n{}\nAdd it at {source} (see docs/sources.md), with content type application/json.",
            str_of(&made, "url"), if kept { "The secret you gave is now what pm checks.".to_string() } else { format!("Signing secret (shown once)\n  {}", str_of(&made, "secret")) }), json!({ "webhook": made }));
        return Ok(());
    }
    if create {
        let made = api.post(&format!("/webhooks/{}/create", source.unwrap_or("clickup")), &json!({}))?;
        let list = |key: &str| made[key].as_array().cloned().unwrap_or_default().iter().filter_map(|item| item.as_str().map(String::from)).collect::<Vec<_>>();
        out.done(format!("Created for: {}\nCould not: {}", if list("made").is_empty() { "nothing".into() } else { list("made").join(", ") }, if list("problems").is_empty() { "nothing".into() } else { list("problems").join("; ") }), json!({ "result": made }));
        return Ok(());
    }
    let listing = api.get("/webhooks")?;
    let hooks: Vec<Value> = listing["webhooks"].as_array().cloned().unwrap_or_default().into_iter().filter(|hook| source.is_none_or(|source| str_of(hook, "source") == source)).collect();
    let text = hooks.iter().map(|hook| format!("{:<8} {}\n         {}", str_of(hook, "source"), webhook_state(hook), str_of(hook, "url"))).collect::<Vec<_>>().join("\n");
    out.done(format!("{text}\n\nWithout a webhook, a source is read every {} minutes; with one working, every {}.", num(&listing, "interval_minutes"), num(&listing, "fallback_minutes")), json!({ "webhooks": hooks }));
    Ok(())
}

fn status(api: &Api, out: &Out) -> Result<()> {
    let session = api.get("/session")?;
    let overview = api.get("/overview")?;
    let hooks = api.get("/webhooks").map(|listing| listing["webhooks"].as_array().cloned().unwrap_or_default()).unwrap_or_default();
    let agent = &overview["agent"];
    let counts = &overview["counts"];
    let sources = ["markdown", "github", "clickup", "linear", "jira"].iter().map(|source| {
        let run = overview["sync"].as_array().and_then(|runs| runs.iter().find(|run| run["source"] == *source));
        let set_up = session["sources"][source].as_bool() == Some(true);
        let state = match run {
            _ if !set_up => "not set up".to_string(),
            Some(run) if run["ok"].as_bool() == Some(true) && *source == "markdown" => format!("ok, synced {}", clock::ago(str_of(run, "finished_at"))),
            Some(run) if run["ok"].as_bool() == Some(true) => format!("ok, {} tasks, synced {}", num(run, "item_count"), clock::ago(str_of(run, "finished_at"))),
            Some(run) => format!("problem: {}", str_of(run, "message")),
            None => "not synced yet".into(),
        };
        let mut lines = vec![format!("  {source:<9} {state}")];
        if let Some(run) = run {
            for problem in run["problems"].as_array().cloned().unwrap_or_default() {
                lines.push(format!("            - {}: {}{}", Some(str_of(&problem, "name")).filter(|name| !name.is_empty()).unwrap_or(str_of(&problem, "scope")), str_of(&problem, "message"),
                    Some(str_of(&problem, "last_ok_at")).filter(|when| !when.is_empty()).map(|when| format!(" (last worked {})", clock::ago(&when))).unwrap_or_default()));
            }
            if let Some(hook) = hooks.iter().find(|hook| str_of(hook, "source") == *source) {
                lines.push(format!("            live updates: {}", webhook_state(hook)));
            }
            if run["rate_remaining"].is_number() {
                let low = num(run, "rate_remaining") < 50;
                lines.push(format!("            API allowance: {}{} requests left{}", num(run, "rate_remaining"), if run["rate_limit"].is_number() { format!(" of {}", num(run, "rate_limit")) } else { String::new() }, if low { "  (nearly out)" } else { "" }));
            }
        }
        lines.join("\n")
    }).collect::<Vec<_>>().join("\n");
    let text = format!(
        "API     {}\nNotes   {}\nSources\n{sources}\nAgent   {}\nTasks   {} open, {} in progress, {} focus",
        api.site(),
        session["notes_root"].as_str().unwrap_or("not set"),
        if agent["online"].as_bool() == Some(true) { format!("running on {}", str_of(agent, "host")) } else { "not running (pm agent install)".into() },
        num(counts, "open"), num(counts, "active"), num(counts, "focus"),
    );
    out.done(text, json!({ "url": api.site(), "session": session, "counts": counts, "agent": agent, "sync": overview["sync"] }));
    Ok(())
}

/// "   3 github   octo (Octo Cat)"
fn account_line(account: &Value) -> String {
    let name = str_of(account, "name");
    let login = str_of(account, "login");
    let extra = if name.is_empty() || name == login { String::new() } else { format!(" ({name})") };
    format!("{:>4} {:<8} {login}{extra}", num(account, "id"), str_of(account, "provider"))
}

/// Whether an account works: "connected", "needs reconnecting (why)", "disabled" or "not checked yet".
fn account_status(account: &Value) -> String {
    if account["disabled"].as_bool() == Some(true) {
        return "disabled".into();
    }
    match str_of(account, "status") {
        "ok" => "connected".into(),
        "needs_reconnect" => match str_of(account, "status_message") {
            "" => "needs reconnecting".into(),
            why => format!("needs reconnecting: {why}"),
        },
        _ => "not checked yet".into(),
    }
}

/// `pm accounts check|reconnect|enable|disable|delete <id>`.
fn accounts_command(api: &Api, command: AccountsSub, out: &Out) -> Result<()> {
    let find = |id: u64| -> Result<Value> {
        api.get("/accounts")?["accounts"].as_array().and_then(|list| list.iter().find(|account| num(account, "id") == id as i64).cloned())
            .ok_or_else(|| coded("not_found", format!("no account {id}. See `pm accounts`")))
    };
    // Signing in again is connecting again: Jira with the site and email it already has, the others through the provider's page.
    let reconnect = |account: &Value, no_wait: bool, token: Option<String>| -> Result<()> {
        let jira = JiraLogin { site: Some(str_of(account, "name").to_string()), email: Some(str_of(account, "login").to_string()), token };
        connect(api, str_of(account, "provider"), no_wait, if str_of(account, "provider") == "jira" { jira } else { JiraLogin { site: None, email: None, token: None } }, "Reconnected", out)
    };
    match command {
        AccountsSub::Check { id } => {
            let account = find(id)?;
            let result = api.post(&format!("/accounts/{id}/check"), &json!({}))?;
            let line = format!("{}  {}", account_line(&account), account_status(&result["account"]));
            match str_of(&result, "status") {
                "ok" => out.done(line, json!({ "account": result["account"], "status": "ok" })),
                "needs_reconnect" => out.done(format!("{line}\nRun `pm accounts reconnect {id}` to sign in again."), json!({ "account": result["account"], "status": "needs_reconnect", "message": result["message"] })),
                _ => return Err(coded("error", str_of(&result, "message").to_string())),
            }
            Ok(())
        }
        AccountsSub::Reconnect { id, no_wait, token } => reconnect(&find(id)?, no_wait, token),
        AccountsSub::Enable { id, no_wait, token } => {
            let account = find(id)?;
            let result = api.post(&format!("/accounts/{id}/enable"), &json!({}))?;
            if result["working"].as_bool() == Some(true) {
                out.done(format!("Enabled {}", account_line(&account).trim()), json!({ "account": result["account"] }));
                return Ok(());
            }
            out.say(format!("{} no longer works ({}). Signing in again…", account_line(&account).trim(), str_of(&result, "message")));
            reconnect(&account, no_wait, token)
        }
        AccountsSub::Disable { id } => {
            let account = find(id)?;
            let result = api.post(&format!("/accounts/{id}/disable"), &json!({}))?;
            out.done(format!("Disabled {}. pm stops using it until you run `pm accounts enable {id}`.", account_line(&account).trim()), json!({ "account": result["account"] }));
            Ok(())
        }
        AccountsSub::Delete { id } => {
            let account = find(id)?;
            api.delete(&format!("/accounts/{id}"))?;
            out.done(format!("Deleted {}", account_line(&account).trim()), json!({ "removed": account }));
            Ok(())
        }
    }
}

/// Opens the provider's sign-in page; the web app finishes it. Then waits (up to five minutes) for the account to appear.
/// What Jira needs to connect: it has no sign-in page, so a site, an email and an API token are given instead.
struct JiraLogin {
    site: Option<String>,
    email: Option<String>,
    token: Option<String>,
}

/// `done` is what the result says it did ("Connected" or "Reconnected").
fn connect(api: &Api, provider: &str, no_wait: bool, jira: JiraLogin, done: &str, out: &Out) -> Result<()> {
    if !["github", "clickup", "linear", "jira", "google", "biz"].contains(&provider) {
        return Err(coded("invalid_input", "connect github, clickup, linear, jira, google or biz"));
    }
    if provider == "jira" {
        let site = jira.site.filter(|site| !site.trim().is_empty()).ok_or_else(|| coded("invalid_input", "Jira needs --site, such as acme or acme.atlassian.net"))?;
        let email = jira.email.filter(|email| !email.trim().is_empty()).ok_or_else(|| coded("invalid_input", "Jira needs --email, the address of your Atlassian account"))?;
        let token = match jira.token.filter(|token| !token.trim().is_empty()) {
            Some(token) => token,
            None => rpassword::prompt_password("Jira API token: ").context("could not read the API token (pass --token)")?,
        };
        let made = api.post("/accounts/jira/token", &json!({ "site": site, "email": email, "token": token }))?;
        out.done(format!("{done} {}", account_line(&made["account"]).trim()), json!({ "account": made["account"] }));
        return Ok(());
    } else if jira.site.is_some() || jira.email.is_some() || jira.token.is_some() {
        return Err(coded("invalid_input", "--site, --email and --token are for `pm connect jira`"));
    }
    // An account is new when its id is, or (when signing in to one that exists again) when its last check is.
    let seen = |listing: &Value| -> Vec<(i64, String)> { listing["accounts"].as_array().map(|list| list.iter().map(|account| (num(account, "id"), str_of(account, "checked_at").to_string())).collect()).unwrap_or_default() };
    let before = seen(&api.get("/accounts")?);
    let started = api.post(&format!("/accounts/{provider}/authorize"), &json!({ "return_to": "/accounts" }))?;
    let url = str_of(&started, "url").to_string();
    if no_wait {
        out.done(format!("Open this link to sign in:\n{url}"), json!({ "url": url }));
        return Ok(());
    }
    if std::process::Command::new("open").arg(&url).status().map(|status| !status.success()).unwrap_or(true) {
        out.say(format!("Open this link to sign in:\n{url}"));
    } else {
        out.say("Finish signing in in your browser…");
    }
    for _ in 0..150 {
        std::thread::sleep(std::time::Duration::from_secs(2));
        let listing = api.get("/accounts")?;
        let found = listing["accounts"].as_array().and_then(|list| list.iter()
            .find(|account| str_of(account, "provider") == provider && !before.contains(&(num(account, "id"), str_of(account, "checked_at").to_string()))).cloned());
        if let Some(account) = found {
            out.done(format!("{done} {}", account_line(&account).trim()), json!({ "account": account }));
            return Ok(());
        }
    }
    Err(coded("error", "gave up waiting for the sign-in. Run `pm accounts` to check, or try again"))
}

/// `pm linear-ties`: what Linear has and what pm follows of it, and making a pm project or client from a Linear one.
fn linear_ties(api: &Api, command: Option<LinearSub>, out: &Out) -> Result<()> {
    let found = api.get("/linear/overview")?;
    if found["connected"].as_bool() != Some(true) {
        return Err(coded("invalid_input", "No Linear account is connected. Run `pm connect linear`"));
    }
    let projects = found["projects"].as_array().cloned().unwrap_or_default();
    let initiatives = found["initiatives"].as_array().cloned().unwrap_or_default();
    match command {
        None => out.done(linear_ties_text(&found), json!({ "linear": found })),
        Some(LinearSub::Project { linear_project, client, name }) => {
            let keyed: Vec<Value> = projects.iter().map(|project| { let mut item = project.clone(); item["id"] = project["slug_id"].clone(); item }).collect();
            let chosen = match_tie(&keyed, "Linear project", &linear_project).map_err(|message| coded("invalid_input", message))?;
            if let Some(own) = chosen["pm_projects"].as_array().and_then(|list| list.first()) {
                return Err(coded("invalid_input", format!("{} is already followed by {}/{}", str_of(chosen, "name"), str_of(own, "client_slug"), str_of(own, "name"))));
            }
            let client = client.or_else(|| chosen["suggested_client"]["slug"].as_str().map(str::to_string))
                .ok_or_else(|| coded("invalid_input", "Say which client it is for: --client <client>"))?;
            let mut body = json!({ "client": client, "name": name.unwrap_or_else(|| str_of(chosen, "name").to_string()), "linear_targets": [format!("project:{}", str_of(chosen, "slug_id"))] });
            if !chosen["account_id"].is_null() { body["linear_account"] = chosen["account_id"].clone(); }
            let project = api.post("/projects", &body)?;
            out.done(format!("Added {}, following the Linear project {}", project_line(&project), str_of(chosen, "name")), json!({ "project": project }));
        }
        Some(LinearSub::Client { initiative, name }) => {
            let chosen = match_tie(&initiatives, "Linear initiative", &initiative).map_err(|message| coded("invalid_input", message))?;
            if let Some(slug) = chosen["client"]["slug"].as_str() {
                return Err(coded("invalid_input", format!("{} is already tied to {slug}", str_of(chosen, "name"))));
            }
            let client = api.post("/clients", &json!({
                "name": name.unwrap_or_else(|| str_of(chosen, "name").to_string()),
                "linear_initiative": { "id": chosen["id"], "name": chosen["name"], "url": chosen["url"] }
            }))?;
            out.done(format!("Added client {} ({}), tied to the Linear initiative {}", str_of(&client, "name"), str_of(&client, "slug"), str_of(chosen, "name")), json!({ "client": client }));
        }
    }
    Ok(())
}

/// The lines `pm linear-ties` prints: each Linear project and initiative, and what in pm is tied to it.
fn linear_ties_text(found: &Value) -> String {
    let list = |value: &Value| value.as_array().cloned().unwrap_or_default();
    let names = |value: &Value| list(value).iter().map(|item| format!("{}/{}", str_of(item, "client_slug"), str_of(item, "name"))).collect::<Vec<_>>().join(", ");
    let mut lines = vec!["Projects".to_string()];
    for project in list(&found["projects"]) {
        let tie = if !list(&project["pm_projects"]).is_empty() {
            format!("-> {}", names(&project["pm_projects"]))
        } else {
            let through = if list(&project["via_team"]).is_empty() { String::new() } else { format!("; read through its team by {}", names(&project["via_team"])) };
            format!("not in pm{through}; `pm linear-ties project {}`", str_of(&project, "slug_id"))
        };
        lines.push(format!("  {:<30} {:<12} {tie}", str_of(&project, "name"), str_of(&project, "status")));
    }
    lines.push("Initiatives".to_string());
    for initiative in list(&found["initiatives"]) {
        let tie = match initiative["client"]["slug"].as_str() {
            Some(slug) => format!("-> {slug}"),
            None => format!("not in pm; `pm linear-ties client \"{}\"`", str_of(&initiative, "name")),
        };
        lines.push(format!("  {:<30} {:<12} {tie}", str_of(&initiative, "name"), str_of(&initiative, "status")));
    }
    lines.join("\n")
}

/// What to tie a client to (a Linear initiative, a ClickUp workspace), as the API takes it: matched by id or by part of
/// its name; Null for "none" or "".
fn pick_tie(api: &Api, path: &str, key: &str, what: &str, wanted: &str) -> Result<Value> {
    if wanted.is_empty() || wanted.eq_ignore_ascii_case("none") { return Ok(Value::Null); }
    let found = api.get(path)?;
    let all = found[key].as_array().cloned().unwrap_or_default();
    match match_tie(&all, what, wanted) {
        Ok(item) => Ok(json!({ "id": item["id"], "name": item["name"], "url": item["url"] })),
        Err(message) => Err(coded("invalid_input", match found["problems"].as_array().and_then(|list| list.first()).and_then(Value::as_str) {
            Some(problem) if all.is_empty() => problem.to_string(),
            _ => message,
        })),
    }
}

fn match_tie<'a>(all: &'a [Value], what: &str, wanted: &str) -> std::result::Result<&'a Value, String> {
    if let Some(exact) = all.iter().find(|item| str_of(item, "id") == wanted) { return Ok(exact); }
    let lower = wanted.to_lowercase();
    let matches: Vec<&Value> = all.iter().filter(|item| str_of(item, "name").to_lowercase().contains(&lower)).collect();
    let names = |list: &[&Value]| list.iter().map(|item| str_of(item, "name")).collect::<Vec<_>>().join("; ");
    match matches.as_slice() {
        [only] => Ok(only),
        [] => Err(format!("No {what} matches \"{wanted}\". Yours: {}", names(&all.iter().collect::<Vec<_>>()))),
        _ => Err(format!("\"{wanted}\" matches more than one {what}: {}", names(&matches))),
    }
}

/// The destination whose label contains `wanted` (case-insensitive); an error naming the choices when none or several do.
fn pick_destination<'a>(destinations: &'a [Value], wanted: Option<&str>) -> Result<&'a Value> {
    let Some(wanted) = wanted else { return destinations.first().ok_or_else(|| coded("invalid_input", "This project has nowhere to make tasks")) };
    let wanted = wanted.to_lowercase();
    let matches: Vec<&Value> = destinations.iter().filter(|item| str_of(item, "label").to_lowercase().contains(&wanted)).collect();
    match matches.as_slice() {
        [only] => Ok(only),
        [] => Err(coded("invalid_input", format!("No destination matches \"{wanted}\". Run `pm new -p <project> --destinations` to see them"))),
        _ => Err(coded("invalid_input", format!("\"{wanted}\" matches more than one: {}", matches.iter().map(|item| str_of(item, "label")).collect::<Vec<_>>().join("; ")))),
    }
}

fn new_task(api: &Api, args: NewArgs, out: &Out) -> Result<()> {
    let found = api.get(&format!("/projects/{}/destinations", encode(&args.project)))?;
    let destinations = found["destinations"].as_array().cloned().unwrap_or_default();
    if args.destinations {
        let text = if destinations.is_empty() { "This project has nowhere to make tasks yet: connect it to GitHub, ClickUp or Linear. (pm reads and changes Jira issues but cannot make them.)".to_string() } else { destinations.iter().map(|item| str_of(item, "label").to_string()).collect::<Vec<_>>().join("\n") };
        out.done(text, json!({ "destinations": destinations, "problems": found["problems"] }));
        return Ok(());
    }
    let title = args.title.as_deref().map(str::trim).filter(|title| !title.is_empty()).ok_or_else(|| coded("invalid_input", "Give the task a title: pm new \"Fix the nav\" -p client/project"))?;
    let mut body = json!({ "project": args.project, "title": title, "assign_to_me": !args.unassigned });
    if let Some(text) = &args.body { body["body"] = json!(text); }
    if let Some(when) = &args.due {
        // Today, tomorrow, monday, +N or a date, as `pm due` takes them; "none" is the same as leaving it out.
        if let Some(day) = plan_day(when, &today())? { body["due_date"] = json!(day); }
    }
    // Only chosen when asked; otherwise the API uses the project's first.
    if args.destination.is_some() {
        let chosen = pick_destination(&destinations, args.destination.as_deref())?;
        body["destination"] = json!({ "source": chosen["source"], "kind": chosen["kind"], "id": chosen["id"] });
    }
    let task = api.post("/tasks", &body)?;
    let message = task.get("message").and_then(Value::as_str).unwrap_or("Created");
    out.done(format!("{}\n{message}", task_line(&task)), json!({ "task": task }));
    Ok(())
}

/// The Linear team to make the project in: the one named by `wanted` (its key, or part of its name), or the only one there is.
fn pick_team(api: &Api, wanted: Option<&str>) -> Result<Value> {
    let found = api.get("/accounts/linear/locations")?;
    let teams: Vec<Value> = found["locations"].as_array().cloned().unwrap_or_default().into_iter().filter(|item| str_of(item, "kind") == "team").collect();
    let names = |list: &[&Value]| list.iter().map(|item| format!("{} ({})", str_of(item, "name"), str_of(item, "id"))).collect::<Vec<_>>().join("; ");
    let all: Vec<&Value> = teams.iter().collect();
    let pick = |list: Vec<&Value>, message: String| match list.as_slice() { [only] => Ok((*only).clone()), _ => Err(coded("invalid_input", message)) };
    match wanted {
        None if teams.is_empty() => Err(coded("invalid_input", found["problems"].as_array().and_then(|list| list.first()).and_then(Value::as_str).unwrap_or("No Linear teams found. Connect a Linear account with `pm connect linear`").to_string())),
        None => pick(all.clone(), format!("Which Linear team? Pass --team: {}", names(&all))),
        Some(wanted) => {
            let lower = wanted.to_lowercase();
            if let Some(exact) = teams.iter().find(|item| str_of(item, "id").to_lowercase() == lower) { return Ok(exact.clone()); }
            let matching: Vec<&Value> = teams.iter().filter(|item| str_of(item, "name").to_lowercase().contains(&lower)).collect();
            let message = if matching.is_empty() { format!("No Linear team matches \"{wanted}\". Yours: {}", names(&all)) } else { format!("\"{wanted}\" matches more than one Linear team: {}", names(&matching)) };
            pick(matching, message)
        }
    }
}

/// The `new_github_repo` an onboarding request carries, when --github-repo was given.
fn repo_request(flags: &RepoFlags) -> Option<Value> {
    let name = flags.github_repo.as_deref()?.trim();
    let mut repo = json!({ "private": !flags.public });
    if !name.is_empty() { repo["name"] = json!(name); }
    if let Some(owner) = flags.github_owner.as_deref().map(str::trim).filter(|owner| !owner.is_empty()) { repo["owner"] = json!(owner); }
    Some(repo)
}

/// The lines onboarding prints for what it made at Linear and GitHub.
fn onboarded_lines(made: &Value) -> Vec<String> {
    let mut lines = vec![str_of(made, "message").to_string()];
    for (label, value) in [("Linear initiative", &made["linear"]["initiative"]), ("Linear project", &made["linear"]["project"]), ("GitHub repository", &made["github"]["repo"])] {
        if !value.is_null() { lines.push(format!("{label:<18} {}", str_of(value, "url"))); }
    }
    lines
}

fn onboard(api: &Api, args: OnboardArgs, out: &Out) -> Result<()> {
    let mut body = json!({ "name": args.name, "management": args.management });
    if let Some(repo) = repo_request(&args.repo) {
        if args.project.as_deref().map(str::trim).filter(|project| !project.is_empty()).is_none() {
            return Err(coded("invalid_input", "A repository is made for the first project: give one with -p \"<project>\""));
        }
        body["new_github_repo"] = repo;
    }
    if let Some(project) = args.project.as_deref().map(str::trim).filter(|project| !project.is_empty()) {
        body["project_name"] = json!(project);
        if args.management == "internal" {
            let team = pick_team(api, args.team.as_deref())?;
            body["linear_team"] = team["id"].clone();
            if !team["account_id"].is_null() { body["linear_account"] = team["account_id"].clone(); }
        }
    }
    let made = api.post("/onboarding", &body)?;
    out.done(onboarded_lines(&made).join("\n"), made);
    Ok(())
}

fn onboard_project(api: &Api, args: OnboardProjectArgs, out: &Out) -> Result<()> {
    let team = pick_team(api, args.team.as_deref())?;
    let mut body = json!({ "kind": "project", "client": args.client, "project_name": args.name, "linear_team": team["id"] });
    if !team["account_id"].is_null() { body["linear_account"] = team["account_id"].clone(); }
    if let Some(repo) = repo_request(&args.repo) { body["new_github_repo"] = repo; }
    let made = api.post("/onboarding", &body)?;
    out.done(onboarded_lines(&made).join("\n"), made);
    Ok(())
}

/// `pm new-repo`: makes a GitHub repository (or, with --owners, lists where one can be made).
fn new_repo(api: &Api, args: NewRepoArgs, out: &Out) -> Result<()> {
    if args.owners {
        let found = api.get("/accounts/github/owners")?;
        let owners = found["owners"].as_array().cloned().unwrap_or_default();
        let mut lines: Vec<String> = owners.iter().map(|owner| format!("{:<30} {}{}", str_of(owner, "login"),
            if str_of(owner, "kind") == "org" { "organization" } else { "personal account" },
            if str_of(owner, "account").is_empty() || str_of(owner, "account") == str_of(owner, "login") { String::new() } else { format!(" (via {})", str_of(owner, "account")) })).collect();
        lines.extend(problems(&found));
        out.done(if lines.is_empty() { "No GitHub account is connected. Run `pm connect github`.".into() } else { lines.join("\n") }, json!({ "owners": owners, "problems": found["problems"] }));
        return Ok(());
    }
    let name = args.name.as_deref().map(str::trim).filter(|name| !name.is_empty()).ok_or_else(|| coded("invalid_input", "Give the repository a name: pm new-repo my-site"))?;
    let mut body = json!({ "name": name, "private": !args.public });
    if let Some(owner) = args.owner.as_deref().map(str::trim).filter(|owner| !owner.is_empty()) { body["owner"] = json!(owner); }
    if let Some(description) = args.description.as_deref().map(str::trim).filter(|text| !text.is_empty()) { body["description"] = json!(description); }
    if let Some(project) = &args.project { body["project"] = json!(project); }
    let made = api.post("/github/repos", &body)?;
    out.done(format!("{}\n{}", str_of(&made, "message"), str_of(&made["repo"], "url")), made);
    Ok(())
}

/// A description read from a file, or from standard input for `-`.
fn read_description(path: &str) -> Result<String> {
    use std::io::Read;
    if path == "-" {
        let mut text = String::new();
        std::io::stdin().read_to_string(&mut text).context("could not read the description from standard input")?;
        return Ok(text);
    }
    std::fs::read_to_string(path).with_context(|| format!("could not read {path}"))
}

/// What deleting a task says before it happens: where it goes, and that it cannot be undone. GitHub cannot delete issues.
fn delete_warning(task: &Value) -> String {
    let name = format!("{} \u{201C}{}\u{201D}", str_of(task, "external_id"), str_of(task, "title"));
    match str_of(task, "source") {
        "github" => format!("GitHub cannot delete issues, so {name} will be closed as not planned instead."),
        source => format!("Delete {name} in {}? It is removed there as well as from pm, and that cannot be undone.", capitalised(source)),
    }
}

fn capitalised(word: &str) -> String {
    let mut letters = word.chars();
    letters.next().map(|first| first.to_uppercase().collect::<String>() + letters.as_str()).unwrap_or_default()
}

/// `pm delete <id>`: asks (on a terminal) and then deletes at the source. Without a terminal it needs `--yes`.
fn delete_task(api: &Api, id: u64, yes: bool, out: &Out) -> Result<()> {
    use std::io::{IsTerminal, Write};
    let task = api.get(&format!("/tasks/{id}"))?;
    if str_of(&task, "kind") == "pr" {
        anyhow::bail!("Pull requests are closed or merged on GitHub, not deleted");
    }
    if !yes {
        if !std::io::stdin().is_terminal() {
            anyhow::bail!("{} Run it again with --yes to go ahead.", delete_warning(&task));
        }
        print!("{} [y/N] ", delete_warning(&task));
        std::io::stdout().flush().ok();
        let mut answer = String::new();
        std::io::stdin().read_line(&mut answer).context("could not read the answer")?;
        if !matches!(answer.trim().to_lowercase().as_str(), "y" | "yes") {
            out.done("Nothing was deleted.", json!({ "deleted": false }));
            return Ok(());
        }
    }
    let result = api.delete(&format!("/tasks/{id}"))?;
    out.done(str_of(&result, "message"), result.clone());
    Ok(())
}

fn set_status(api: &Api, id: u64, status: &str, out: &Out) -> Result<()> {
    let task = api.patch(&format!("/tasks/{id}"), &json!({ "status": status }))?;
    // GitHub, ClickUp and Linear say what they changed ("Moved ENG-5 to Done").
    let text = match task.get("message").and_then(Value::as_str) {
        Some(message) => format!("{}\n{message}", task_line(&task)),
        None => task_line(&task),
    };
    out.done(text, json!({ "task": task }));
    Ok(())
}

fn launch_project(api: &Api, reference: &str, action: Action, repo: Option<String>, editor: Option<&str>, out: &Out) -> Result<()> {
    let project = api.get(&format!("/projects/{}", encode(reference)))?;
    let outcome = launch::run(action, Some(&project), None, editor, &launch::Extras { repo, ..launch::Extras::default() })?;
    out.done(&outcome.message, json!({ "message": outcome.message }));
    Ok(())
}

fn project(api: &Api, command: ProjectSub, out: &Out) -> Result<()> {
    match command {
        ProjectSub::Show { project } => {
            let project = api.get(&format!("/projects/{}", encode(&project)))?;
            let tasks = project["tasks"].as_array().map(|list| list.iter().map(task_line).collect::<Vec<_>>().join("\n")).unwrap_or_default();
            let text = format!(
                "{}\nClient   {}\nStatus   {}\nRepo     {}\nGitHub   {}{}\nClickUp  {}{}\nLinear   {}{}\nJira     {}{}\nPulls    {}\nPRs      {}\nAgent    {}\nNotes    {}\n\n{}",
                project_line(&project), str_of(&project, "client_name"), str_of(&project, "status"), repos_text(&project),
                { let repos = github_repos_of(&project); if repos.is_empty() { "-".to_string() } else { repos.join(", ") } }, pinned(&project, "github_account_id"),
                project["clickup_targets"].as_array().filter(|list| !list.is_empty())
                    .map(|list| list.iter().map(clickup_label).collect::<Vec<_>>().join(", ")).unwrap_or_else(|| "-".into()),
                pinned(&project, "clickup_account_id"),
                project["linear_targets"].as_array().filter(|list| !list.is_empty())
                    .map(|list| list.iter().map(clickup_label).collect::<Vec<_>>().join(", ")).unwrap_or_else(|| "-".into()),
                pinned(&project, "linear_account_id"),
                project["jira_targets"].as_array().filter(|list| !list.is_empty())
                    .map(|list| list.iter().map(clickup_label).collect::<Vec<_>>().join(", ")).unwrap_or_else(|| "-".into()),
                pinned(&project, "jira_account_id"),
                if project["assigned_only"].as_bool() == Some(false) { "all open issues and tasks" } else { "issues and tasks assigned to me" },
                pr_setting(&project),
                agent_setting(&project),
                or_dash(&project, "notes_file"),
                if tasks.is_empty() { "No open tasks.".into() } else { tasks },
            );
            out.done(text, json!({ "project": project }));
        }
        ProjectSub::Add { client, name, fields } => {
            let mut body = fields_json(&fields);
            body["client"] = json!(client);
            body["name"] = json!(name);
            let project = api.post("/projects", &body)?;
            out.done(format!("Added {}", project_line(&project)), json!({ "project": project }));
        }
        ProjectSub::Rm { project } => {
            let found = api.get(&format!("/projects/{}", encode(&project)))?;
            api.delete(&format!("/projects/{}", num(&found, "id")))?;
            out.done(format!("Removed {}", project_line(&found)), json!({ "removed": found["id"] }));
        }
        ProjectSub::Edit { project, name, status, add_clickup, remove_clickup, add_linear, remove_linear, add_jira, remove_jira, add_github, remove_github, add_repo, remove_repo, choose_repo, choose_notes, choose_notes_folder, fields } => {
            let mut body = fields_json(&fields);
            if choose_repo || !add_repo.is_empty() || !remove_repo.is_empty() || choose_notes || choose_notes_folder {
                let current = api.get(&format!("/projects/{}", encode(&project)))?;
                let label = str_of(&current, "name").to_string();
                if choose_repo || !add_repo.is_empty() || !remove_repo.is_empty() {
                    let mut repos = launch::repo_choices(Some(&current), None);
                    for asked in &remove_repo {
                        let found = launch::match_repo(&repos, asked)?;
                        repos.retain(|repo| *repo != found);
                    }
                    repos.extend(add_repo.iter().cloned());
                    if choose_repo {
                        let start = repos.last().map(String::as_str).unwrap_or("~/sites");
                        repos.push(launch::pick("folder", &format!("Choose a repository folder for {label}"), Some(start), &[])?);
                    }
                    body["repos"] = json!(repos);
                }
                if choose_notes || choose_notes_folder {
                    body["notes_file"] = json!(choose_notes_path(api, if choose_notes { "file" } else { "folder" }, &label)?);
                }
            }
            if !add_github.is_empty() || !remove_github.is_empty() {
                let current = api.get(&format!("/projects/{}", encode(&project)))?;
                let mut repos = github_repos_of(&current);
                for asked in &remove_github {
                    let before = repos.len();
                    repos.retain(|repo| !repo.eq_ignore_ascii_case(asked.trim()));
                    if repos.len() == before {
                        return Err(coded("not_found", format!("the project does not follow {asked}")));
                    }
                }
                repos.extend(add_github.iter().cloned());
                body["github_repos"] = json!(repos);
            }
            let editing_clickup = !add_clickup.is_empty() || !remove_clickup.is_empty();
            let editing_linear = !add_linear.is_empty() || !remove_linear.is_empty();
            let editing_jira = !add_jira.is_empty() || !remove_jira.is_empty();
            if editing_clickup || editing_linear || editing_jira {
                let current = api.get(&format!("/projects/{}", encode(&project)))?;
                if editing_clickup {
                    body["clickup_targets"] = edit_targets(&current["clickup_targets"], &add_clickup, &remove_clickup)?;
                }
                if editing_linear {
                    body["linear_targets"] = edit_targets(&current["linear_targets"], &add_linear, &remove_linear)?;
                }
                if editing_jira {
                    body["jira_targets"] = edit_targets(&current["jira_targets"], &add_jira, &remove_jira)?;
                }
            }
            if let Some(name) = name { body["name"] = json!(name); }
            if let Some(status) = status { body["status"] = json!(status); }
            if body.as_object().is_some_and(|map| map.is_empty()) {
                return Err(coded("invalid_input", "nothing to change. Pass --repo, --add-repo, --github, --add-github, --remove-github, --remove-repo, --instructions, --agent-provider, --agent-model, --auto-pr, --choose-repo, --choose-notes, --github, --clickup, --add-clickup, --remove-clickup, --linear, --add-linear, --remove-linear, --jira, --add-jira, --remove-jira, --assigned, --github-account, --clickup-account, --linear-account, --jira-account, --base, --notes, --name or --status"));
            }
            let project = api.patch(&format!("/projects/{}", encode(&project)), &body)?;
            out.done(format!("Saved {}", project_line(&project)), json!({ "project": project }));
        }
    }
    Ok(())
}

/// The link that opens a notes file in the chosen app: Obsidian finds the vault holding the path; the editors take
/// a file URL and jump to the line.
fn notes_url(app: &str, root: &str, file: &str, line: Option<u64>) -> String {
    let path = format!("{}/{}", root.trim_end_matches('/'), file);
    if app == "obsidian" {
        return format!("obsidian://open?path={}", api::encode(&path));
    }
    let escaped = path.split('/').map(api::encode).collect::<Vec<_>>().join("/");
    format!("{app}://file{escaped}{}", line.map(|line| format!(":{line}")).unwrap_or_default())
}

/// Whether any of the texts contains the query, ignoring case (no query matches everything).
fn matches(query: Option<&str>, texts: &[&str]) -> bool {
    query.is_none_or(|query| texts.iter().any(|text| text.to_lowercase().contains(&query.to_lowercase())))
}

fn problems(found: &Value) -> Vec<String> {
    found["problems"].as_array().map(|list| list.iter().filter_map(Value::as_str).map(|problem| format!("(could not read {problem})")).collect()).unwrap_or_default()
}

/// A Finder dialog for a notes document or folder; returns its path inside the notes folder.
fn choose_notes_path(api: &Api, kind: &str, who: &str) -> Result<String> {
    let session = api.get("/session")?;
    let root = session["notes_root"].as_str().ok_or_else(|| coded("invalid_input", "no notes folder is set (NOTES_DIR)"))?;
    let extensions: Vec<String> = if kind == "file" { vec!["md".into(), "markdown".into()] } else { Vec::new() };
    let chosen = launch::pick(kind, &format!("Choose the notes {} for {who}", if kind == "file" { "document" } else { "folder" }), Some(root), &extensions)?;
    notes_relative(root, &chosen)
}

/// A chosen file's path inside the notes folder, which is how projects name their notes file.
fn notes_relative(root: &str, chosen: &str) -> Result<String> {
    let root = root.trim_end_matches('/');
    chosen.strip_prefix(&format!("{root}/")).map(String::from)
        .ok_or_else(|| coded("invalid_input", format!("{chosen} is not inside the notes folder {root}")))
}

/// "claudeAgent / claude-opus-5-5", with "+ instructions" when the project has standing instructions.
fn agent_setting(project: &Value) -> String {
    let app = match str_of(project, "agent_app") {
        "" => "the app chosen in Settings".to_string(),
        name => launch::agent_app(Some(name), None, None).app_name().to_string(),
    };
    let model = match (str_of(project, "agent_provider"), str_of(project, "agent_model")) {
        (provider, model) if !provider.is_empty() && !model.is_empty() => format!("{app}, {provider} / {model}"),
        _ => app,
    };
    if str_of(project, "instructions").is_empty() { model } else { format!("{model}, with standing instructions") }
}

/// "opened when an agent finishes (client's setting)" and the like.
/// The GitHub repositories a project follows: `github_repos`, or the one `github_repo` of an older server.
fn github_repos_of(project: &Value) -> Vec<String> {
    let many: Vec<String> = project["github_repos"].as_array().map(|list| list.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default();
    if many.is_empty() && !str_of(project, "github_repo").is_empty() { vec![str_of(project, "github_repo").to_string()] } else { many }
}

/// A project's folders on the Mac, comma separated, or a dash.
fn repos_text(project: &Value) -> String {
    let repos = launch::repo_choices(Some(project), None);
    if repos.is_empty() { "-".into() } else { repos.join(", ") }
}

fn pr_setting(project: &Value) -> String {
    let own = project["auto_pr"].as_bool();
    let on = own.unwrap_or(project["client_auto_pr"].as_bool() == Some(true));
    format!("{}{}", if on { "opened when an agent finishes" } else { "not opened unless you ask" }, if own.is_none() { " (client's setting)" } else { "" })
}

fn pinned(project: &Value, field: &str) -> String {
    match num(project, field) {
        0 => String::new(),
        id => format!(" (account #{id})"),
    }
}

fn fields_json(fields: &ProjectFields) -> Value {
    let mut body = json!({});
    for (name, value) in [
        ("base_branch", &fields.base), ("notes_file", &fields.notes), ("description", &fields.description),
        ("instructions", &fields.instructions), ("agent_provider", &fields.agent_provider), ("agent_model", &fields.agent_model),
        ("github_account", &fields.github_account), ("clickup_account", &fields.clickup_account), ("linear_account", &fields.linear_account), ("jira_account", &fields.jira_account),
    ] {
        if let Some(value) = value {
            body[name] = json!(value);
        }
    }
    if let Some(app) = &fields.agent_app {
        body["agent_app"] = json!(if app == "default" { "" } else { app.as_str() });
    }
    if let Some(auto_pr) = &fields.auto_pr {
        body["auto_pr"] = match auto_pr.as_str() { "on" => json!(true), "off" => json!(false), _ => Value::Null };
    }
    if let Some(assigned) = &fields.assigned {
        body["assigned_only"] = json!(assigned == "mine");
    }
    if !fields.github.is_empty() {
        body["github_repos"] = json!(fields.github.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    if !fields.repo.is_empty() {
        body["repos"] = json!(fields.repo.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    if !fields.clickup.is_empty() {
        body["clickup_targets"] = json!(fields.clickup.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    if !fields.linear.is_empty() {
        body["linear_targets"] = json!(fields.linear.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    if !fields.jira.is_empty() {
        body["jira_targets"] = json!(fields.jira.iter().filter(|value| !value.trim().is_empty()).collect::<Vec<_>>());
    }
    body
}

/// A project's ClickUp, Linear or Jira targets with some added (as typed; the API checks them) and some removed by id (or
/// Linear team key, in any case).
fn edit_targets(current: &Value, add: &[String], remove: &[String]) -> Result<Value> {
    let mut targets: Vec<Value> = current.as_array().cloned().unwrap_or_default();
    for id in remove {
        let id = id.rsplit(':').next().unwrap_or(id).trim();
        let before = targets.len();
        targets.retain(|target| !str_of(target, "id").eq_ignore_ascii_case(id));
        if targets.len() == before {
            return Err(coded("not_found", format!("the project does not follow {id}")));
        }
    }
    targets.extend(add.iter().map(|value| json!(value)));
    Ok(Value::Array(targets))
}

/// (source, label, url) for a project's or client's repository, ClickUp, Linear and Jira places and notes, the way the web
/// app's quick links are: ClickUp and Linear open their apps unless the browser is chosen.
fn quick_links(entities: &[Value], notes_paths: &[String], session: &Value) -> Vec<(String, String, String)> {
    let app_scheme = |setting: &str, scheme: &str, url: &str| -> String {
        let rest = url.trim_start_matches("https://").trim_start_matches("http://");
        if session[setting].as_str().unwrap_or("app") == "app" { format!("{scheme}://{rest}") } else { url.to_string() }
    };
    let mut found: Vec<(String, String, String)> = Vec::new();
    let mut add = |source: &str, label: String, url: String| {
        if !url.is_empty() && !found.iter().any(|(_, _, known)| *known == url) {
            found.push((source.to_string(), label, url));
        }
    };
    for entity in entities {
        for repo in github_repos_of(entity) {
            add("github", repo.clone(), format!("https://github.com/{repo}"));
        }
        for (source, field, setting, scheme) in [("clickup", "clickup_targets", "clickup_links", "clickup"), ("linear", "linear_targets", "linear_links", "linear")] {
            for target in entity[field].as_array().cloned().unwrap_or_default() {
                let url = str_of(&target, "url");
                if !url.is_empty() {
                    let name = Some(str_of(&target, "name")).filter(|name| !name.is_empty()).map(String::from).unwrap_or_else(|| format!("{} {}", str_of(&target, "kind"), str_of(&target, "id")));
                    add(source, name, app_scheme(setting, scheme, url));
                }
            }
        }
    }
    for entity in entities {
        // Jira has no desktop-app link: its projects open in the browser.
        for target in entity["jira_targets"].as_array().cloned().unwrap_or_default() {
            let name = Some(str_of(&target, "name")).filter(|name| !name.is_empty()).map(String::from).unwrap_or_else(|| format!("project {}", str_of(&target, "id")));
            add("jira", name, str_of(&target, "url").to_string());
        }
    }
    let (root, app) = (session["notes_root"].as_str().unwrap_or(""), session["notes_app"].as_str().unwrap_or("obsidian"));
    for path in notes_paths.iter().filter(|path| !path.is_empty() && !root.is_empty()) {
        let url = if path.to_lowercase().ends_with(".md") { notes_url(app, root, path, None) } else { format!("{}/{}", root.trim_end_matches('/'), path) };
        add("notes", path.rsplit('/').next().unwrap_or(path).trim_end_matches(".md").to_string(), url);
    }
    found
}

// ------------------------------------------------------------------------------------------------ planning

/// "9 AM" or "09:00" from "2026-12-09T09:00", the way the terminal's language writes a time.
fn clock(local: &str) -> String {
    clock::label(local)
}

/// Who made a plan: the rules, or the AI and which one (Claude through `pm agent`, or Apple's model on a device).
fn source_label(source: &str) -> &str {
    match source {
        "claude" => "AI (Claude)",
        "device" => "AI (Apple FM)",
        other => other,
    }
}

/// A plan as text: its blocks by day with the calendar around them, then what did not fit.
fn plan_text(plan: &Value) -> String {
    let mut lines = vec![format!("{} plan {}{}  [{}, {}, by {}]", str_of(plan, "kind"), str_of(plan, "start_date"),
        if str_of(plan, "kind") == "week" { format!(" to {}", str_of(plan, "end_date")) } else { String::new() }, str_of(plan, "status"), source_label(str_of(plan, "source")), str_of(plan, "by"))];
    if !str_of(plan, "summary").is_empty() {
        lines.push(clock::localize(str_of(plan, "summary")));
    }
    for day in plan["days"].as_array().cloned().unwrap_or_default() {
        let date = str_of(&day, "day");
        lines.push(String::new());
        lines.push(date.to_string());
        let mut rows: Vec<(String, String)> = Vec::new();
        // Events marked free are listed too: they are not booked time, so work can go over them.
        for event in day["events"].as_array().cloned().unwrap_or_default().iter().filter(|event| (event["busy"].as_bool() == Some(true) || event["ignored"].as_bool() == Some(true) || event["free"].as_bool() == Some(true)) && event["all_day"].as_bool() != Some(true)) {
            rows.push((str_of(event, "start_local").to_string(), format!("  {}-{}  {}  ({})", clock(str_of(event, "start_local")), clock(str_of(event, "end_local")), str_of(event, "title"),
                if event["ignored"].as_bool() == Some(true) { "calendar, ignored" } else if event["free"].as_bool() == Some(true) { "calendar, free: work can go over it" } else { "calendar" })));
        }
        if day["lunch"].is_object() {
            rows.push((str_of(&day["lunch"], "start_local").to_string(), format!("  {}-{}  Lunch  (kept clear: nothing on your calendar says lunch)", clock(str_of(&day["lunch"], "start_local")), clock(str_of(&day["lunch"], "end_local")))));
        }
        for block in plan["blocks"].as_array().cloned().unwrap_or_default().iter().filter(|block| str_of(block, "start_local").starts_with(date)) {
            rows.push((str_of(block, "start_local").to_string(), format!("  {}-{}  {}  [{} min] {}{}", clock(str_of(block, "start_local")), clock(str_of(block, "end_local")), str_of(block, "title"), num(block, "minutes"),
                clock::localize(str_of(block, "reason")), if block["on_calendar"].as_bool() == Some(true) { "  ✓ on your calendar" } else { "" })
                + &block["tasks"].as_array().filter(|list| !list.is_empty()).map(|list| format!("\n             {}", list.iter().map(|task| str_of(task, "title")).collect::<Vec<_>>().join("; "))).unwrap_or_default()));
        }
        rows.sort();
        lines.extend(rows.into_iter().map(|(_, row)| row));
    }
    let deferred = plan["deferred"].as_array().cloned().unwrap_or_default();
    if !deferred.is_empty() {
        lines.push(String::new());
        lines.push("Did not fit".into());
        lines.extend(deferred.iter().map(|item| format!("  {}  {}", Some(str_of(item, "title")).filter(|title| !title.is_empty()).unwrap_or("a task"), clock::localize(str_of(item, "reason")))));
    }
    if !str_of(plan, "note").is_empty() {
        lines.push(String::new());
        lines.push(format!("Note: {}", clock::localize(str_of(plan, "note"))));
    }
    lines.join("\n")
}

/// Waits (up to two minutes) for the AI to finish a plan that is still being drafted.
fn wait_for_plan(api: &Api, mut plan: Value, out: &Out) -> Result<Value> {
    let mut waited = 0;
    while str_of(&plan, "status") == "drafting" && waited < 120 {
        if waited == 0 {
            out.say("AI is planning…");
        }
        std::thread::sleep(std::time::Duration::from_secs(2));
        waited += 2;
        plan = api.get(&format!("/plans/{}", num(&plan, "id")))?;
    }
    Ok(plan)
}

fn agenda(api: &Api, args: AgendaArgs, out: &Out) -> Result<()> {
    let date = args.date.clone().unwrap_or_else(planning_day);
    let mut plan = if let Some(id) = args.id {
        api.get(&format!("/plans/{id}"))?
    } else if args.show {
        let found = api.get(&format!("/plans{}", query(&[("date", Some(date.clone())), ("kind", Some(args.kind.clone()))])))?;
        let newest = found.as_array().and_then(|list| list.first()).ok_or_else(|| coded("not_found", "no plan for that yet. Make one with `pm agenda`"))?;
        api.get(&format!("/plans/{}", num(newest, "id")))?
    } else {
        let mut body = json!({ "kind": args.kind, "date": date, "claude": !args.no_claude });
        if let Some(instruction) = &args.instruction {
            body["instruction"] = json!(instruction);
        }
        if let Some(by) = &args.by {
            body["by"] = json!(by);
        }
        api.post("/plans", &body)?
    };
    // A change asked for on an existing plan goes to the AI.
    if let (Some(id), Some(instruction)) = (args.id, &args.instruction) {
        plan = api.post(&format!("/plans/{id}/revise"), &json!({ "instruction": instruction }))?;
    }
    plan = wait_for_plan(api, plan, out)?;
    let plan_id = num(&plan, "id");
    if !args.ignore.is_empty() || !args.unignore.is_empty() {
        let keys = ignored_keys(&plan, &args.ignore, &args.unignore)?;
        plan = api.put(&format!("/plans/{plan_id}/ignored"), &json!({ "ignored": keys }))?;
    }
    if args.rerun {
        plan = api.post(&format!("/plans/{plan_id}/rerun"), &json!({ "claude": !args.no_claude }))?;
        plan = wait_for_plan(api, plan, out)?;
    }
    if args.discard {
        api.delete(&format!("/plans/{plan_id}"))?;
        out.done(format!("Removed plan {plan_id}"), json!({ "removed": plan_id }));
        return Ok(());
    }
    if args.unbook {
        plan = api.post(&format!("/plans/{plan_id}/unlock"), &json!({}))?;
    }
    if args.book {
        plan = api.post(&format!("/plans/{plan_id}/lock"), &json!({}))?;
    }
    let mut text = plan_text(&plan);
    if !args.book && str_of(&plan, "status") != "locked" {
        text.push_str(&format!("\n\nPlan {plan_id}. Put it on your calendar with `pm agenda --id {plan_id} --book`, or ask for a change with `-i \"…\"`."));
    }
    out.done(text, json!({ "plan": plan }));
    Ok(())
}

/// The keys of the events a plan should ignore once `ignore` titles are added and `unignore` ones removed. A word that matches
/// no event is an error, so a typo does not quietly do nothing.
fn ignored_keys(plan: &Value, ignore: &[String], unignore: &[String]) -> Result<Vec<String>> {
    let events: Vec<Value> = plan["days"].as_array().cloned().unwrap_or_default().iter().flat_map(|day| day["events"].as_array().cloned().unwrap_or_default()).collect();
    let mut keys: Vec<String> = events.iter().filter(|event| event["ignored"].as_bool() == Some(true)).map(|event| str_of(event, "key").to_string()).collect();
    for (words, add) in [(ignore, true), (unignore, false)] {
        for word in words {
            let wanted = word.to_lowercase();
            let matches: Vec<&Value> = events.iter().filter(|event| (add && event["busy"].as_bool() == Some(true)) || (!add && event["ignored"].as_bool() == Some(true)))
                .filter(|event| (!add && wanted == "all") || str_of(event, "title").to_lowercase().contains(&wanted)).collect();
            if matches.is_empty() {
                return Err(coded("not_found", format!("no calendar event in this plan matches \"{word}\"")));
            }
            for event in matches {
                let key = str_of(event, "key").to_string();
                if add { if !keys.contains(&key) { keys.push(key); } } else { keys.retain(|item| *item != key); }
            }
        }
    }
    Ok(keys)
}

fn planning(api: &Api, args: PlanningArgs, out: &Out) -> Result<()> {
    let mut changes = json!({});
    for (name, value) in [("work_start", &args.work_start), ("work_end", &args.work_end), ("preferences", &args.preferences), ("timezone", &args.timezone), ("app_url", &args.app_url)] {
        if let Some(value) = value {
            changes[name] = json!(value);
        }
    }
    if let Some(days) = &args.workdays {
        changes["workdays"] = json!(days.split(',').filter_map(|day| day.trim().parse::<u32>().ok()).collect::<Vec<_>>());
    }
    for (name, value) in [("buffer_minutes", args.buffer), ("default_task_minutes", args.default_minutes), ("task_minutes_min", args.shortest_task), ("task_minutes_max", args.longest_task), ("min_block_minutes", args.min_block), ("max_block_minutes", args.max_block), ("max_focus_minutes", args.max_day)] {
        if let Some(value) = value {
            changes[name] = json!(value);
        }
    }
    if let Some(by) = &args.by {
        changes["plan_by"] = json!(by);
    }
    if let Some(minutes) = args.lunch {
        changes["lunch_minutes"] = json!(minutes);
    }
    if let Some(window) = &args.lunch_window {
        let (start, end) = window.split_once('-').ok_or_else(|| coded("invalid_input", format!("a lunch window looks like 10am-2pm, not \"{window}\"")))?;
        changes["lunch_start"] = json!(start.trim());
        changes["lunch_end"] = json!(end.trim());
    }
    if let Some(state) = &args.claude {
        changes["use_claude"] = json!(state == "on");
    }
    if !args.breaks.is_empty() {
        changes["breaks"] = json!(parse_breaks(&args.breaks)?);
    }
    let settings = if changes.as_object().is_some_and(|map| map.is_empty()) { api.get("/planning/settings")? } else { api.patch("/planning/settings", &changes)? };
    let days = settings["workdays"].as_array().map(|list| list.iter().filter_map(Value::as_i64).map(|day| ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][day.rem_euclid(7) as usize]).collect::<Vec<_>>().join(" ")).unwrap_or_default();
    let breaks = settings["breaks"].as_array().filter(|list| !list.is_empty()).map(|list| list.iter().map(|item| format!("{} {}-{}", str_of(item, "label"), clock(str_of(item, "start")), clock(str_of(item, "end")))).collect::<Vec<_>>().join(", ")).unwrap_or_else(|| "none".into());
    let lunch = if num(&settings, "lunch_minutes") > 0 { format!("{} min kept clear between {} and {} when no event says lunch", num(&settings, "lunch_minutes"), clock(str_of(&settings, "lunch_start")), clock(str_of(&settings, "lunch_end"))) } else { "none kept clear".to_string() };
    let rules: Vec<String> = settings["rules"].as_array().cloned().unwrap_or_default().iter().map(|rule| format!("  - {}", clock::localize(str_of(rule, "text")))).collect();
    out.done(format!(
        "Working day    {}-{}  ({days}; {})\nBreaks         {breaks}\nLunch          {lunch}\nRoom           {} min around meetings and between blocks\nBlocks         {}-{} min; {} min when unknown ({}-{} to fit a gap); at most {} min of tasks a day\nPlans by       {}\nAI             {}\nPreferences    {}\n\nRules in use\n{}",
        clock(str_of(&settings, "work_start")), clock(str_of(&settings, "work_end")), str_of(&settings, "zone"), num(&settings, "buffer_minutes"), num(&settings, "min_block_minutes"), num(&settings, "max_block_minutes"),
        num(&settings, "default_task_minutes"), num(&settings, "task_minutes_min"), num(&settings, "task_minutes_max"), num(&settings, "max_focus_minutes"), str_of(&settings, "plan_by"), if settings["use_claude"].as_bool() == Some(true) { "on" } else { "off" },
        Some(str_of(&settings, "preferences")).filter(|text| !text.is_empty()).unwrap_or("none"), rules.join("\n")), json!({ "settings": settings }));
    Ok(())
}

/// "Lunch 12:00-12:30" -> { label, start, end }; "none" gives no breaks.
fn parse_breaks(items: &[String]) -> Result<Vec<Value>> {
    if items.iter().any(|item| item.eq_ignore_ascii_case("none")) {
        return Ok(Vec::new());
    }
    items.iter().map(|item| {
        let (label, times) = item.rsplit_once(' ').map(|(label, times)| (label.trim(), times)).unwrap_or(("Break", item.as_str()));
        let (start, end) = times.split_once('-').ok_or_else(|| coded("invalid_input", format!("a break looks like \"Lunch 12pm-12:30pm\", not \"{item}\"")))?;
        Ok(json!({ "label": label, "start": start, "end": end }))
    }).collect()
}

/// ClickUp spaces, folders and lists, Linear teams and projects, or Jira projects, the accounts can see.
fn list_locations(api: &Api, provider: &str, query: Option<&str>, refresh: bool, empty: &str, out: &Out) -> Result<()> {
    let found = api.get(&format!("/accounts/{provider}/locations{}", api::query(&[("refresh", refresh.then(|| "true".into()))])))?;
    let locations: Vec<Value> = found["locations"].as_array().cloned().unwrap_or_default().into_iter()
        .filter(|item| matches(query, &[str_of(item, "name"), str_of(item, "path")])).collect();
    let mut lines: Vec<String> = locations.iter().map(|item| format!("{:<22} {}  ({})",
        format!("{}:{}", str_of(item, "kind"), str_of(item, "id")), str_of(item, "name"), str_of(item, "path"))).collect();
    lines.extend(problems(&found));
    out.done(if lines.is_empty() { empty.to_string() } else { lines.join("\n") }, json!({ "locations": locations, "problems": found["problems"] }));
    Ok(())
}

/// "space Client Work (9012)" or "team Engineering (ENG)", or "space 9012" before a sync has fetched its name.
fn clickup_label(target: &Value) -> String {
    let (kind, id, name) = (str_of(target, "kind"), str_of(target, "id"), str_of(target, "name"));
    if name.is_empty() { format!("{kind} {id}") } else { format!("{kind} {name} ({id})") }
}

fn str_of<'a>(value: &'a Value, field: &str) -> &'a str {
    value.get(field).and_then(Value::as_str).unwrap_or("")
}

fn or_dash<'a>(value: &'a Value, field: &str) -> &'a str {
    Some(str_of(value, field)).filter(|text| !text.is_empty()).unwrap_or("-")
}

fn num(value: &Value, field: &str) -> i64 {
    value.get(field).and_then(|number| number.as_i64().or_else(|| number.as_str().and_then(|text| text.parse().ok()))).unwrap_or(0)
}

/// "  12 [/]* Move DNS  (acme/site, clickup)"
fn task_line(task: &Value) -> String {
    let mark = match str_of(task, "state") {
        "active" => "[/]",
        "done" => "[x]",
        _ => "[ ]",
    };
    let star = if task["focus"].as_bool() == Some(true) { "*" } else { " " };
    let place = match (task.get("client_slug").and_then(Value::as_str), task.get("project_slug").and_then(Value::as_str)) {
        (Some(client), Some(project)) => format!("{client}/{project}"),
        (Some(client), None) => client.to_string(),
        _ => String::new(),
    };
    let mut dates: String = task_dates(task, &today()).iter().map(|date| format!(", {date}")).collect();
    // What the agent is doing, and whether a pull request is open.
    match str_of(task, "thread_status") {
        "needs_you" => dates.push_str(", AGENT NEEDS YOU"),
        "working" => dates.push_str(", agent working"),
        "idle" => dates.push_str(", agent open"),
        _ => {}
    }
    if task["recurring"].as_bool() == Some(true) {
        dates.push_str(", recurring");
    }
    if num(task, "pr_count") > 0 {
        dates.push_str(", PR open");
    }
    dates.push_str(&pr_standing(&task["pr_status"]));
    if let Some(planned) = Some(str_of(task, "planned_for")).filter(|day| !day.is_empty()) {
        dates.push_str(&format!(", planned {planned}"));
    }
    format!("{:>5} {mark}{star} {}  ({place}, {}{dates})", num(task, "id"), str_of(task, "title"), str_of(task, "source"))
}

/// Where a pull request stands, as the end of a task line (", CI failing, changes requested, 2 open comments, merge conflict").
/// Only what is known is said; nothing for a task with no pull request.
fn pr_standing(status: &Value) -> String {
    let mut parts: Vec<String> = Vec::new();
    match str_of(status, "checks") {
        "failing" => parts.push("CI failing".into()),
        "passing" => parts.push("CI passing".into()),
        "pending" => parts.push("CI running".into()),
        _ => {}
    }
    match str_of(status, "review") {
        "changes_requested" => parts.push("changes requested".into()),
        "approved" => parts.push("approved".into()),
        "review_required" => parts.push("review needed".into()),
        _ => {}
    }
    match status["threads"].as_i64() {
        Some(1) => parts.push("1 open comment".into()),
        Some(count) if count > 1 => parts.push(format!("{count} open comments")),
        _ => {}
    }
    if str_of(status, "mergeable") == "conflicting" {
        parts.push("merge conflict".into());
    }
    parts.iter().map(|part| format!(", {part}")).collect()
}

/// `pm pr <id>`: a task's pull request, read live, or its failed checks run again.
fn pull_request(api: &Api, id: u64, rerun: bool, out: &Out) -> Result<()> {
    if rerun {
        let result = api.post(&format!("/tasks/{id}/pull-request/rerun"), &json!({}))?;
        out.done(str_of(&result, "message").to_string(), json!({ "result": result }));
        return Ok(());
    }
    let pull = api.get(&format!("/tasks/{id}/pull-request"))?;
    out.done(pull_text(&pull), json!({ "pull_request": pull }));
    Ok(())
}

/// A pull request's live details as text: the checks (each failing one named), the review, and the open comments.
fn pull_text(pull: &Value) -> String {
    let mut lines = vec![format!("{}  #{}", str_of(pull, "title"), num(pull, "number")), str_of(pull, "url").to_string(), format!("Branch   {}", str_of(pull, "head_ref"))];
    let standing = pr_standing(&json!({ "checks": pull["pr_checks"], "review": pull["pr_review"], "mergeable": pull["pr_mergeable"], "threads": pull["pr_threads"] }));
    lines.push(format!("Standing {}", if standing.is_empty() { "nothing known yet".to_string() } else { standing.trim_start_matches(", ").to_string() }));
    let checks = pull["checks"].as_array().cloned().unwrap_or_default();
    if !checks.is_empty() {
        lines.push(String::new());
        lines.push("Checks".into());
        for check in checks.iter().filter(|check| str_of(check, "state") != "passing") {
            lines.push(format!("  {}  {}{}", str_of(check, "state"), str_of(check, "name"), Some(str_of(check, "url")).filter(|url| !url.is_empty()).map(|url| format!("  {url}")).unwrap_or_default()));
        }
        lines.push(format!("  ({} of {} passing)", checks.iter().filter(|check| str_of(check, "state") == "passing").count(), checks.len()));
    }
    let requested = pull["requested_changes"].as_array().cloned().unwrap_or_default();
    if !requested.is_empty() {
        lines.push(String::new());
        lines.push("Changes requested".into());
        lines.extend(requested.iter().map(|review| format!("  {}: {}", str_of(review, "author"), str_of(review, "body").lines().next().unwrap_or(""))));
    }
    let threads = pull["threads"].as_array().cloned().unwrap_or_default();
    if !threads.is_empty() {
        lines.push(String::new());
        lines.push("Open comments".into());
        for thread in &threads {
            let place = Some(str_of(thread, "path")).filter(|path| !path.is_empty()).map(|path| match thread["line"].as_i64() { Some(line) => format!("{path}:{line}"), None => path.to_string() }).unwrap_or_else(|| "general".into());
            let first = thread["comments"].as_array().and_then(|list| list.first()).cloned().unwrap_or(Value::Null);
            lines.push(format!("  {place}  {}: {}", str_of(&first, "author"), str_of(&first, "body").lines().next().unwrap_or("")));
        }
    }
    lines.join("\n")
}

/// Today as YYYY-MM-DD on this Mac.
fn today() -> String {
    std::process::Command::new("date").arg("+%F").output().ok()
        .map(|output| String::from_utf8_lossy(&output.stdout).trim().to_string()).unwrap_or_default()
}

/// The day the planner opens on: today, or tomorrow from this hour (local time) on.
const PLAN_TOMORROW_FROM_HOUR: i64 = 14;

/// The day to plan when none is given: `today` ("YYYY-MM-DD"), or the next day once `hour` (0-23) is 2pm or later.
fn default_plan_day(today: &str, hour: i64) -> String {
    match day_number(today) {
        Some(number) if hour >= PLAN_TOMORROW_FROM_HOUR => day_string(number + 1),
        _ => today.to_string(),
    }
}

fn planning_day() -> String {
    let hour = std::process::Command::new("date").arg("+%H").output().ok()
        .and_then(|output| String::from_utf8_lossy(&output.stdout).trim().parse::<i64>().ok()).unwrap_or(0);
    default_plan_day(&today(), hour)
}

/// The dates the web app shows: the start date ("starts" ahead, "started" since) or else the created date, and the
/// due date ("overdue" once past, unless done).
fn task_dates(task: &Value, today: &str) -> Vec<String> {
    let day = |field: &str| Some(str_of(task, field)).filter(|value| !value.is_empty()).map(|value| value.chars().take(10).collect::<String>());
    let mut dates = Vec::new();
    if let Some(start) = day("start_date") {
        dates.push(format!("{} {start}", if start.as_str() > today { "starts" } else { "started" }));
    } else if let Some(created) = day("source_created_at") {
        dates.push(format!("created {created}"));
    }
    if let Some(due) = day("due_date") {
        let overdue = str_of(task, "state") != "done" && !today.is_empty() && due.as_str() < today;
        dates.push(format!("{} {due}", if overdue { "OVERDUE" } else { "due" }));
    }
    dates
}

fn project_line(project: &Value) -> String {
    let counts = if project.get("open_count").is_some() {
        format!("  {} open, {} in progress", num(project, "open_count"), num(project, "active_count"))
    } else {
        String::new()
    };
    format!("{:>4} {}/{}  {}{counts}", num(project, "id"), str_of(project, "client_slug"), str_of(project, "slug"), str_of(project, "name"))
}

/// Task lines with each subtask under its parent when the parent is listed too (`  ↳`); a subtask whose parent isn't
/// listed says what it's part of.
fn nested_lines(tasks: &[Value]) -> Vec<String> {
    let ids: std::collections::HashSet<i64> = tasks.iter().map(|task| num(task, "id")).collect();
    let parent_of = |task: &Value| Some(num(task, "parent_id")).filter(|id| *id != 0 && ids.contains(id));
    let mut lines = Vec::new();
    let mut placed = std::collections::HashSet::new();
    fn place(task: &Value, depth: usize, tasks: &[Value], parent_of: &dyn Fn(&Value) -> Option<i64>, placed: &mut std::collections::HashSet<i64>, lines: &mut Vec<String>) {
        if !placed.insert(num(task, "id")) {
            return;
        }
        let line = task_line(task);
        lines.push(if depth == 0 {
            match str_of(task, "parent_title") {
                "" => line,
                parent => format!("{line}  [part of {parent}]"),
            }
        } else {
            format!("{}↳ {}", "  ".repeat(depth), line.trim_start())
        });
        for child in tasks.iter().filter(|child| parent_of(child) == Some(num(task, "id"))) {
            place(child, depth + 1, tasks, parent_of, placed, lines);
        }
    }
    for task in tasks.iter().filter(|task| parent_of(task).is_none()) {
        place(task, 0, tasks, &parent_of, &mut placed, &mut lines);
    }
    for task in tasks {
        place(task, 0, tasks, &parent_of, &mut placed, &mut lines);
    }
    lines
}

// ------------------------------------------------------------------------------------------------- days and plans

/// Days since 1970-01-01 for a "YYYY-MM-DD" date (proleptic Gregorian), so days can be added and compared.
fn day_number(day: &str) -> Option<i64> {
    let mut parts = day.split('-').map(|part| part.parse::<i64>().ok());
    let (year, month, date) = (parts.next()??, parts.next()??, parts.next()??);
    if parts.next().is_some() || !(1..=12).contains(&month) || !(1..=31).contains(&date) {
        return None;
    }
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let day_of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + date - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    Some(era * 146_097 + day_of_era - 719_468)
}

fn day_string(number: i64) -> String {
    let z = number + 719_468;
    let era = z.div_euclid(146_097);
    let day_of_era = z - era * 146_097;
    let year_of_era = (day_of_era - day_of_era / 1_460 + day_of_era / 36_524 - day_of_era / 146_096) / 365;
    let day_of_year = day_of_era - (365 * year_of_era + year_of_era / 4 - year_of_era / 100);
    let mp = (5 * day_of_year + 2) / 153;
    let date = day_of_year - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = year_of_era + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{date:02}")
}

/// 0 for Monday … 6 for Sunday.
fn weekday(number: i64) -> i64 {
    (number + 3).rem_euclid(7)
}

/// The day to plan a task for, or to make it due: `None` clears it. `today` is "YYYY-MM-DD".
fn plan_day(when: &str, today: &str) -> Result<Option<String>> {
    let now = day_number(today).ok_or_else(|| anyhow::anyhow!("could not read today's date"))?;
    let word = when.trim().to_lowercase();
    let day = match word.as_str() {
        "none" | "clear" | "-" => return Ok(None),
        "today" => now,
        "tomorrow" => now + 1,
        "monday" | "next-monday" => now + 7 - weekday(now),
        _ => match word.strip_prefix('+').and_then(|count| count.parse::<i64>().ok()) {
            Some(count) => now + count,
            None => day_number(&word).ok_or_else(|| coded("invalid_input", "use today, tomorrow, monday, +N, a date like 2026-12-31, or none"))?,
        },
    };
    Ok(Some(day_string(day)))
}

/// The due date for each of `count` proposed tasks from repeated `--due` values: `when` for all of them, or `N=when` for the
/// Nth (counted from 1, as listed); a later value wins. `when` is as `plan_day` reads it.
fn task_due_days(specs: &[String], count: usize, today: &str) -> Result<Vec<Option<String>>> {
    let mut days = vec![None; count];
    for spec in specs {
        let (which, when) = match spec.split_once('=') {
            Some((number, when)) if number.trim().parse::<usize>().is_ok() => (Some(number.trim().parse::<usize>()?), when),
            _ => (None, spec.as_str()),
        };
        let day = plan_day(when, today)?;
        match which {
            Some(number) if number >= 1 && number <= count => days[number - 1] = day,
            Some(number) => return Err(coded("invalid_input", format!("--due {number}=…: there are {count} tasks, numbered from 1"))),
            None => days.iter_mut().for_each(|slot| *slot = day.clone()),
        }
    }
    Ok(days)
}

/// A task whose day (planned, else due) is tomorrow or earlier: what `pm today` lists.
fn is_due_soon(task: &Value, today: &str) -> bool {
    let day = Some(str_of(task, "planned_for")).filter(|day| !day.is_empty()).unwrap_or(str_of(task, "due_date"));
    match (day_number(day.get(..10).unwrap_or(day)), day_number(today)) {
        (Some(number), Some(now)) => number <= now + 1,
        _ => false,
    }
}

/// Scheduled tasks under Overdue, Today, Tomorrow, Later this week, Next week and Later, as the web app groups them.
fn upcoming_text(tasks: &[Value], today: &str) -> String {
    let now = day_number(today).unwrap_or(0);
    let end_of_week = now + 6 - weekday(now);
    let groups = ["Overdue", "Today", "Tomorrow", "Later this week", "Next week", "Later"];
    let mut buckets: Vec<Vec<(String, &Value)>> = vec![Vec::new(); groups.len()];
    for task in tasks {
        let day = Some(str_of(task, "planned_for")).filter(|day| !day.is_empty()).unwrap_or(str_of(task, "due_date"));
        let Some(number) = day_number(day.get(..10).unwrap_or(day)) else { continue };
        let bucket = if number < now { 0 } else if number == now { 1 } else if number == now + 1 { 2 } else if number <= end_of_week { 3 } else if number <= end_of_week + 7 { 4 } else { 5 };
        buckets[bucket].push((day.get(..10).unwrap_or(day).to_string(), task));
    }
    let mut lines = Vec::new();
    for (name, mut list) in groups.iter().zip(buckets) {
        if list.is_empty() {
            continue;
        }
        list.sort_by(|left, right| left.0.cmp(&right.0));
        lines.push((*name).to_string());
        lines.extend(list.iter().map(|(day, task)| format!("  {day}  {}", task_line(task))));
    }
    lines.join("\n")
}

fn change_verb(kind: &str) -> &str {
    match kind {
        "new" => "new",
        "started" => "started",
        "finished" => "finished",
        "reopened" => "reopened",
        "cleared" => "left your list",
        other => other,
    }
}

fn task_details(task: &Value) -> String {
    let mut lines = vec![task_line(task)];
    let parent = str_of(task, "parent_title");
    if !parent.is_empty() {
        let id = num(task, "parent_id");
        lines.push(format!("Part of  {parent}{}", if id != 0 { format!(" (task {id})") } else { String::new() }));
    }
    for (label, field) in [("Status", "status"), ("Section", "section"), ("Created", "source_created_at"), ("Start", "start_date"), ("Due", "due_date"), ("URL", "url"), ("File", "file"), ("Branch", "branch")] {
        let value = str_of(task, field);
        if !value.is_empty() {
            lines.push(format!("{label:<8} {value}"));
        }
    }
    let repos = launch::repo_choices(None, Some(task));
    if !repos.is_empty() {
        lines.push(format!("{:<8} {}", if repos.len() > 1 { "Repos" } else { "Repo" }, repos.join(", ")));
    }
    let body = str_of(task, "body");
    if !body.is_empty() {
        lines.push(String::new());
        lines.push(body.to_string());
    }
    if let Some(pulls) = task["pull_requests"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("Pull requests".into());
        lines.extend(pulls.iter().map(|pull| format!("  {}  {}", str_of(pull, "external_id"), str_of(pull, "title"))));
    }
    if let Some(threads) = task["thread_states"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("Agents in T3 Code".into());
        lines.extend(threads.iter().map(|thread| format!("  {}  {}", str_of(thread, "status"), Some(str_of(thread, "title")).filter(|title| !title.is_empty()).unwrap_or(str_of(thread, "thread_id")))));
    }
    if let Some(subtasks) = task["subtasks"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("Subtasks".into());
        lines.extend(subtasks.iter().map(task_line));
    }
    lines.join("\n")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn deleting_says_where_the_task_goes() {
        let linear = json!({ "source": "linear", "external_id": "ENG-5", "title": "Fix" });
        assert_eq!(delete_warning(&linear), "Delete ENG-5 \u{201C}Fix\u{201D} in Linear? It is removed there as well as from pm, and that cannot be undone.");
        let github = json!({ "source": "github", "external_id": "acme/app#7", "title": "Bug" });
        assert!(delete_warning(&github).starts_with("GitHub cannot delete issues, so acme/app#7"));
        assert!(delete_warning(&github).ends_with("closed as not planned instead."));
    }

    #[test]
    fn linear_ties_say_what_is_tied_and_what_is_not() {
        let found = json!({
            "projects": [
                { "name": "Website", "slug_id": "aaa", "status": "In Progress", "pm_projects": [{ "client_slug": "acme", "name": "Site" }], "via_team": [] },
                { "name": "Archive", "slug_id": "bbb", "status": "Completed", "pm_projects": [], "via_team": [{ "client_slug": "acme", "name": "Web team" }] },
                { "name": "Billing", "slug_id": "ccc", "status": "Planned", "pm_projects": [], "via_team": [] }
            ],
            "initiatives": [
                { "name": "Acme 2026", "status": "Active", "client": { "slug": "acme" } },
                { "name": "Globex", "status": "Planned", "client": null }
            ]
        });
        let text = linear_ties_text(&found);
        assert!(text.contains("Website") && text.contains("-> acme/Site"));
        assert!(text.contains("read through its team by acme/Web team; `pm linear-ties project bbb`"));
        assert!(text.contains("not in pm; `pm linear-ties project ccc`"));
        assert!(text.contains("-> acme"));
        assert!(text.contains("not in pm; `pm linear-ties client \"Globex\"`"));
    }

    #[test]
    fn quick_links_follow_the_link_settings_and_skip_places_without_an_address() {
        let project = json!({
            "github_repos": ["acme/site", "acme/api"],
            "clickup_targets": [{ "kind": "space", "id": "9", "name": "Client", "url": "https://app.clickup.com/7/v/o/s/9" }, { "kind": "list", "id": "3" }],
            "linear_targets": [{ "kind": "team", "id": "ENG", "name": "Engineering", "url": "https://linear.app/acme/team/ENG/active" }]
        });
        let session = json!({ "notes_root": "/n", "notes_app": "obsidian", "clickup_links": "app", "linear_links": "web" });
        let found = quick_links(&[project], &["Acme/Site.md".to_string()], &session);
        let urls: Vec<&str> = found.iter().map(|(_, _, url)| url.as_str()).collect();
        assert_eq!(urls, vec!["https://github.com/acme/site", "https://github.com/acme/api", "clickup://app.clickup.com/7/v/o/s/9", "https://linear.app/acme/team/ENG/active", "obsidian://open?path=%2Fn%2FAcme%2FSite.md"]);
    }

    #[test]
    fn breaks_are_read_from_words_and_a_plan_is_laid_out_by_day() {
        assert_eq!(parse_breaks(&["Lunch 12:00-12:30".into(), "Walk the dog 15:00-15:15".into()]).unwrap(), vec![json!({ "label": "Lunch", "start": "12:00", "end": "12:30" }), json!({ "label": "Walk the dog", "start": "15:00", "end": "15:15" })]);
        assert_eq!(parse_breaks(&["12:00-12:30".into()]).unwrap()[0]["label"], "Break");
        assert!(parse_breaks(&["Lunch noon".into()]).is_err());
        assert!(parse_breaks(&["none".into()]).unwrap().is_empty());
        let plan = json!({
            "kind": "day", "start_date": "2030-06-12", "end_date": "2030-06-12", "status": "proposed", "source": "claude", "summary": "A light day.", "note": null,
            "days": [{ "day": "2030-06-12", "events": [{ "title": "Call", "busy": true, "start_local": "2030-06-12T10:00", "end_local": "2030-06-12T11:00" }, { "title": "Birthday", "busy": false, "start_local": "2030-06-12T00:00", "end_local": "2030-06-13T00:00" }] }],
            "blocks": [{ "title": "Fix it", "minutes": 60, "reason": "overdue", "start_local": "2030-06-12T08:30", "end_local": "2030-06-12T09:30", "on_calendar": true }],
            "deferred": [{ "title": "Later thing", "reason": "no room" }]
        });
        let text = plan_text(&plan);
        let fix = text.find(&format!("{}-{}  Fix it", clock("08:30"), clock("09:30"))).unwrap();
        let call = text.find(&format!("{}-{}  Call", clock("10:00"), clock("11:00"))).unwrap();
        assert!(fix < call && !text.contains("Birthday"));
        assert!(text.contains("proposed, AI (Claude), by") && text.contains("✓ on your calendar") && text.contains("Later thing  no room") && text.starts_with("day plan 2030-06-12"));
        assert!(Cli::try_parse_from(["pm", "agenda", "week", "--book", "--unbook"]).is_err());
        // The older flag names still work.
        assert!(Cli::try_parse_from(["pm", "agenda", "week", "--lock"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "agenda", "--id", "3", "--unlock"]).is_ok());
    }

    #[test]
    fn plans_understand_words_offsets_and_dates() {
        // 2026-12-09 is a Wednesday.
        assert_eq!(plan_day("today", "2026-12-09").unwrap().as_deref(), Some("2026-12-09"));
        assert_eq!(plan_day("Tomorrow", "2026-12-09").unwrap().as_deref(), Some("2026-12-10"));
        assert_eq!(plan_day("monday", "2026-12-09").unwrap().as_deref(), Some("2026-12-14"));
        assert_eq!(plan_day("monday", "2026-12-14").unwrap().as_deref(), Some("2026-12-21"));
        assert_eq!(plan_day("+30", "2026-12-09").unwrap().as_deref(), Some("2027-01-08"));
        assert_eq!(plan_day("2027-02-28", "2026-12-09").unwrap().as_deref(), Some("2027-02-28"));
        assert_eq!(plan_day("none", "2026-12-09").unwrap(), None);
        assert!(plan_day("someday", "2026-12-09").is_err());
        assert_eq!(day_string(day_number("2028-02-29").unwrap() + 1), "2028-03-01");
        assert_eq!(weekday(day_number("2026-12-09").unwrap()), 2);
    }

    #[test]
    fn proposed_tasks_get_due_dates_for_all_or_one() {
        let say = |values: &[&str]| values.iter().map(|value| value.to_string()).collect::<Vec<_>>();
        assert_eq!(task_due_days(&[], 2, "2026-12-09").unwrap(), vec![None, None]);
        assert_eq!(task_due_days(&say(&["tomorrow"]), 2, "2026-12-09").unwrap(), vec![Some("2026-12-10".into()), Some("2026-12-10".into())]);
        assert_eq!(task_due_days(&say(&["tomorrow", "2=2026-12-31"]), 2, "2026-12-09").unwrap(), vec![Some("2026-12-10".into()), Some("2026-12-31".into())]);
        assert_eq!(task_due_days(&say(&["2=+3"]), 2, "2026-12-09").unwrap(), vec![None, Some("2026-12-12".into())]);
        assert!(task_due_days(&say(&["3=today"]), 2, "2026-12-09").is_err());
        assert!(task_due_days(&say(&["0=today"]), 2, "2026-12-09").is_err());
    }

    #[test]
    fn upcoming_groups_by_day_with_a_planned_day_winning() {
        let tasks = vec![
            json!({ "id": 1, "title": "Late", "state": "open", "due_date": "2026-12-01", "source": "clickup" }),
            json!({ "id": 2, "title": "Planned over due", "state": "open", "due_date": "2026-12-01", "planned_for": "2026-12-10", "source": "clickup" }),
            json!({ "id": 3, "title": "Next week", "state": "open", "due_date": "2026-12-15", "source": "clickup" }),
        ];
        let text = upcoming_text(&tasks, "2026-12-09");
        let order: Vec<&str> = text.lines().filter(|line| !line.starts_with(' ')).collect();
        assert_eq!(order, vec!["Overdue", "Tomorrow", "Next week"]);
    }

    #[test]
    fn planning_opens_on_tomorrow_from_2pm() {
        assert_eq!(default_plan_day("2026-12-11", 9), "2026-12-11");
        assert_eq!(default_plan_day("2026-12-11", 13), "2026-12-11");
        assert_eq!(default_plan_day("2026-12-11", 14), "2026-12-12");
        assert_eq!(default_plan_day("2026-12-31", 23), "2027-01-01");
    }

    #[test]
    fn today_keeps_only_what_is_overdue_or_due_by_tomorrow() {
        let tasks = vec![
            json!({ "id": 1, "state": "open", "due_date": "2026-12-01" }),
            json!({ "id": 2, "state": "open", "due_date": "2026-12-10T00:00:00Z" }),
            json!({ "id": 3, "state": "open", "due_date": "2026-12-11" }),
            json!({ "id": 4, "state": "open", "due_date": "2026-12-12" }),
            json!({ "id": 5, "state": "open", "due_date": "2026-12-01", "planned_for": "2026-12-20" }),
            json!({ "id": 6, "state": "open" }),
        ];
        let ids: Vec<u64> = tasks.iter().filter(|task| is_due_soon(task, "2026-12-10")).map(|task| num(task, "id") as u64).collect();
        assert_eq!(ids, vec![1, 2, 3]);
    }

    #[test]
    fn subtasks_sit_under_their_parent_or_say_what_they_are_part_of() {
        let tasks = vec![
            json!({ "id": 2, "title": "Child", "state": "open", "parent_id": 1, "parent_title": "Epic", "source": "linear" }),
            json!({ "id": 1, "title": "Epic", "state": "open", "source": "linear" }),
            json!({ "id": 3, "title": "Loose", "state": "open", "parent_id": 9, "parent_title": "Elsewhere", "source": "linear" }),
        ];
        let lines = nested_lines(&tasks);
        assert!(lines[0].contains("Epic") && !lines[0].contains("part of"));
        assert!(lines[1].starts_with("  ↳ ") && lines[1].contains("Child"));
        assert!(lines[2].ends_with("[part of Elsewhere]"));
        assert_eq!(lines.len(), 3);
    }

    #[test]
    fn a_task_line_shows_its_state_focus_and_place() {
        let task = json!({ "id": 12, "state": "active", "focus": true, "title": "Move DNS", "client_slug": "acme", "project_slug": "site", "source": "clickup" });
        assert_eq!(task_line(&task), "   12 [/]* Move DNS  (acme/site, clickup)");
        let busy = json!({ "id": 5, "state": "active", "title": "Fix", "source": "linear", "client_slug": "acme", "thread_status": "needs_you", "pr_count": 1, "planned_for": "2026-12-12" });
        assert_eq!(task_line(&busy), "    5 [/]  Fix  (acme, linear, AGENT NEEDS YOU, PR open, planned 2026-12-12)");
        let dated = json!({ "state": "open", "start_date": "2026-12-10", "source_created_at": "2026-11-01T12:00:00Z", "due_date": "2026-12-01" });
        assert_eq!(task_dates(&dated, "2026-12-08"), vec!["starts 2026-12-10", "OVERDUE 2026-12-01"]);
        let created = json!({ "state": "done", "source_created_at": "2026-11-01T12:00:00Z", "due_date": "2026-12-01" });
        assert_eq!(task_dates(&created, "2026-12-08"), vec!["created 2026-11-01", "due 2026-12-01"]);
        let loose = json!({ "id": 3, "state": "open", "title": "Call", "client_slug": "acme", "source": "github" });
        assert_eq!(task_line(&loose), "    3 [ ]  Call  (acme, github)");
    }

    #[test]
    fn launch_takes_one_action_and_project_edits_keep_only_given_fields() {
        assert!(Cli::try_parse_from(["pm", "launch", "4", "--rex", "--editor"]).is_err());
        assert!(Cli::try_parse_from(["pm", "launch", "4", "--copy"]).is_ok());
        let fields = ProjectFields { repo: vec!["~/sites/a".into(), "~/sites/b".into()], github: vec!["acme/a".into(), "acme/b".into()], ..ProjectFields::default() };
        assert_eq!(fields_json(&fields), json!({ "repos": ["~/sites/a", "~/sites/b"], "github_repos": ["acme/a", "acme/b"] }));
        assert_eq!(github_repos_of(&json!({ "github_repo": "acme/old" })), ["acme/old"]);
        assert_eq!(fields_json(&ProjectFields { repo: vec![String::new()], ..ProjectFields::default() }), json!({ "repos": [] }));
        let pinned = ProjectFields { clickup_account: Some("rob".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&pinned), json!({ "clickup_account": "rob" }));
        let lists = ProjectFields { clickup: vec!["space:9".into(), "42".into()], ..ProjectFields::default() };
        assert_eq!(fields_json(&lists), json!({ "clickup_targets": ["space:9", "42"] }));
        assert_eq!(fields_json(&ProjectFields { agent_app: Some("codex".into()), ..ProjectFields::default() }), json!({ "agent_app": "codex" }));
        assert_eq!(fields_json(&ProjectFields { agent_app: Some("default".into()), ..ProjectFields::default() }), json!({ "agent_app": "" }));
        let follow = ProjectFields { auto_pr: Some("client".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&follow), json!({ "auto_pr": null }));
        assert_eq!(pr_setting(&json!({ "auto_pr": null, "client_auto_pr": true })), "opened when an agent finishes (client's setting)");
        assert_eq!(pr_setting(&json!({ "auto_pr": false, "client_auto_pr": true })), "not opened unless you ask");
        let everyone = ProjectFields { assigned: Some("all".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&everyone), json!({ "assigned_only": false }));
        assert!(Cli::try_parse_from(["pm", "project", "edit", "x", "--assigned", "some"]).is_err());
        let cleared = ProjectFields { clickup: vec![String::new()], ..ProjectFields::default() };
        assert_eq!(fields_json(&cleared), json!({ "clickup_targets": [] }));
    }

    #[test]
    fn a_chosen_notes_file_must_be_inside_the_notes_folder() {
        assert_eq!(notes_relative("/Users/me/notes/clients/", "/Users/me/notes/clients/acme/site.md").unwrap(), "acme/site.md");
        assert!(notes_relative("/Users/me/notes/clients", "/Users/me/Desktop/site.md").is_err());
        assert_eq!(notes_url("obsidian", "/Users/me/notes/", "acme/site plan.md", Some(4)), "obsidian://open?path=%2FUsers%2Fme%2Fnotes%2Facme%2Fsite%20plan.md");
        assert_eq!(notes_url("zed", "/Users/me/notes", "acme/site plan.md", Some(4)), "zed://file/Users/me/notes/acme/site%20plan.md:4");
        assert!(Cli::try_parse_from(["pm", "notes"]).is_err());
        // Notes make no tasks, so there is no notes task to open and no `pm add`.
        assert!(Cli::try_parse_from(["pm", "notes", "--task", "3"]).is_err());
        assert!(Cli::try_parse_from(["pm", "add", "site", "Move DNS"]).is_err());
        assert!(Cli::try_parse_from(["pm", "notes", "--unlinked"]).is_ok());
        assert!(matches(Some("SITE"), &["acme/site"]) && matches(None, &["x"]) && !matches(Some("blog"), &["acme/site", "Acme › Clients"]));
        assert!(Cli::try_parse_from(["pm", "project", "edit", "x", "--choose-repo", "--repo", "/a"]).is_err());
    }

    #[test]
    fn a_pull_request_standing_is_said_compactly_and_the_follow_up_flags_fit_together() {
        let line = task_line(&json!({ "id": 3, "title": "Fix", "source": "github", "state": "active", "pr_count": 1,
            "pr_status": { "checks": "failing", "review": "changes_requested", "mergeable": "conflicting", "threads": 3 } }));
        assert!(line.contains(", PR open, CI failing, changes requested, 3 open comments, merge conflict"), "{line}");
        assert_eq!(pr_standing(&json!({ "checks": "passing", "review": "approved", "threads": 0 })), ", CI passing, approved");
        assert_eq!(pr_standing(&json!({ "threads": 1 })), ", 1 open comment");
        assert_eq!(pr_standing(&Value::Null), "");
        let text = pull_text(&json!({ "title": "Fix footer", "number": 9, "url": "https://github.com/a/b/pull/9", "head_ref": "eng-1", "pr_checks": "failing", "pr_threads": 1,
            "checks": [{ "name": "lint", "state": "passing" }, { "name": "test", "state": "failing", "url": "https://ci/test" }], "review": "changes_requested",
            "threads": [{ "path": "src/a.js", "line": 12, "comments": [{ "author": "sam", "body": "Breaks on mobile.\nMore" }] }], "requested_changes": [{ "author": "sam", "body": "Add a test." }] }));
        assert!(text.contains("Standing CI failing, 1 open comment") && text.contains("failing  test  https://ci/test") && !text.contains("lint  ") && text.contains("(1 of 2 passing)"), "{text}");
        assert!(text.contains("src/a.js:12  sam: Breaks on mobile.") && text.contains("sam: Add a test."), "{text}");
        assert!(Cli::try_parse_from(["pm", "pr", "4", "--rerun"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "launch", "4", "--fix-ci"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "launch", "4", "--address-review", "--model", "m", "--provider", "p"]).is_ok());
        for bad in [["--fix-ci", "--address-review"], ["--fix-ci", "--rex"], ["--address-review", "--copy"], ["--fix-ci", "--new"]] {
            assert!(Cli::try_parse_from(["pm", "launch", "4", bad[0], bad[1]]).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn ignoring_events_by_title() {
        let plan = json!({ "days": [{ "events": [
            { "key": "a@1", "title": "Standup", "busy": true, "ignored": false },
            { "key": "b@2", "title": "Dentist", "busy": true, "ignored": false },
            { "key": "c@3", "title": "Old call", "busy": false, "ignored": true }] }] });
        assert_eq!(ignored_keys(&plan, &["stand".into()], &[]).unwrap(), vec!["c@3", "a@1"]);
        assert_eq!(ignored_keys(&plan, &[], &["all".into()]).unwrap(), Vec::<String>::new());
        assert!(ignored_keys(&plan, &["nothing like it".into()], &[]).is_err());
        assert!(ignored_keys(&plan, &[], &["dentist".into()]).is_err());
    }

    #[test]
    fn a_destination_is_picked_by_part_of_its_name() {
        let list = vec![json!({ "label": "GitHub · acme/site" }), json!({ "label": "ClickUp · Web › Backlog" }), json!({ "label": "ClickUp · Web › Inbox" })];
        assert_eq!(str_of(pick_destination(&list, None).unwrap(), "label"), "GitHub · acme/site");
        assert_eq!(str_of(pick_destination(&list, Some("backlog")).unwrap(), "label"), "ClickUp · Web › Backlog");
        assert!(pick_destination(&list, Some("clickup")).is_err());
        assert!(pick_destination(&list, Some("linear")).is_err());
        assert!(Cli::try_parse_from(["pm", "new", "Fix", "-p", "acme/site"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new", "-p", "acme/site", "--destinations"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new", "Fix", "-p", "acme/site", "--destinations"]).is_err());
    }

    #[test]
    fn jira_connects_with_a_token_and_projects_follow_jira_keys() {
        assert!(Cli::try_parse_from(["pm", "connect", "jira", "--site", "acme", "--email", "a@b.c", "--token", "x"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "project", "edit", "site", "--jira", "WEB", "--jira", "API", "--jira-account", "a@b.c"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "project", "edit", "site", "--add-jira", "WEB", "--remove-jira", "API"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "project", "edit", "site", "--jira", "WEB", "--add-jira", "API"]).is_err());
        assert!(Cli::try_parse_from(["pm", "jira", "web", "--refresh"]).is_ok());
        let fields = ProjectFields { jira: vec!["WEB".into(), " ".into()], jira_account: Some("a@b.c".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&fields), json!({ "jira_account": "a@b.c", "jira_targets": ["WEB"] }));
        let jira = json!([{ "kind": "project", "id": "WEB", "name": "Website" }]);
        assert_eq!(edit_targets(&jira, &["API".into()], &["project:web".into()]).unwrap(), json!(["API"]));
        // Jira needs a site and an email before anything is sent; other providers refuse its flags.
        let api = Api::bare("http://127.0.0.1:1");
        let out = Out { json: true };
        let missing = |login: JiraLogin| connect(&api, "jira", true, login, "Connected", &out).unwrap_err().to_string();
        assert!(missing(JiraLogin { site: None, email: Some("a@b.c".into()), token: Some("x".into()) }).contains("--site"));
        assert!(missing(JiraLogin { site: Some("acme".into()), email: None, token: Some("x".into()) }).contains("--email"));
        assert!(connect(&api, "github", true, JiraLogin { site: Some("acme".into()), email: None, token: None }, "Connected", &out).unwrap_err().to_string().contains("pm connect jira"));
        // An account says whether it works, and the account commands parse.
        assert_eq!(account_status(&json!({ "status": "ok", "disabled": false })), "connected");
        assert_eq!(account_status(&json!({ "status": "ok", "disabled": true })), "disabled");
        assert_eq!(account_status(&json!({ "status": "needs_reconnect", "status_message": "revoked" })), "needs reconnecting: revoked");
        assert_eq!(account_status(&json!({ "status": "unknown" })), "not checked yet");
        for command in ["check", "reconnect", "enable", "disable", "delete"] {
            assert!(Cli::try_parse_from(["pm", "accounts", command, "3"]).is_ok());
        }
        assert!(Cli::try_parse_from(["pm", "disconnect", "3"]).is_ok());
        let shown = quick_links(&[json!({ "jira_targets": [{ "kind": "project", "id": "WEB", "name": "Website", "url": "https://acme.atlassian.net/browse/WEB" }] })], &[], &json!({}));
        assert_eq!(shown, vec![("jira".to_string(), "Website".to_string(), "https://acme.atlassian.net/browse/WEB".to_string())]);
    }

    #[test]
    fn a_tie_is_matched_by_id_or_part_of_its_name() {
        let all = vec![json!({ "id": "a1", "name": "Acme 2026" }), json!({ "id": "b2", "name": "Acme Archive" }), json!({ "id": "c3", "name": "Globex" })];
        assert_eq!(str_of(match_tie(&all, "Linear initiative", "c3").unwrap(), "name"), "Globex");
        assert_eq!(str_of(match_tie(&all, "Linear initiative", "glob").unwrap(), "id"), "c3");
        assert!(match_tie(&all, "ClickUp workspace", "acme").unwrap_err().contains("more than one ClickUp workspace"));
        assert!(match_tie(&all, "Linear initiative", "umbrella").unwrap_err().contains("Yours: Acme 2026; Acme Archive; Globex"));
    }

    #[test]
    fn clickup_targets_can_be_added_and_removed_by_id() {
        let current = json!([{ "kind": "space", "id": "9", "name": "Client" }, { "kind": "list", "id": "42" }]);
        let edited = edit_targets(&current, &["folder:7".into()], &["space:9".into()]).unwrap();
        assert_eq!(edited, json!([{ "kind": "list", "id": "42" }, "folder:7"]));
        assert!(edit_targets(&current, &[], &["5".into()]).is_err());
        assert_eq!(clickup_label(&current[0]), "space Client (9)");
        assert_eq!(clickup_label(&current[1]), "list 42");
        assert!(Cli::try_parse_from(["pm", "project", "edit", "x", "--clickup", "1", "--add-clickup", "2"]).is_err());
        let linear = json!([{ "kind": "team", "id": "ENG", "name": "Engineering" }]);
        assert_eq!(edit_targets(&linear, &["project:abc".into()], &["team:eng".into()]).unwrap(), json!(["project:abc"]));
        let teams = ProjectFields { linear: vec!["ENG".into()], linear_account: Some("rob".into()), ..ProjectFields::default() };
        assert_eq!(fields_json(&teams), json!({ "linear_account": "rob", "linear_targets": ["ENG"] }));
        assert_eq!(account_line(&json!({ "id": 3, "provider": "github", "login": "octo", "name": "Octo Cat" })), "   3 github   octo (Octo Cat)");
        assert_eq!(num(&json!({ "n": "7" }), "n"), 7);
    }
    #[test]
    fn a_notes_outline_prints_as_a_tree_and_the_meeting_command_parses() {
        let outline = json!({
            "client": { "name": "Acme Co" }, "project": null,
            "projects": [{ "name": "Site", "status": "active", "tasks": [{ "external_id": "SDC-1", "title": "Hero", "due_date": "2026-12-20" }] }, { "name": "Retainer", "status": "paused", "tasks": [] }],
            "tasks": [{ "external_id": "SDC-5", "title": "Loose", "due_date": null }]
        });
        let text = outline_text(&outline);
        assert!(text.starts_with("Acme Co\n  Site (active)\n    SDC-1"), "{text}");
        assert!(text.contains("(due 2026-12-20)") && text.contains("  Retainer (paused)\n    No open tasks") && text.contains("  No project\n    SDC-5"));
        assert!(outline_text(&json!({ "client": null })).contains("not tied to a client"));
        assert!(Cli::try_parse_from(["pm", "meeting", "acme", "--project", "site", "--title", "Kickoff", "--date", "2026-12-11"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "note", "outline", "3"]).is_ok());
    }

    #[test]
    fn a_github_repository_is_private_and_named_like_the_project_unless_asked() {
        let flags = |args: &[&str]| match Cli::try_parse_from(["pm", "onboard", "Acme", "--management", "external", "-p", "Site"].iter().chain(args)).unwrap().command {
            Cmd::Onboard(parsed) => repo_request(&parsed.repo),
            _ => unreachable!(),
        };
        assert_eq!(flags(&[]), None);
        assert_eq!(flags(&["--github-repo"]), Some(json!({ "private": true })));
        assert_eq!(flags(&["--github-repo=acme-site", "--github-owner", "acme", "--public"]), Some(json!({ "name": "acme-site", "owner": "acme", "private": false })));
        assert!(Cli::try_parse_from(["pm", "onboard", "Acme", "--management", "external", "--public"]).is_err());
        assert!(Cli::try_parse_from(["pm", "onboard-project", "acme", "Portal", "--github-repo"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new-repo", "site", "--owner", "acme", "--public", "-p", "acme/site", "-d", "The site"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new-repo", "--owners"]).is_ok());
        assert!(Cli::try_parse_from(["pm", "new-repo"]).is_err());
        assert!(Cli::try_parse_from(["pm", "new-repo", "--owners", "--public"]).is_err());
    }
}
