//! Arguments of the commands that set pm up: signing in, planning, notifications, accounts, Linear and the agent.

use super::*;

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
