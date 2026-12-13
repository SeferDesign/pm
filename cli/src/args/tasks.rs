//! Arguments of the commands that list, show, start and make tasks and projects.

use super::*;

#[derive(Args)]
pub(crate) struct ListArgs {
    #[arg(long)]
    pub(crate) client: Option<String>,
    #[arg(long)]
    pub(crate) project: Option<String>,
    /// github, clickup, linear or jira.
    #[arg(long)]
    pub(crate) source: Option<String>,
    /// open (default), active, waiting, in_review, done (closed either way), completed, not_planned (closed without doing it) or all.
    #[arg(long)]
    pub(crate) state: Option<String>,
    /// Only focus tasks.
    #[arg(long)]
    pub(crate) focus: bool,
    /// Only stale tasks: open ones with no activity for N days (default: the stale setting, 30), the stalest first. A task you focused, planned, started or put an agent on lately is not stale.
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

/// What `pm upcoming` lists.
#[derive(clap::ValueEnum, Clone, Copy, Debug, PartialEq, Default)]
pub(crate) enum UpcomingShow {
    /// Tasks and events.
    #[default]
    All,
    Tasks,
    Events,
}
