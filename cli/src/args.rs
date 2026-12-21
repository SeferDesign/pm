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
#[command(name = "pm", version = VERSION, about = "A thin command line for pm: tasks, clients and projects, and the agent on this Mac", arg_required_else_help = true)]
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
    /// Show the API, the agent, and task counts.
    Status,
    /// List open tasks.
    #[command(alias = "tasks")]
    Ls(ListArgs),
    /// Show one task.
    Show { id: u64 },
    /// Print the address of a task's page in pm (the link a note turns into a chip).
    Url {
        id: u64,
        /// Copy it to the clipboard instead.
        #[arg(long)]
        copy: bool,
    },
    /// Change a task's due date in pm or at its source (ClickUp, Linear or Jira; GitHub issues have none): today, tomorrow, monday, a date, or none.
    Due {
        id: u64,
        /// today, tomorrow, monday (the next one), +N (days from now), YYYY-MM-DD, or none to remove the due date.
        when: String,
    },
    /// Change a task's description in pm or at its source (GitHub, ClickUp or Linear), as Markdown: from TEXT, from --file (- for stdin), or --clear.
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
    /// Make a task in pm (the default), or at GitHub, ClickUp or Linear, in the project's repository, list or team, assigned to you (not Jira: pm cannot make Jira issues).
    New(NewArgs),
    /// Start a task: in pm, GitHub, ClickUp, Linear or Jira, assign it to you (and move it to a working status).
    Start { id: u64 },
    /// Mark a task as in review: in ClickUp, Linear or Jira it moves to a matching review status if there is one; otherwise only pm remembers.
    InReview { id: u64 },
    /// Finish a task: close it in pm or GitHub, or move it to its done status in ClickUp, Linear or Jira.
    Done { id: u64 },
    /// Open a task again: reopen it in pm or GitHub, or move it back to its open status in ClickUp, Linear or Jira.
    Reopen { id: u64 },
    /// Close a task as not planned: close it as not planned in pm or GitHub, or cancel it in ClickUp, Linear or Jira.
    Drop { id: u64 },
    /// Delete a task at its source (Linear, ClickUp or Jira; GitHub cannot delete issues, so it closes it as not planned). Asks first.
    Delete {
        id: u64,
        /// Do not ask: needed when there is no terminal to ask on.
        #[arg(long)]
        yes: bool,
    },
    /// Find tasks, projects and clients by name.
    Search {
        #[arg(required = true, num_args = 1..)]
        text: Vec<String>,
    },
    /// List clients.
    Clients {
        /// active (default), paused, done or all.
        #[arg(long)]
        status: Option<String>,
    },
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
    /// Notes written in pm (web, Mac, iPhone and iPad), kept in step with `~/.pm/notes/` by `pm agent`.
    Note(NoteCmd),
    /// Run launches queued from the web app on this Mac, and keep its notes and agent logs in step with pm.
    Agent(AgentArgs),
}
