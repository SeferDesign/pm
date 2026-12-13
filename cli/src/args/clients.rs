//! Arguments of `pm client` and `pm project`.

use super::*;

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
    },
    /// Change a client.
    Edit {
        client: String,
        #[arg(long)]
        name: Option<String>,
        /// A "#rrggbb" color of your own. A client tied to a Linear initiative follows its color until you set one; "" goes back to following it.
        #[arg(long)]
        color: Option<String>,
        /// Standing instructions for agents working for this client, added to every prompt ("" clears them).
        #[arg(long)]
        instructions: Option<String>,
        /// `--archive true` hides it everywhere; `--archive false` shows it again.
        #[arg(long)]
        archive: Option<bool>,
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
    /// Standing instructions for agents working on this project, added to every prompt ("" clears them).
    #[arg(long)]
    pub(crate) instructions: Option<String>,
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
    /// Remove a project from pm.
    Rm { project: String },
    /// Change a project.
    Edit {
        project: String,
        #[arg(long)]
        name: Option<String>,
        /// active, paused or done.
        #[arg(long)]
        status: Option<String>,
        #[command(flatten)]
        fields: ProjectFields,
    },
}
