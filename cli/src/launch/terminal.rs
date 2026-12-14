//! Opening a terminal on this Mac in the folder to work in: Rex (the default, one session per project), Ghostty, iTerm 2 or
//! the Mac's own Terminal. The person chooses in Settings; the API puts the choice in each launch's `options`.

use super::*;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Terminal {
    Rex,
    Ghostty,
    ITerm,
    MacTerminal,
}

impl Terminal {
    /// The API's name for it (`terminal_app`).
    pub fn parse(name: &str) -> Option<Self> {
        match name {
            "rex" => Some(Self::Rex),
            "ghostty" => Some(Self::Ghostty),
            "iterm" => Some(Self::ITerm),
            "terminal" => Some(Self::MacTerminal),
            _ => None,
        }
    }

    /// The app's name for people.
    pub fn app_name(self) -> &'static str {
        match self {
            Self::Rex => "Rex",
            Self::Ghostty => "Ghostty",
            Self::ITerm => "iTerm 2",
            Self::MacTerminal => "Terminal",
        }
    }

    /// The name `open -a` and AppleScript know the app by.
    fn bundle_name(self) -> &'static str {
        match self {
            Self::Rex => "Rex",
            Self::Ghostty => "Ghostty",
            Self::ITerm => "iTerm",
            Self::MacTerminal => "Terminal",
        }
    }
}

impl Extras {
    /// The terminal this launch was asked to use: Rex unless the API says otherwise.
    pub(super) fn terminal_app(&self) -> Result<Terminal> {
        match self.terminal.as_deref() {
            None => Ok(Terminal::Rex),
            Some(name) => Terminal::parse(name).ok_or_else(|| coded("invalid_input", format!("{name} is not a terminal pm knows (rex, ghostty, iterm, terminal)"))),
        }
    }
}

/// Whether the app is installed (in the usual folders for apps).
pub(super) fn app_installed(name: &str) -> bool {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    [PathBuf::from("/Applications"), home.join("Applications"), PathBuf::from("/System/Applications"), PathBuf::from("/System/Applications/Utilities")]
        .iter().any(|folder| folder.join(format!("{name}.app")).is_dir())
}

/// A word safe to put in a shell command line.
pub fn shell_quote(word: &str) -> String {
    if !word.is_empty() && word.chars().all(|letter| letter.is_ascii_alphanumeric() || matches!(letter, '-' | '_' | '.' | '/' | ':' | '=' | '+' | ',' | '@' | '%')) {
        return word.to_string();
    }
    format!("'{}'", word.replace('\'', "'\\''"))
}

/// What to type into a new shell to start in `dir` and run `command`, if there is one (the shell stays open when it ends).
pub fn shell_line(dir: &Path, command: Option<&[&str]>) -> String {
    let mut line = format!("cd {}", shell_quote(&dir.to_string_lossy()));
    if let Some(command) = command {
        line.push_str(" && ");
        line.push_str(&command.iter().map(|word| shell_quote(word)).collect::<Vec<_>>().join(" "));
    }
    line
}

/// The AppleScript lines that open a tab in iTerm 2 (a window if there is none) and type `line` into it.
pub fn iterm_script(title: &str, line: &str) -> Vec<String> {
    [
        "tell application \"iTerm\"".to_string(),
        "activate".to_string(),
        "if (count of windows) = 0 then".to_string(),
        "create window with default profile".to_string(),
        "else".to_string(),
        "tell current window to create tab with default profile".to_string(),
        "end if".to_string(),
        "tell current session of current window".to_string(),
        format!("set name to {}", applescript_string(title)),
        format!("write text {}", applescript_string(line)),
        "end tell".to_string(),
        "end tell".to_string(),
    ].into()
}

/// The AppleScript lines that open a window in the Mac's Terminal and type `line` into it.
pub fn terminal_script(title: &str, line: &str) -> Vec<String> {
    [
        "tell application \"Terminal\"".to_string(),
        "activate".to_string(),
        format!("set opened to do script {}", applescript_string(line)),
        format!("set custom title of opened to {}", applescript_string(title)),
        "end tell".to_string(),
    ].into()
}

/// The arguments `open -na Ghostty --args` takes to open a window in `dir`, running `command` through a login shell (so `claude`
/// and `codex` are found) and keeping the window open when it ends.
pub fn ghostty_args(dir: &Path, title: &str, command: Option<&[&str]>, shell: &str) -> Vec<String> {
    let mut args = vec![format!("--working-directory={}", dir.to_string_lossy()), format!("--title={title}")];
    if let Some(command) = command {
        let line = format!("exec {}", command.iter().map(|word| shell_quote(word)).collect::<Vec<_>>().join(" "));
        args.extend(["--wait-after-command=true".into(), "-e".into(), shell.into(), "-l".into(), "-i".into(), "-c".into(), line]);
    }
    args
}

fn osascript(lines: &[String]) -> Result<()> {
    let mut args: Vec<&str> = Vec::new();
    for line in lines {
        args.extend(["-e", line.as_str()]);
    }
    let ran = run_command("osascript", &args, None, None)?;
    if !ran.ok {
        bail!(coded("launch_failed", format!("could not drive the app (allow pm to control it in System Settings > Privacy & Security > Automation): {}", ran.stderr.trim())));
    }
    Ok(())
}

/// Opens a terminal in `tab_dir` for the task (or the project's folder), running `command` (an agent) instead of a shell if given.
/// Rex keeps one session per project and adds a tab to it; the others open a new window or tab each time.
pub(super) fn open_terminal(terminal: Terminal, repo: &Path, tab_dir: &Path, project: Option<&Value>, task: Option<&Value>, command: Option<&[&str]>) -> Result<Outcome> {
    if terminal == Terminal::Rex {
        return open_rex_tab(repo, tab_dir, project, task, command);
    }
    let name = terminal.app_name();
    if !app_installed(terminal.bundle_name()) {
        bail!(coded("launch_failed", format!("{name} is not installed. Install it, or choose another terminal in Settings")));
    }
    let title = task.and_then(|task| text(task, "branch").or_else(|| text(task, "title")))
        .or_else(|| project.and_then(|project| text(project, "slug")))
        .map(String::from)
        .unwrap_or_else(|| repo.file_name().map(|folder| folder.to_string_lossy().into_owned()).unwrap_or_else(|| "pm".into()));
    match terminal {
        Terminal::Ghostty => {
            // Ghostty opens windows from its command line only through `open`, as an app of its own.
            let shell = std::env::var("SHELL").ok().filter(|shell| !shell.is_empty()).unwrap_or_else(|| "/bin/zsh".into());
            let args = ghostty_args(tab_dir, &title, command, &shell);
            let mut open = vec!["-na", "Ghostty", "--args"];
            open.extend(args.iter().map(String::as_str));
            let ran = run_command("open", &open, None, None)?;
            if !ran.ok {
                bail!(coded("launch_failed", format!("could not open Ghostty: {}", ran.stderr.trim())));
            }
        }
        Terminal::ITerm => osascript(&iterm_script(&title, &shell_line(tab_dir, command)))?,
        Terminal::MacTerminal => osascript(&terminal_script(&title, &shell_line(tab_dir, command)))?,
        Terminal::Rex => unreachable!(),
    }
    Ok(Outcome { message: format!("Opened {name} in {}", tab_dir.display()), url: None })
}
