//! The command line: every command, its flags and its subcommands.

use super::*;

pub(crate) const VERSION: &str = env!("PM_VERSION");

#[derive(Parser)]
#[command(name = "pm", version = VERSION, about = "Every client project and task in one place, and a launchpad for the work", arg_required_else_help = true)]
pub(crate) struct Cli {
    /// Print one JSON object instead of text.
    #[arg(long, global = true)]
    pub(crate) json: bool,
    #[command(subcommand)]
    pub(crate) command: Cmd,
}

// Parsed once per run, so the size of the largest variant does not matter.
#[allow(clippy::large_enum_variant)]
#[derive(Subcommand)]
pub(crate) enum Cmd {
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
    /// Tasks someone else assigned to you that you have not seen yet, and who assigned each (when the source says). `--seen` says you have: all of them, or the ids given.
    Assigned {
        /// Mark them seen.
        #[arg(long)]
        seen: bool,
        /// With --seen: only these tasks.
        ids: Vec<u64>,
    },
    /// What needs working on now: open tasks that are overdue or planned or due today or tomorrow, with a warning for any day or week booked with more than the working day holds.
    Today,
    /// Days and weeks with more planned than the working day holds. `--fix` pushes the lowest-ranked work to the next day with room (it changes the day pm keeps for a task, never anything at its source).
    Capacity {
        /// Push the lowest-ranked work off each overbooked day or week.
        #[arg(long)]
        fix: bool,
    },
    /// The task to work on next: the earliest of what `pm today` lists that is not a pull request and has no agent on it. `--start` starts an agent on it, as `pm launch` does.
    Next {
        /// Start an agent on it (in the project's app, else the one chosen in Settings).
        #[arg(long)]
        start: bool,
    },
    /// Open pull requests and where each stands, those that need attention first (failing checks, changes requested, open comments, a merge conflict).
    Prs,
    /// Open tasks with a day (planned, else due) and calendar events: overdue, today, tomorrow, this week, later.
    Upcoming {
        /// Show a month as a calendar instead of the list: this month, or YYYY-MM.
        #[arg(long, value_name = "MONTH", num_args = 0..=1, default_missing_value = "")]
        calendar: Option<String>,
        /// What to show: `all` (tasks and the events on the calendars you use for planning, the default), `tasks` or `events`.
        #[arg(long, value_enum, default_value_t = UpcomingShow::All)]
        show: UpcomingShow,
    },
    /// What agents used and what it cost (an estimate: tokens at the model's list price), for the account, one task or one client, with
    /// Claude's usage limits where they can be read. `pm agent` reads the logs on this Mac every few minutes; `--sync` does it now.
    Usage {
        /// One task's usage (everything run on its branch), all time.
        #[arg(long, conflicts_with_all = ["client", "by"])]
        task: Option<u64>,
        /// One client's usage over the last --days.
        #[arg(long, conflicts_with = "by")]
        client: Option<String>,
        /// Group the account's usage by day, week or month.
        #[arg(long, value_parser = ["day", "week", "month"], default_value = "day")]
        by: String,
        /// How many days back (1 to 400; 30 by day, 84 by week, 365 by month for the account, 90 for a client).
        #[arg(long)]
        days: Option<u32>,
        /// Read the logs on this Mac and send them to pm first.
        #[arg(long)]
        sync: bool,
    },
    /// How agents did: runs by app and model and how many ended in a merged pull request. With a task id, the runs made on that task.
    Runs {
        /// A task id: list the runs made on it instead.
        task: Option<u64>,
        /// How many days back the numbers go (1 to 365).
        #[arg(long, default_value_t = 90)]
        days: u32,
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
    /// Every client's week at once: what got done, what slipped (planned or due earlier, still open), what is in progress and what is coming up.
    Review {
        /// How many days back (and ahead) to look.
        #[arg(long, default_value_t = 7)]
        days: u32,
        /// Copy it to the clipboard instead of printing it.
        #[arg(long)]
        copy: bool,
    },
    /// Wrap up the day: what got done and what is still open from today's plan or due dates. --carry plans what is left for the next working day.
    Wrapup {
        /// Plan what is still open for the next working day (or --to): only the day pm keeps, nothing at the source or on your calendar.
        #[arg(long)]
        carry: bool,
        /// With --carry, the day to plan them for (YYYY-MM-DD) instead of the next working day.
        #[arg(long)]
        to: Option<String>,
        /// With --carry, leave these tasks where they are (repeat for several).
        #[arg(long = "skip", value_name = "ID")]
        skip: Vec<i64>,
        /// Copy the wrap-up to the clipboard instead of printing it.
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
    /// Mark a task as waiting (on the client, say): it leaves Today and your plans until the follow-up day. In ClickUp, Linear or Jira it moves to a matching status if the list or team has one; otherwise only pm remembers.
    Wait {
        id: u64,
        /// Who it is waiting on.
        #[arg(long = "on")]
        on: Option<String>,
        /// The day to follow up: today, tomorrow, monday, +N (days), a date like 2026-12-31, or none.
        #[arg(long)]
        until: Option<String>,
    },
    /// Mark a task as in review: in ClickUp, Linear or Jira it moves to a matching review status if there is one; otherwise only pm remembers.
    InReview { id: u64 },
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
        /// How many days without activity make an open task stale (`pm ls --stale`): 1 to 3650, 30 by default.
        #[arg(long, value_name = "DAYS", value_parser = clap::value_parser!(u32).range(1..=3650))]
        stale_days: Option<u32>,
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
        /// Only projects whose name, client or description has this text.
        #[arg(long, short)]
        q: Option<String>,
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
    /// What pm tells you: the inbox, how you hear about it (push, email, both or neither), and the daily digest. See docs/notifications.md.
    Notify {
        #[command(subcommand)]
        command: Option<NotifySub>,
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
pub(crate) struct LoginArgs {
    /// The API, such as https://api.pm.example.com or http://localhost:9101 for the local stack.
    #[arg(long)]
    pub(crate) url: Option<String>,
    /// Sign in with a code you enter on any device, for a terminal that cannot open a browser (chosen for you over SSH).
    #[arg(long, conflicts_with_all = ["password", "token"])]
    pub(crate) device: bool,
    /// Sign in with your email and password (PM_EMAIL and PM_PASSWORD work too), keeping an API key instead of a browser sign-in.
    #[arg(long, conflicts_with = "token")]
    pub(crate) password: bool,
    /// With --password: your email.
    #[arg(long)]
    pub(crate) email: Option<String>,
    /// With --password: a two-factor code.
    #[arg(long)]
    pub(crate) otp: Option<String>,
    /// An API key or token to save as it is (a personal key from Account settings, or API_ACCESS_TOKEN for the local stack).
    #[arg(long)]
    pub(crate) token: Option<String>,
}

#[derive(Args)]
pub(crate) struct ConfigArgs {
    /// The editor command for `pm open` and editor launches, such as zed or "code -n".
    #[arg(long)]
    pub(crate) editor: Option<String>,
    /// Your notes folder on this Mac, which `pm agent` sends to a pm that cannot read it (the cloud one). "" forgets it.
    #[arg(long)]
    pub(crate) notes: Option<String>,
}

#[derive(Args)]
pub(crate) struct ListArgs {
    #[arg(long)]
    pub(crate) client: Option<String>,
    #[arg(long)]
    pub(crate) project: Option<String>,
    /// markdown, github, clickup, linear or jira.
    #[arg(long)]
    pub(crate) source: Option<String>,
    /// open (default), active, waiting, in_review, done (closed either way), completed, not_planned (closed without doing it) or all.
    #[arg(long)]
    pub(crate) state: Option<String>,
    /// Only starred tasks.
    #[arg(long)]
    pub(crate) focus: bool,
    /// Only stale tasks: open ones with no activity for N days (default: the stale setting, 30), the stalest first. A task you starred, planned, started or put an agent on lately is not stale.
    #[arg(long, value_name = "DAYS", num_args = 0..=1, default_missing_value = "true")]
    pub(crate) stale: Option<String>,
    /// Search titles.
    #[arg(long, short)]
    pub(crate) q: Option<String>,
    #[arg(long, default_value_t = 200)]
    pub(crate) limit: u32,
}

#[derive(Args, Default)]
pub(crate) struct LaunchArgs {
    pub(crate) id: u64,
    /// Start an agent in a new worktree, in the project's app, else the one chosen in Settings (the default).
    #[arg(long, group = "action")]
    pub(crate) agent: bool,
    /// Start the agent in this app: t3, claude or codex (instead of the project's or Settings').
    #[arg(long, group = "action", value_parser = ["t3", "claude", "codex"])]
    pub(crate) app: Option<String>,
    /// Start a T3 thread: the same as --app t3.
    #[arg(long, group = "action")]
    pub(crate) t3: bool,
    /// Open a tab in the project's Rex session.
    #[arg(long, group = "action")]
    pub(crate) rex: bool,
    /// Open the repository in the editor.
    #[arg(long, group = "action")]
    pub(crate) editor: bool,
    /// Copy the task as a prompt.
    #[arg(long, group = "action")]
    pub(crate) copy: bool,
    /// With T3 Code: start a new thread even if one for this task is still open (normally pm switches to that one).
    #[arg(long, conflicts_with_all = ["rex", "editor", "copy"])]
    pub(crate) new: bool,
    /// Send an agent back to the task's pull request to fix its failing checks (the prompt is made from what GitHub says is failing).
    #[arg(long, conflicts_with_all = ["rex", "editor", "copy", "new", "address_review"])]
    pub(crate) fix_ci: bool,
    /// Send an agent back to the task's pull request to answer its review comments.
    #[arg(long, conflicts_with_all = ["rex", "editor", "copy", "new", "fix_ci"])]
    pub(crate) address_review: bool,
    /// Which of the project's folders, when it has more than one (its name or path). Not needed to switch to a thread that is already open.
    #[arg(long, conflicts_with = "copy")]
    pub(crate) repo: Option<String>,
    /// The T3 Code provider instance for this thread (use with --model); the project's choice otherwise.
    #[arg(long, requires = "model", conflicts_with_all = ["rex", "editor", "copy"])]
    pub(crate) provider: Option<String>,
    /// The T3 Code model for this thread (use with --provider).
    #[arg(long, requires = "provider", conflicts_with_all = ["rex", "editor", "copy"])]
    pub(crate) model: Option<String>,
}

#[derive(Args)]
pub(crate) struct AgendaArgs {
    /// day (default) or week.
    #[arg(default_value = "day", value_parser = ["day", "week"])]
    pub(crate) kind: String,
    /// The day (YYYY-MM-DD), or any day of the week; today if left out, or tomorrow once it is 2pm or later.
    pub(crate) date: Option<String>,
    /// Plan by project (events read "Client - project") or by task; your planning setting if left out.
    #[arg(long, value_parser = ["project", "task"])]
    pub(crate) by: Option<String>,
    /// Ask for this change (to a plan made now, or with --id to an existing one), in your own words.
    #[arg(long, short = 'i')]
    pub(crate) instruction: Option<String>,
    /// Use the plan with this id instead of making a new one (to book, unbook, show or change it).
    #[arg(long)]
    pub(crate) id: Option<u64>,
    /// Make the rule-based plan without asking AI.
    #[arg(long = "no-ai", alias = "no-claude")]
    pub(crate) no_claude: bool,
    /// With --id: ignore the calendar events whose title contains this, so their time is free (then `--rerun` to plan again). Repeat for more.
    #[arg(long, requires = "id")]
    pub(crate) ignore: Vec<String>,
    /// With --id: count events you ignored again (a title, or "all").
    #[arg(long, requires = "id")]
    pub(crate) unignore: Vec<String>,
    /// With --id: plan again from scratch with the same request and settings, counting ignored events as free.
    #[arg(long, requires = "id", conflicts_with_all = ["book", "unbook", "discard"])]
    pub(crate) rerun: bool,
    /// Put the plan on your calendar after showing it.
    #[arg(long, alias = "lock")]
    pub(crate) book: bool,
    /// Take a booked plan off your calendar.
    #[arg(long, alias = "unlock", conflicts_with = "book")]
    pub(crate) unbook: bool,
    /// Remove the plan (and its calendar events).
    #[arg(long, conflicts_with_all = ["book", "unbook"])]
    pub(crate) discard: bool,
    /// Show the newest plan for the day or week instead of making one.
    #[arg(long)]
    pub(crate) show: bool,
}

#[derive(Args)]
pub(crate) struct NewArgs {
    /// The task's title (leave out with --destinations).
    pub(crate) title: Option<String>,
    /// The project it belongs to: client/project, or its id. Its repository, list or team decides where the task is made.
    #[arg(short, long)]
    pub(crate) project: String,
    /// A longer description (Markdown).
    #[arg(short, long)]
    pub(crate) body: Option<String>,
    /// Where, when the project follows more than one place: part of the name shown by --destinations ("Backlog").
    #[arg(long = "in")]
    pub(crate) destination: Option<String>,
    /// Leave it unassigned (the default is to assign it to you).
    #[arg(long)]
    pub(crate) unassigned: bool,
    /// A due date: today, tomorrow, monday, +N or YYYY-MM-DD. ClickUp and Linear only: GitHub issues have none.
    #[arg(long, value_name = "DATE")]
    pub(crate) due: Option<String>,
    /// List where this project's tasks can be made instead of making one.
    #[arg(long, conflicts_with_all = ["title", "body", "destination", "unassigned", "due"])]
    pub(crate) destinations: bool,
}

/// What onboarding takes to make a GitHub repository for the new project.
#[derive(Args)]
pub(crate) struct RepoFlags {
    /// Also make a GitHub repository for the project, and have the project follow it. Private, and named like the project, unless you give a name (--github-repo=name).
    #[arg(long, value_name = "NAME", num_args = 0..=1, default_missing_value = "", require_equals = true)]
    pub(crate) github_repo: Option<String>,
    /// Who owns that repository: an organization, or your own login (the default). `pm new-repo --owners` lists them.
    #[arg(long, value_name = "LOGIN", requires = "github_repo")]
    pub(crate) github_owner: Option<String>,
    /// Make that repository public instead of private.
    #[arg(long, requires = "github_repo")]
    pub(crate) public: bool,
}

#[derive(Args)]
pub(crate) struct NewRepoArgs {
    /// The repository's name (letters, numbers, dots, hyphens and underscores).
    #[arg(required_unless_present = "owners")]
    pub(crate) name: Option<String>,
    /// Who owns it: an organization you belong to, or your own login (the default). With --owners, see the choices.
    #[arg(long, value_name = "LOGIN")]
    pub(crate) owner: Option<String>,
    /// Make it public instead of private.
    #[arg(long)]
    pub(crate) public: bool,
    /// A short description for the repository.
    #[arg(short, long)]
    pub(crate) description: Option<String>,
    /// A project (client/project, or its id) that should follow the new repository.
    #[arg(short, long, value_name = "PROJECT")]
    pub(crate) project: Option<String>,
    /// List where a repository can be made (your accounts and their organizations) instead of making one.
    #[arg(long, conflicts_with_all = ["owner", "public", "description", "project"])]
    pub(crate) owners: bool,
}

#[derive(Args)]
pub(crate) struct OnboardArgs {
    /// The client's name. Internal work also makes a Linear initiative with it.
    pub(crate) name: String,
    /// internal: managed in Linear, which gets the initiative (and project). external: only added to pm.
    #[arg(long, value_parser = ["internal", "external"])]
    pub(crate) management: String,
    /// A first project, by name. Internal work also makes it in Linear, inside the initiative.
    #[arg(short, long)]
    pub(crate) project: Option<String>,
    /// The Linear team the project belongs to: its key or part of its name (needed with --project when you have more than one team).
    #[arg(long)]
    pub(crate) team: Option<String>,
    #[command(flatten)]
    pub(crate) repo: RepoFlags,
}

#[derive(Args)]
pub(crate) struct OnboardProjectArgs {
    /// The client, by its slug. It has to be tied to a Linear initiative.
    pub(crate) client: String,
    /// The new project's name, made in Linear and in pm.
    pub(crate) name: String,
    /// The Linear team the project belongs to: its key or part of its name (needed when you have more than one team).
    #[arg(long)]
    pub(crate) team: Option<String>,
    #[command(flatten)]
    pub(crate) repo: RepoFlags,
}

#[derive(Subcommand)]
pub(crate) enum CalendarsSub {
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
pub(crate) struct PlanningArgs {
    /// The working day starts at this time, such as 8:30am.
    #[arg(long)]
    pub(crate) work_start: Option<String>,
    /// The working day ends at this time, such as 4:30pm.
    #[arg(long)]
    pub(crate) work_end: Option<String>,
    /// Working days, 0 (Sunday) to 6 (Saturday), such as 1,2,3,4,5.
    #[arg(long)]
    pub(crate) workdays: Option<String>,
    /// A fixed break in every working day: "Lunch 12pm-12:30pm". Repeat for more; "none" clears them.
    #[arg(long = "break")]
    pub(crate) breaks: Vec<String>,
    /// Minutes kept clear for lunch when no event with "lunch" in its name falls in the lunch window (0 turns it off).
    #[arg(long)]
    pub(crate) lunch: Option<u32>,
    /// The lunch window, such as 10am-2pm.
    #[arg(long)]
    pub(crate) lunch_window: Option<String>,
    /// Minutes of room kept around meetings and between blocks.
    #[arg(long)]
    pub(crate) buffer: Option<u32>,
    /// Minutes a task is given when nothing says how long it takes.
    #[arg(long)]
    pub(crate) default_minutes: Option<u32>,
    /// The shortest a task with no estimate and no subtasks is squeezed to, in minutes (30 by default).
    #[arg(long)]
    pub(crate) shortest_task: Option<u32>,
    /// The longest such a task is stretched to, in minutes (90 by default).
    #[arg(long)]
    pub(crate) longest_task: Option<u32>,
    #[arg(long)]
    pub(crate) min_block: Option<u32>,
    #[arg(long)]
    pub(crate) max_block: Option<u32>,
    /// The most task minutes to plan in one day.
    #[arg(long)]
    pub(crate) max_day: Option<u32>,
    /// What a plan is made of by default: project (events read "Client - project") or task.
    #[arg(long, value_parser = ["project", "task"])]
    pub(crate) by: Option<String>,
    /// Let AI propose plans (needs pm agent): on or off.
    #[arg(long = "ai", alias = "claude", value_name = "on|off", value_parser = ["on", "off"])]
    pub(crate) claude: Option<String>,
    /// Your own preferences, given to the AI with every request ("" clears them).
    #[arg(long)]
    pub(crate) preferences: Option<String>,
    /// The time zone to plan in (default: your Mac's, as pm runs it).
    #[arg(long)]
    pub(crate) timezone: Option<String>,
    /// The address of pm's web app, which project events link back to ("" uses the address you book from).
    #[arg(long)]
    pub(crate) app_url: Option<String>,
}

#[derive(Subcommand)]
pub(crate) enum BizSub {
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

#[derive(Subcommand)]
pub(crate) enum NotifySub {
    /// The inbox, newest first (the default). Unseen ones are starred.
    Ls {
        /// Up to 200 instead of the latest 20.
        #[arg(long)]
        all: bool,
        /// Only what you have not seen.
        #[arg(long)]
        unseen: bool,
        #[arg(long)]
        limit: Option<u32>,
    },
    /// Mark everything seen.
    Seen,
    /// Show your choices: channel, event types, digest, quiet hours, and whether email and push are set up.
    Settings,
    /// Change your choices (with no flags, shows them).
    Config(NotifyConfigArgs),
    /// Send a test to the channels you chose and say what happened to each.
    Test,
    /// The morning digest: what it would say now, or `--send` to send it now.
    Digest {
        #[arg(long)]
        send: bool,
    },
}

#[derive(Args, Default)]
pub(crate) struct NotifyConfigArgs {
    /// How you hear: push (iPhone and iPad, and the Mac through pm agent), email, both or neither.
    #[arg(long, value_parser = ["push", "email", "both", "neither"])]
    pub(crate) channel: Option<String>,
    /// Exactly these event types are on, comma separated (review_requested, pr_update, overdue, assigned, agent, source).
    #[arg(long)]
    pub(crate) events: Option<String>,
    /// Switch an event type on. Repeat for more.
    #[arg(long, value_name = "EVENT")]
    pub(crate) on: Vec<String>,
    /// Switch an event type off. Repeat for more.
    #[arg(long, value_name = "EVENT")]
    pub(crate) off: Vec<String>,
    /// The morning digest: on or off.
    #[arg(long, value_name = "on|off", value_parser = ["on", "off"])]
    pub(crate) digest: Option<String>,
    /// When the digest is sent, such as 8am (turns it on unless --digest off).
    #[arg(long)]
    pub(crate) digest_time: Option<String>,
    /// Quiet hours: on or off.
    #[arg(long, value_name = "on|off", value_parser = ["on", "off"])]
    pub(crate) quiet: Option<String>,
    /// When it is quiet, such as 21:00-07:00 (turns quiet hours on unless --quiet off).
    #[arg(long)]
    pub(crate) quiet_hours: Option<String>,
}

/// What can be done to one connected account, by the id `pm accounts` shows.
#[derive(Subcommand)]
pub(crate) enum AccountsSub {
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
pub(crate) enum LinearSub {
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
pub(crate) struct NoteCmd {
    #[command(subcommand)]
    pub(crate) command: NoteSub,
}

#[derive(Args)]
pub(crate) struct MeetingArgs {
    /// The client (slug or name).
    pub(crate) client: String,
    /// One of the client's projects (id, slug or client/slug).
    #[arg(long)]
    pub(crate) project: Option<String>,
    /// The note's title. Default: "Meeting <date>".
    #[arg(long)]
    pub(crate) title: Option<String>,
    /// The day it is for, YYYY-MM-DD. Default: today.
    #[arg(long)]
    pub(crate) date: Option<String>,
}

#[derive(Subcommand)]
pub(crate) enum NoteSub {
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
        /// Only notes whose title, text, client or project has this text.
        #[arg(long, short)]
        q: Option<String>,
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
pub(crate) struct ClientCmd {
    #[command(subcommand)]
    pub(crate) command: ClientSub,
}

#[derive(Subcommand)]
pub(crate) enum ClientSub {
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
        /// The weekdays its work is planned on, such as "tue,thu" or "tue:morning,thu:afternoon" (any day if left out).
        #[arg(long)]
        rhythm: Option<String>,
        /// The hours it pays for each period (see --retainer-period).
        #[arg(long)]
        retainer_hours: Option<f64>,
        /// weekly, monthly (the default) or quarterly.
        #[arg(long, value_parser = ["weekly", "monthly", "quarterly"])]
        retainer_period: Option<String>,
    },
    /// How a client's retainer stands this period: the time logged for it in Biz and not yet on an invoice, against the retainer hours, ahead of, on or behind pace.
    Retainer { client: String },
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
        /// The weekdays (and, if wanted, only the mornings or afternoons) its work is planned on, such as "tue,thu" or "tue:morning,thu:afternoon"; the day and week planners group its tasks there. "none" clears it: any day.
        #[arg(long)]
        rhythm: Option<String>,
        /// The hours it pays for each period; 0 clears the retainer. With the client tied to Biz, `pm client retainer` says how the time logged there stands against it.
        #[arg(long)]
        retainer_hours: Option<f64>,
        /// weekly, monthly (the default) or quarterly.
        #[arg(long, value_parser = ["weekly", "monthly", "quarterly"])]
        retainer_period: Option<String>,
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
pub(crate) struct ProjectCmd {
    #[command(subcommand)]
    pub(crate) command: ProjectSub,
}

#[derive(Args, Default)]
pub(crate) struct ProjectFields {
    /// A repository folder on this Mac. Repeat for a project with more than one folder. Replaces the project's folders;
    /// --repo "" clears them.
    #[arg(long)]
    pub(crate) repo: Vec<String>,
    /// A GitHub repository, owner/name or URL. Repeat for a project with more than one. Replaces the project's repositories;
    /// --github "" clears them.
    #[arg(long)]
    pub(crate) github: Vec<String>,
    /// A ClickUp list, folder or space to follow: its URL, a list id, or space:<id> / folder:<id>. Repeat for more.
    /// Replaces the project's set; --clickup "" clears it.
    #[arg(long)]
    pub(crate) clickup: Vec<String>,
    /// The GitHub account (id or login) that reads the repository ("" for any connected account).
    #[arg(long)]
    pub(crate) github_account: Option<String>,
    /// The ClickUp account (id or login) that reads the list ("" for any connected account).
    #[arg(long)]
    pub(crate) clickup_account: Option<String>,
    /// A Linear team or project to follow: a team key (ENG), team:<key>, project:<id>, or a Linear URL. Repeat for
    /// more. Replaces the project's set; --linear "" clears it.
    #[arg(long)]
    pub(crate) linear: Vec<String>,
    /// The Linear account (id or login) that reads the teams and projects ("" for any connected account).
    #[arg(long)]
    pub(crate) linear_account: Option<String>,
    /// A Jira project to follow: its key (WEB), project:<key>, or a link to the project or one of its issues. Repeat for
    /// more. Replaces the project's set; --jira "" clears it.
    #[arg(long)]
    pub(crate) jira: Vec<String>,
    /// The Jira account (id or email) that reads the projects ("" for any connected account).
    #[arg(long)]
    pub(crate) jira_account: Option<String>,
    /// Standing instructions for agents working on this project, added to every prompt ("" clears them).
    #[arg(long)]
    pub(crate) instructions: Option<String>,
    /// The app this project's agents start in: t3, claude or codex ("default" follows the choice in Settings).
    #[arg(long, value_parser = ["t3", "claude", "codex", "default"])]
    pub(crate) agent_app: Option<String>,
    /// The T3 Code provider instance for this project's threads (use with --agent-model), such as claudeAgent.
    #[arg(long)]
    pub(crate) agent_provider: Option<String>,
    /// The model for this project's threads (use with --agent-provider).
    #[arg(long)]
    pub(crate) agent_model: Option<String>,
    /// Open a pull request when an agent finishes: on, off, or client (follow the client's setting, the default).
    #[arg(long, value_parser = ["on", "off", "client"])]
    pub(crate) auto_pr: Option<String>,
    /// Which GitHub, ClickUp, Linear and Jira issues to pull: mine (assigned to the connected account, the default) or all.
    #[arg(long, value_parser = ["mine", "all"])]
    pub(crate) assigned: Option<String>,
    /// Branch new worktrees start from (defaults to origin's default branch).
    #[arg(long)]
    pub(crate) base: Option<String>,
    /// Notes document or folder, relative to the notes folder ("" to use the client's).
    #[arg(long)]
    pub(crate) notes: Option<String>,
    #[arg(long)]
    pub(crate) description: Option<String>,
}

#[derive(Subcommand)]
pub(crate) enum ProjectSub {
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
pub(crate) struct AgentArgs {
    #[command(subcommand)]
    pub(crate) command: Option<AgentSub>,
    /// Claim and run at most one launch, then exit.
    #[arg(long)]
    pub(crate) once: bool,
}

#[derive(Subcommand)]
pub(crate) enum AgentSub {
    /// Keep the agent running in the background with launchd.
    Install,
    /// Stop and remove the background agent.
    Uninstall,
}

/// What `pm upcoming` lists.
#[derive(clap::ValueEnum, Clone, Copy, Debug, PartialEq, Default)]
pub(crate) enum UpcomingShow {
    /// Tasks and events.
    #[default]
    All,
    Tasks,
    Events,
}
