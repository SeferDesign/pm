//! Arguments of `pm note` and `pm meeting`.

use super::*;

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
