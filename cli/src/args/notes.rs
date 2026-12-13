//! Arguments of `pm note`.

use super::*;

#[derive(Args)]
pub(crate) struct NoteCmd {
    #[command(subcommand)]
    pub(crate) command: NoteSub,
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
    /// Delete a note (here and, at the next sync, its file).
    Rm { id: i64 },
    /// Sync `~/.pm/notes/` with pm now. `pm agent` does it by itself every little while.
    Sync,
    /// How the last sync of `~/.pm/notes/` went, how many notes are waiting for the next one, and the conflict copies.
    Status,
}
