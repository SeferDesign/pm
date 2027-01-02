//! The only code that talks to the pm API.

use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use anyhow::Result;
use serde_json::Value;
use ureq::tls::{RootCerts, TlsConfig};

use crate::config::Config;
use crate::out::coded;

/// How far this `pm` is in step with the API (see api/src/client-level.js, which says when each number changes). It goes up with
/// `api_level` in the same pull request; contracts/client-level.json and a test here hold the three together.
pub const CLIENT_LEVEL: u32 = 1;

/// The newest `X-PM-API-Level` any answer in this run carried (0 until one has).
static SERVER_LEVEL: AtomicU32 = AtomicU32::new(0);

/// A line for stderr when the server is ahead of this `pm`, so a stale install is noticed before it misreads something.
pub fn update_notice() -> Option<String> {
    let server = SERVER_LEVEL.load(Ordering::Relaxed);
    (server > CLIENT_LEVEL).then(|| "A newer pm is available for this server. Update it: `npm run cli:install` in the pm repository, then `pm agent install`.".to_string())
}

#[derive(Clone)]
pub struct Api {
    agent: ureq::Agent,
    base: String,
    token: Token,
}

/// Where the credential for each request comes from.
#[derive(Clone)]
enum Token {
    /// One token, used as is (`pm login`, tests).
    Fixed(String),
    /// The saved settings: a browser sign-in is renewed when it is about to expire, so a long-running `pm agent` keeps working.
    Saved(Box<Config>),
}

/// "https://api.pm.localhost/v1/" -> "https://api.pm.localhost"
pub fn normalize_url(url: &str) -> String {
    let trimmed = url.trim().trim_end_matches('/');
    trimmed.strip_suffix("/v1").unwrap_or(trimmed).trim_end_matches('/').to_string()
}

/// A path segment or query value, percent-encoded.
pub fn encode(value: &str) -> String {
    value.bytes().map(|byte| match byte {
        b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => (byte as char).to_string(),
        _ => format!("%{byte:02X}"),
    }).collect()
}

/// "?a=1&b=x%20y", leaving out empty values.
pub fn query(params: &[(&str, Option<String>)]) -> String {
    let parts: Vec<String> = params.iter()
        .filter_map(|(name, value)| value.as_ref().filter(|value| !value.is_empty()).map(|value| format!("{name}={}", encode(value))))
        .collect();
    if parts.is_empty() { String::new() } else { format!("?{}", parts.join("&")) }
}

impl Api {
    pub fn new(url: &str, token: &str) -> Self {
        Self::build(url, Token::Fixed(token.to_string()))
    }

    /// Talks to the API as the saved settings say (see `Config::bearer`).
    pub fn for_config(config: &Config) -> Self {
        Self::build(&config.url(), Token::Saved(Box::new(config.clone())))
    }

    /// For the open endpoints an app uses before it has a token.
    pub fn bare(url: &str) -> Self {
        Self::new(url, "")
    }

    fn build(url: &str, token: Token) -> Self {
        // The platform verifier uses the system certificate store, so the local mkcert certificates are trusted.
        let config = ureq::Agent::config_builder()
            .tls_config(TlsConfig::builder().root_certs(RootCerts::PlatformVerifier).build())
            .http_status_as_error(false)
            .timeout_connect(Some(Duration::from_secs(5)))
            .timeout_global(Some(Duration::from_secs(120)))
            .build();
        Self { agent: config.into(), base: normalize_url(url), token }
    }

    pub fn site(&self) -> &str {
        &self.base
    }

    pub fn get(&self, path: &str) -> Result<Value> {
        self.send("GET", path, None)
    }

    pub fn post(&self, path: &str, body: &Value) -> Result<Value> {
        self.send("POST", path, Some(body))
    }

    pub fn patch(&self, path: &str, body: &Value) -> Result<Value> {
        self.send("PATCH", path, Some(body))
    }

    pub fn put(&self, path: &str, body: &Value) -> Result<Value> {
        self.send("PUT", path, Some(body))
    }

    pub fn delete(&self, path: &str) -> Result<Value> {
        self.send("DELETE", path, None)
    }

    fn bearer(&self) -> Result<String> {
        match &self.token {
            Token::Fixed(token) => Ok(token.clone()),
            Token::Saved(config) => config.bearer(),
        }
    }

    /// A request with a credential of its own (signing in, before any is saved). Returns the status and the JSON body.
    pub fn call(&self, method: &str, path: &str, body: Option<&Value>, token: Option<&str>) -> Result<(u16, Value)> {
        let url = format!("{}/v1{path}", self.base);
        let auth = format!("Bearer {}", token.map_or_else(|| self.bearer(), |token| Ok(token.to_string()))?);
        let body = body.cloned().unwrap_or(Value::Null);
        // pm's server words times the way the terminal's language does ("8:50 pm" or "20:50").
        let language = crate::clock::accept_language().unwrap_or_else(|| "en-US".into());
        let level = CLIENT_LEVEL.to_string();
        let sent = match method {
            "GET" => self.agent.get(&url).header("Authorization", &auth).header("Accept-Language", &language).header("X-PM-Client-Level", &level).header("X-PM-Host", host()).call(),
            "DELETE" => self.agent.delete(&url).header("Authorization", &auth).header("Accept-Language", &language).header("X-PM-Client-Level", &level).header("X-PM-Host", host()).call(),
            "PATCH" => self.agent.patch(&url).header("Authorization", &auth).header("Accept-Language", &language).header("X-PM-Client-Level", &level).header("X-PM-Host", host()).send_json(&body),
            "PUT" => self.agent.put(&url).header("Authorization", &auth).header("Accept-Language", &language).header("X-PM-Client-Level", &level).header("X-PM-Host", host()).send_json(&body),
            _ => self.agent.post(&url).header("Authorization", &auth).header("Accept-Language", &language).header("X-PM-Client-Level", &level).header("X-PM-Host", host()).send_json(&body),
        };
        self.finish(sent)
    }

    /// A GET of an absolute URL, with a token when given (the sign-in discovery and user-info endpoints).
    pub fn get_url(&self, url: &str, token: Option<&str>) -> Result<(u16, Value)> {
        let mut request = self.agent.get(url);
        if let Some(token) = token {
            request = request.header("Authorization", format!("Bearer {token}"));
        }
        self.finish(request.call())
    }

    /// A form POST to an absolute URL, which is how OAuth token, device and revocation endpoints are called.
    pub fn post_form(&self, url: &str, fields: &[(&str, &str)]) -> Result<(u16, Value)> {
        self.finish(self.agent.post(url).send_form(fields.iter().copied()))
    }

    /// A JSON POST to an absolute URL (client registration).
    pub fn post_json_url(&self, url: &str, body: &Value) -> Result<(u16, Value)> {
        self.finish(self.agent.post(url).send_json(body))
    }

    fn finish(&self, sent: Result<ureq::http::Response<ureq::Body>, ureq::Error>) -> Result<(u16, Value)> {
        let mut response = sent.map_err(|error| coded("offline", format!("could not reach {}: {error}. Is the stack running (`npm start`)?", self.base)))?;
        let status = response.status().as_u16();
        if let Some(level) = response.headers().get("x-pm-api-level").and_then(|value| value.to_str().ok()).and_then(|value| value.parse::<u32>().ok()) {
            SERVER_LEVEL.fetch_max(level, Ordering::Relaxed);
        }
        let json = response.body_mut().read_json::<Value>().unwrap_or(Value::Null);
        Ok((status, json))
    }

    fn send(&self, method: &str, path: &str, body: Option<&Value>) -> Result<Value> {
        let (status, json) = self.call(method, path, body, None)?;
        if (200..300).contains(&status) {
            return Ok(json);
        }
        let detail = json.get("error").and_then(Value::as_str).map(String::from).unwrap_or_else(|| format!("HTTP {status}"));
        Err(match status {
            401 => coded("unauthorized", format!("{detail}. Run `pm login` to sign in")),
            400 => coded("invalid_input", detail),
            404 => coded("not_found", detail),
            426 => coded("update_required", detail),
            409 => coded("conflict", detail),
            _ => anyhow::anyhow!(detail),
        })
    }
}

/// This machine's name, sent with every request so pm can tell which `pm agent` is reporting.
fn host() -> &'static str {
    static HOST: std::sync::OnceLock<String> = std::sync::OnceLock::new();
    HOST.get_or_init(crate::agent::hostname)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_server_ahead_of_this_pm_says_to_update_and_one_in_step_says_nothing() {
        SERVER_LEVEL.store(CLIENT_LEVEL, Ordering::Relaxed);
        assert!(update_notice().is_none());
        SERVER_LEVEL.store(CLIENT_LEVEL + 1, Ordering::Relaxed);
        assert!(update_notice().is_some_and(|notice| notice.contains("cli:install")));
        SERVER_LEVEL.store(0, Ordering::Relaxed);
    }

    #[test]
    fn urls_lose_their_trailing_v1() {
        assert_eq!(normalize_url(" https://api.pm.localhost/v1/ "), "https://api.pm.localhost");
        assert_eq!(normalize_url("http://localhost:9101"), "http://localhost:9101");
    }

    #[test]
    fn queries_skip_empty_values_and_encode_the_rest() {
        assert_eq!(query(&[("q", Some("dns move".into())), ("client", None), ("source", Some(String::new()))]), "?q=dns%20move");
        assert_eq!(query(&[]), "");
        assert_eq!(encode("acme/site"), "acme%2Fsite");
    }
}
