//! Arguments of the commands that list and make tasks.

use super::*;

#[derive(Args)]
pub(crate) struct ListArgs {
    #[arg(long)]
    pub(crate) client: Option<String>,
    #[arg(long)]
    pub(crate) project: Option<String>,
    /// github, clickup, linear, jira or bitbucket.
    #[arg(long)]
    pub(crate) source: Option<String>,
    /// open (default), active, waiting, in_review, done (closed either way), completed, not_planned (closed without doing it) or all.
    #[arg(long)]
    pub(crate) state: Option<String>,
    /// Only stale tasks: open ones with no activity for N days (default: the stale setting, 30), the stalest first. A task you focused, planned, started or put an agent on lately is not stale.
    #[arg(long, value_name = "DAYS", num_args = 0..=1, default_missing_value = "true")]
    pub(crate) stale: Option<String>,
    /// Search titles.
    #[arg(long, short)]
    pub(crate) q: Option<String>,
    #[arg(long, default_value_t = 200)]
    pub(crate) limit: u32,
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
