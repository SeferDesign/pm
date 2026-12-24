//! Arguments of the commands that set pm up: signing in, the editor and the agent.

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
    /// The editor command the agent falls back to when the API does not say which editor was chosen (the choice is saved in Settings), such as zed or "code -n".
    #[arg(long)]
    pub(crate) editor: Option<String>,
}

#[derive(Args)]
pub(crate) struct AgentArgs {
    #[command(subcommand)]
    pub(crate) command: Option<AgentSub>,
    /// Claim and run at most one launch, then exit.
    #[arg(long)]
    pub(crate) once: bool,
    /// Only do AI work (research, design, planning and questions), and only while the Mac's agent is offline. For an always-on box.
    #[arg(long, global = true)]
    pub(crate) standby: bool,
}

#[derive(Subcommand)]
pub(crate) enum AgentSub {
    /// Keep the agent running in the background (launchd on macOS, systemd on Linux).
    Install,
    /// Stop and remove the background agent.
    Uninstall,
}
