//! The command line: every command, its flags and its subcommands.

use super::*;

mod clients;
mod notes;
mod setup;
mod tasks;
pub(crate) use clients::*;
pub(crate) use notes::*;
pub(crate) use setup::*;
pub(crate) use tasks::*;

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
    /// Add a task to Focus, so it shows under Focus (--off removes it).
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
    /// Find tasks, projects and clients by name.
    Search {
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// Open a project's or client's GitHub repository, ClickUp, Linear or Jira places: `pm go site clickup`.
    Go {
        /// Project id, slug or client/slug, or @client for a client's places.
        project: String,
        /// github, clickup, linear or jira. Without one, every link is listed.
        kind: Option<String>,
    },
    /// Show or change settings shared with the web app.
    Settings {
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
    /// Refresh GitHub, ClickUp, Linear and Jira tasks, or just one (github, clickup, linear, jira).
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
