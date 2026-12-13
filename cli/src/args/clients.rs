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
    #[arg(long)]
    pub(crate) description: Option<String>,
}

// Parsed once per run, so the size of the largest variant costs nothing.
#[allow(clippy::large_enum_variant)]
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
        #[command(flatten)]
        fields: ProjectFields,
    },
}
