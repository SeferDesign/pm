//! The saved settings in `~/.pm/config.json` (or `$PM_HOME`): which API to talk to, its token, and the editor. With no
//! file, pm talks to the local Docker stack with its development token, so it works straight after `npm start`.
//! PM_URL, PM_TOKEN and PM_EDITOR override the file.

use std::fs;
use std::path::PathBuf;

use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};

pub const DEFAULT_URL: &str = "https://api.pm.loc:9543";
pub const DEFAULT_TOKEN: &str = "local-development-api-token";

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct Config {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub token: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub editor: Option<String>,
    /// A browser or device-code sign-in: short-lived tokens that `oauth::bearer` renews as needed. Used before `token`.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub oauth: Option<OAuthLogin>,
    /// The notes folder on this Mac, which `pm agent` sends to a pm that cannot read it (PM_NOTES_DIR overrides).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub notes: Option<String>,
    /// Who is signed in, for `pm login` to say.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub email: Option<String>,
}

/// What a sign-in through the web page keeps: the tokens, and what refreshing and signing out need.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OAuthLogin {
    pub client_id: String,
    pub access_token: String,
    pub refresh_token: String,
    /// When the access token stops working, in seconds since 1970.
    pub expires_at: i64,
    pub token_url: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub revoke_url: Option<String>,
    pub scope: String,
}

impl Config {
    pub fn url(&self) -> String {
        env("PM_URL").or_else(|| self.url.clone()).unwrap_or_else(|| DEFAULT_URL.into())
    }

    pub fn token(&self) -> String {
        env("PM_TOKEN").or_else(|| self.token.clone()).unwrap_or_else(|| DEFAULT_TOKEN.into())
    }

    /// The credential to send: PM_TOKEN, else the browser sign-in (renewed when it is about to expire), else the saved key or
    /// token, else the local stack's development token.
    pub fn bearer(&self) -> Result<String> {
        if let Some(token) = env("PM_TOKEN") {
            return Ok(token);
        }
        if self.oauth.is_some() {
            return crate::oauth::bearer(self);
        }
        Ok(self.token())
    }

    pub fn notes_dir(&self) -> Option<String> {
        env("PM_NOTES_DIR").or_else(|| self.notes.clone())
    }

    pub fn editor(&self) -> Option<String> {
        env("PM_EDITOR").or_else(|| self.editor.clone())
    }
}

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|value| !value.trim().is_empty())
}

pub fn home() -> Result<PathBuf> {
    match std::env::var_os("PM_HOME") {
        Some(dir) if !dir.is_empty() => Ok(PathBuf::from(dir)),
        _ => Ok(PathBuf::from(std::env::var_os("HOME").context("HOME is not set; set PM_HOME to choose where pm keeps its files")?).join(".pm")),
    }
}

/// Creates the folder, readable only by you since it holds the token.
pub fn ensure_home() -> Result<PathBuf> {
    let dir = home()?;
    fs::create_dir_all(&dir).with_context(|| format!("could not create {}", dir.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&dir, fs::Permissions::from_mode(0o700)).ok();
    }
    Ok(dir)
}

pub fn load() -> Result<Config> {
    let path = home()?.join("config.json");
    match fs::read_to_string(&path) {
        Ok(text) => serde_json::from_str(&text).with_context(|| format!("{} is not valid JSON", path.display())),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(Config::default()),
        Err(error) => Err(error).with_context(|| format!("could not read {}", path.display())),
    }
}

pub fn save(config: &Config) -> Result<PathBuf> {
    let path = ensure_home()?.join("config.json");
    fs::write(&path, serde_json::to_string_pretty(config)? + "\n").with_context(|| format!("could not write {}", path.display()))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&path, fs::Permissions::from_mode(0o600)).ok();
    }
    Ok(path)
}

/// Held while the saved sign-in is renewed, so two processes (the agent and a command) do not both spend the one refresh
/// token. Waits its turn; released when dropped.
pub struct Lock(#[allow(dead_code)] fs::File);

pub fn lock_auth() -> Result<Lock> {
    let file = fs::OpenOptions::new().create(true).truncate(false).write(true).open(ensure_home()?.join("auth.lock")).context("could not open the sign-in lock")?;
    file.lock().context("could not lock the saved sign-in")?;
    Ok(Lock(file))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn an_empty_config_points_at_the_local_stack() {
        let config: Config = serde_json::from_str("{}").unwrap();
        assert_eq!(config, Config::default());
        assert_eq!(serde_json::to_string(&Config { editor: Some("zed".into()), ..Config::default() }).unwrap(), r#"{"editor":"zed"}"#);
    }
}
