//! Signing in with OAuth against the pm API, which is its own authorization server. Two ways of approving a login, both of
//! which end with the same short-lived tokens:
//!
//! * **browser**: open the sign-in page, and receive the result on a temporary address on this computer (authorization
//!   code with PKCE, RFC 8252's loopback redirect);
//! * **device code** (RFC 8628): print a short code to enter on any device, for a terminal where no browser can open (SSH).
//!
//! The tokens are kept in the saved login. `bearer` hands out the access token and refreshes it when it is about to
//! expire, under a lock so that a background sync and a command run together do not both spend the one refresh token.

use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use anyhow::{Context, Result, anyhow, bail};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use crate::api::Api;
use crate::config::{self, Config, OAuthLogin};
use crate::out::coded;

/// The CLI reads everything and changes tasks and projects, so it asks for both; the consent page lets the person untick write.
/// Everything: the Mac's agent and this command are yours. An older server is asked for only what it knows (`Endpoints::scope`).
pub const SCOPE: &str = "read write email run";
/// What a loopback client registers. The server matches any port, so the real address can use whichever port is free.
const REGISTERED_REDIRECT: &str = "http://127.0.0.1/callback";
const CALLBACK_WAIT: Duration = Duration::from_secs(5 * 60);
/// A token this close to expiring is refreshed before use, so a request does not fail halfway to the server.
const REFRESH_LEEWAY_SECONDS: i64 = 60;
const DEVICE_GRANT: &str = "urn:ietf:params:oauth:grant-type:device_code";

pub struct Endpoints {
    pub authorization: String,
    pub token: String,
    pub registration: String,
    pub revocation: Option<String>,
    pub userinfo: Option<String>,
    pub device: Option<String>,
    pub scopes: Option<Vec<String>>,
}

impl Endpoints {
    /// `SCOPE`, less any this server does not offer (it refuses a request that names one).
    pub fn scope(&self) -> String {
        SCOPE.split(' ').filter(|scope| self.scopes.as_ref().is_none_or(|known| known.iter().any(|item| item == scope))).collect::<Vec<_>>().join(" ")
    }
}

/// What a successful sign-in gives back.
pub struct TokenSet {
    pub access_token: String,
    pub refresh_token: String,
    pub expires_at: i64,
    pub scope: String,
}

pub struct DeviceStart {
    pub device_code: String,
    pub user_code: String,
    pub verification_uri: String,
    pub verification_uri_complete: Option<String>,
    pub expires_in: u64,
    pub interval: u64,
}

pub fn now_seconds() -> i64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|elapsed| elapsed.as_secs() as i64).unwrap_or(0)
}

// ------------------------------------------------------------------------------------------------------ the server

/// Finds the endpoints from the API's discovery document.
pub fn discover(api: &Api) -> Result<Endpoints> {
    let url = format!("{}/.well-known/oauth-authorization-server", api.site());
    let (status, body) = api.get_url(&url, None)?;
    if status != 200 {
        bail!("{} does not support signing in with OAuth (HTTP {status}). Use `pm login --password`", api.site());
    }
    let field = |name: &str| body.get(name).and_then(Value::as_str).map(String::from);
    let required = |name: &str| field(name).ok_or_else(|| anyhow!("the server's sign-in details have no {name}"));
    Ok(Endpoints {
        authorization: required("authorization_endpoint")?,
        token: required("token_endpoint")?,
        registration: required("registration_endpoint")?,
        revocation: field("revocation_endpoint"),
        userinfo: field("userinfo_endpoint"),
        device: field("device_authorization_endpoint"),
        scopes: body.get("scopes_supported").and_then(Value::as_array).map(|list| list.iter().filter_map(Value::as_str).map(String::from).collect()),
    })
}

/// Registers this computer as a client, so Connected apps on the web lists it and can disconnect it on its own.
pub fn register(api: &Api, endpoints: &Endpoints, name: &str) -> Result<String> {
    let body = json!({ "client_name": name, "redirect_uris": [REGISTERED_REDIRECT], "token_endpoint_auth_method": "none" });
    let (status, response) = api.post_json_url(&endpoints.registration, &body)?;
    match (status, response.get("client_id").and_then(Value::as_str)) {
        (201, Some(id)) => Ok(id.to_string()),
        _ => bail!("the server would not register this computer: {}", oauth_error(status, &response)),
    }
}

fn oauth_error(status: u16, body: &Value) -> String {
    body.get("error_description")
        .or_else(|| body.get("error"))
        .and_then(Value::as_str)
        .map(String::from)
        .unwrap_or_else(|| format!("HTTP {status}"))
}

fn parse_tokens(body: &Value, now: i64) -> Result<TokenSet> {
    let text = |name: &str| body.get(name).and_then(Value::as_str).map(String::from);
    Ok(TokenSet {
        access_token: text("access_token").context("the server's answer had no access_token")?,
        refresh_token: text("refresh_token").context("the server's answer had no refresh_token")?,
        expires_at: now + body.get("expires_in").and_then(Value::as_i64).unwrap_or(3600),
        scope: text("scope").unwrap_or_default(),
    })
}

fn exchange_code(api: &Api, endpoints: &Endpoints, client_id: &str, code: &str, verifier: &str, redirect_uri: &str) -> Result<TokenSet> {
    let fields = [("grant_type", "authorization_code"), ("client_id", client_id), ("code", code), ("redirect_uri", redirect_uri), ("code_verifier", verifier)];
    let (status, body) = api.post_form(&endpoints.token, &fields)?;
    if status != 200 {
        bail!("could not finish signing in: {}", oauth_error(status, &body));
    }
    parse_tokens(&body, now_seconds())
}

/// The email of the person the token belongs to, for the saved login. Nothing depends on it, so a failure is just `None`.
pub fn email_for(api: &Api, endpoints: &Endpoints, access_token: &str) -> Option<String> {
    let url = endpoints.userinfo.as_deref()?;
    match api.get_url(url, Some(access_token)) {
        Ok((200, body)) => body.get("email").and_then(Value::as_str).map(String::from),
        _ => None,
    }
}

/// Builds the saved login from a fresh sign-in.
pub fn login_from(endpoints: &Endpoints, client_id: &str, tokens: TokenSet) -> OAuthLogin {
    OAuthLogin {
        client_id: client_id.to_string(),
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token,
        expires_at: tokens.expires_at,
        token_url: endpoints.token.clone(),
        revoke_url: endpoints.revocation.clone(),
        scope: tokens.scope,
    }
}

// --------------------------------------------------------------------------------------------------------- browser

pub fn make_verifier() -> String {
    random_urlsafe()
}

pub fn make_state() -> String {
    random_urlsafe()
}

/// 32 random bytes from two version 4 UUIDs, which come from the operating system's random source.
fn random_urlsafe() -> String {
    let mut bytes = Vec::with_capacity(32);
    bytes.extend_from_slice(uuid::Uuid::new_v4().as_bytes());
    bytes.extend_from_slice(uuid::Uuid::new_v4().as_bytes());
    URL_SAFE_NO_PAD.encode(bytes)
}

/// RFC 7636: the base64url of the SHA-256 of the verifier.
pub fn challenge_for(verifier: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()))
}

pub fn authorization_url(endpoints: &Endpoints, client_id: &str, redirect_uri: &str, challenge: &str, state: &str) -> String {
    let scope = endpoints.scope();
    let query = [
        ("response_type", "code"),
        ("client_id", client_id),
        ("redirect_uri", redirect_uri),
        ("code_challenge", challenge),
        ("code_challenge_method", "S256"),
        ("scope", &scope),
        ("state", state),
    ]
    .iter()
    .map(|(name, value)| format!("{name}={}", crate::api::encode(value)))
    .collect::<Vec<_>>()
    .join("&");
    let separator = if endpoints.authorization.contains('?') { '&' } else { '?' };
    format!("{}{separator}{query}", endpoints.authorization)
}

/// What a request to the temporary address turned out to be.
#[derive(Debug, PartialEq)]
pub enum Callback {
    /// Something else (a favicon request, a probe); ignore it.
    Other,
    Code(String),
    Failed(String),
}

/// Reads the first line of an HTTP request ("GET /callback?code=...&state=... HTTP/1.1") and checks it answers this sign-in.
pub fn parse_callback(request: &str, expected_state: &str) -> Callback {
    let mut parts = request.lines().next().unwrap_or("").split_whitespace();
    let (Some("GET"), Some(target)) = (parts.next(), parts.next()) else { return Callback::Other };
    let Some(query) = target.strip_prefix("/callback?") else { return Callback::Other };
    let value = |name: &str| {
        query.split('&').find_map(|pair| {
            let (key, value) = pair.split_once('=')?;
            (key == name).then(|| percent_decode(value))
        })
    };
    if let Some(error) = value("error") {
        return Callback::Failed(if error == "access_denied" { "sign-in was denied".to_string() } else { format!("sign-in failed ({error})") });
    }
    if value("state").as_deref() != Some(expected_state) {
        return Callback::Failed("the sign-in answer did not match this request. Try again".to_string());
    }
    match value("code") {
        Some(code) if !code.is_empty() => Callback::Code(code),
        _ => Callback::Failed("the sign-in answer had no code".to_string()),
    }
}

/// Waits for the browser to be sent back to the temporary address, and tells it it can close.
fn wait_for_callback(listener: &TcpListener, state: &str, wait: Duration) -> Result<String> {
    listener.set_nonblocking(true)?;
    let started = Instant::now();
    loop {
        match listener.accept() {
            Ok((stream, _)) => {
                if let Some(result) = handle_connection(stream, state) {
                    return result;
                }
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                if started.elapsed() > wait {
                    bail!("timed out waiting for the browser. Run `pm login` again, or use `pm login --device`");
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(error) => return Err(error).context("the sign-in listener failed"),
        }
    }
}

fn handle_connection(mut stream: TcpStream, state: &str) -> Option<Result<String>> {
    stream.set_nonblocking(false).ok()?;
    stream.set_read_timeout(Some(Duration::from_secs(2))).ok()?;
    let mut buffer = [0u8; 8192];
    let read = stream.read(&mut buffer).ok()?;
    let request = String::from_utf8_lossy(&buffer[..read]);
    let (status, page, result) = match parse_callback(&request, state) {
        Callback::Other => ("404 Not Found", "Not found.".to_string(), None),
        Callback::Code(code) => ("200 OK", page("You are signed in", "You can close this tab and go back to your terminal."), Some(Ok(code))),
        Callback::Failed(message) => ("400 Bad Request", page("Sign-in did not finish", &message), Some(Err(anyhow!(message)))),
    };
    let response = format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{page}", page.len());
    stream.write_all(response.as_bytes()).ok();
    result
}

fn page(title: &str, message: &str) -> String {
    format!("<!doctype html><meta charset=utf-8><title>{title}</title><body style=\"font:16px system-ui;max-width:28em;margin:20vh auto;text-align:center\"><h1>{title}</h1><p>{message}</p>")
}

/// Signs in through the browser. `open` says whether to try to open it (BIZ_NO_BROWSER turns that off); the address is always
/// printed, for a browser that did not open.
pub fn browser_login(api: &Api, endpoints: &Endpoints, client_id: &str, open: bool) -> Result<TokenSet> {
    let listener = TcpListener::bind("127.0.0.1:0").context("could not listen for the browser on this computer")?;
    let redirect_uri = format!("http://127.0.0.1:{}/callback", listener.local_addr()?.port());
    let (verifier, state) = (make_verifier(), make_state());
    let url = authorization_url(endpoints, client_id, &redirect_uri, &challenge_for(&verifier), &state);
    eprintln!("Opening your browser to sign in. If it does not open, visit:\n\n  {url}\n");
    if open && !open_browser(&url) {
        eprintln!("(Could not open a browser from here; use the address above, or run `pm login --device`.)");
    }
    let code = wait_for_callback(&listener, &state, CALLBACK_WAIT)?;
    exchange_code(api, endpoints, client_id, &code, &verifier, &redirect_uri)
}

fn open_browser(url: &str) -> bool {
    let mut command = if cfg!(target_os = "macos") {
        Command::new("open")
    } else if cfg!(target_os = "windows") {
        let mut command = Command::new("cmd");
        command.args(["/C", "start", ""]);
        command
    } else {
        Command::new("xdg-open")
    };
    command.arg(url).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status().map(|status| status.success()).unwrap_or(false)
}

/// Whether this looks like a terminal with no browser to open: an SSH session, or a Linux machine with no display.
pub fn looks_headless(env: &dyn Fn(&str) -> Option<String>) -> bool {
    if env("SSH_CONNECTION").is_some() || env("SSH_TTY").is_some() {
        return true;
    }
    cfg!(all(unix, not(target_os = "macos"))) && env("DISPLAY").is_none() && env("WAYLAND_DISPLAY").is_none()
}

// ------------------------------------------------------------------------------------------------------ device code

pub fn device_start(api: &Api, endpoints: &Endpoints, client_id: &str) -> Result<DeviceStart> {
    let url = endpoints.device.as_deref().context("this server does not offer device-code sign-in. Update the server, or use `pm login`")?;
    let (status, body) = api.post_form(url, &[("client_id", client_id), ("scope", &endpoints.scope())])?;
    if status != 200 {
        bail!("could not start a device sign-in: {}", oauth_error(status, &body));
    }
    let text = |name: &str| body.get(name).and_then(Value::as_str).map(String::from);
    Ok(DeviceStart {
        device_code: text("device_code").context("the server's answer had no device_code")?,
        user_code: text("user_code").context("the server's answer had no user_code")?,
        verification_uri: text("verification_uri").context("the server's answer had no verification_uri")?,
        verification_uri_complete: text("verification_uri_complete"),
        expires_in: body.get("expires_in").and_then(Value::as_u64).unwrap_or(600),
        interval: body.get("interval").and_then(Value::as_u64).unwrap_or(5).max(1),
    })
}

/// What to do after the token endpoint's answer to a device poll.
#[derive(Debug, PartialEq)]
pub enum Poll {
    Wait,
    SlowDown,
    Denied,
    Expired,
    Failed(String),
}

pub fn classify_poll(error: &str) -> Poll {
    match error {
        "authorization_pending" => Poll::Wait,
        "slow_down" => Poll::SlowDown,
        "access_denied" => Poll::Denied,
        "expired_token" => Poll::Expired,
        other => Poll::Failed(other.to_string()),
    }
}

/// Polls until the person approves or denies, or the code expires. Polling slows down when the server asks.
pub fn device_wait(api: &Api, endpoints: &Endpoints, client_id: &str, start: &DeviceStart) -> Result<TokenSet> {
    let mut interval = Duration::from_secs(start.interval);
    let deadline = Instant::now() + Duration::from_secs(start.expires_in);
    loop {
        std::thread::sleep(interval);
        if Instant::now() > deadline {
            bail!("the code expired. Run `pm login --device` again");
        }
        let fields = [("grant_type", DEVICE_GRANT), ("client_id", client_id), ("device_code", start.device_code.as_str())];
        let (status, body) = api.post_form(&endpoints.token, &fields)?;
        if status == 200 {
            return parse_tokens(&body, now_seconds());
        }
        match classify_poll(body.get("error").and_then(Value::as_str).unwrap_or("")) {
            Poll::Wait => {}
            Poll::SlowDown => interval += Duration::from_secs(5),
            Poll::Denied => return Err(coded("unauthorized", "the sign-in was denied on the web page")),
            Poll::Expired => bail!("the code expired. Run `pm login --device` again"),
            Poll::Failed(error) => bail!("sign-in failed: {}", if error.is_empty() { format!("HTTP {status}") } else { oauth_error(status, &body) }),
        }
    }
}

// ----------------------------------------------------------------------------------------- using and ending a login

impl OAuthLogin {
    /// Whether the access token is expired, or close enough that it should be replaced before use.
    pub fn needs_refresh(&self, now: i64) -> bool {
        self.expires_at <= now + REFRESH_LEEWAY_SECONDS
    }
}

/// The token to send with a request: an API key as is, or an OAuth access token, refreshed first if it is about to expire.
pub fn bearer(config: &Config) -> Result<String> {
    let Some(login) = &config.oauth else { return Ok(config.token()) };
    if !login.needs_refresh(now_seconds()) {
        return Ok(login.access_token.clone());
    }
    // One process refreshes at a time. Whoever waited then finds the new tokens already saved and uses them.
    let _lock = config::lock_auth()?;
    let saved = Some(config::load()?);
    let current = saved.as_ref().and_then(|config| config.oauth.clone()).unwrap_or_else(|| login.clone());
    if !current.needs_refresh(now_seconds()) {
        return Ok(current.access_token);
    }
    let api = Api::bare(&config.url());
    let fresh = refresh(&api, &current)?;
    if let Some(mut saved) = saved {
        saved.oauth = Some(fresh.clone());
        config::save(&saved)?;
    }
    Ok(fresh.access_token)
}

fn refresh(api: &Api, login: &OAuthLogin) -> Result<OAuthLogin> {
    let fields = [("grant_type", "refresh_token"), ("client_id", login.client_id.as_str()), ("refresh_token", login.refresh_token.as_str())];
    let (status, body) = api.post_form(&login.token_url, &fields)?;
    match status {
        200 => {
            let tokens = parse_tokens(&body, now_seconds())?;
            Ok(OAuthLogin { access_token: tokens.access_token, refresh_token: tokens.refresh_token, expires_at: tokens.expires_at, scope: tokens.scope, ..login.clone() })
        }
        400 | 401 => Err(coded("unauthorized", "this computer was disconnected from your account (or its sign-in expired). Run `pm login` to sign in again.")),
        _ => bail!("could not refresh the sign-in: {}", oauth_error(status, &body)),
    }
}

/// Tells the server to end this login. Best effort: signing out has to work offline too.
pub fn revoke(config: &Config) {
    let Some(login) = &config.oauth else { return };
    let Some(url) = &login.revoke_url else { return };
    let _ = Api::bare(&config.url()).post_form(url, &[("token", login.refresh_token.as_str()), ("client_id", login.client_id.as_str())]);
}

// ---------------------------------------------------------------------------------------------------------- helpers

pub fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut index = 0;
    while index < bytes.len() {
        match bytes[index] {
            b'%' if bytes.get(index + 1..index + 3).is_some_and(|hex| hex.iter().all(u8::is_ascii_hexdigit)) => {
                out.push(u8::from_str_radix(&text[index + 1..index + 3], 16).unwrap_or(b'?'));
                index += 3;
            }
            b'+' => {
                out.push(b' ');
                index += 1;
            }
            byte => {
                out.push(byte);
                index += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn endpoints() -> Endpoints {
        Endpoints {
            authorization: "https://pm.example.test/oauth/authorize".into(),
            token: "https://api.example.test/v1/oauth/token".into(),
            registration: "https://api.example.test/v1/oauth/register".into(),
            revocation: None,
            userinfo: None,
            device: None,
            scopes: None,
        }
    }

    #[test]
    fn the_challenge_is_the_base64url_sha256_of_the_verifier() {
        // The example in RFC 7636, appendix B.
        assert_eq!(challenge_for("dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"), "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
    }

    #[test]
    fn verifiers_are_long_unique_and_url_safe() {
        let verifier = make_verifier();
        assert_eq!(verifier.len(), 43);
        assert!(verifier.bytes().all(|byte| byte.is_ascii_alphanumeric() || byte == b'-' || byte == b'_'));
        assert_ne!(verifier, make_verifier());
        assert_ne!(make_state(), make_state());
    }

    #[test]
    fn the_authorization_address_carries_everything_the_server_checks() {
        let url = authorization_url(&endpoints(), "pmc_app", "http://127.0.0.1:5000/callback", "abc", "xyz");
        assert!(url.starts_with("https://pm.example.test/oauth/authorize?response_type=code&client_id=pmc_app&redirect_uri=http%3A%2F%2F127.0.0.1%3A5000%2Fcallback&"));
        for part in ["code_challenge=abc", "code_challenge_method=S256", "scope=read%20write", "state=xyz"] {
            assert!(url.contains(part), "{part} in {url}");
        }
    }

    #[test]
    fn the_callback_gives_a_code_only_when_the_state_matches() {
        assert_eq!(parse_callback("GET /callback?code=abc&state=xyz&iss=https%3A%2F%2Fapi HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n", "xyz"), Callback::Code("abc".into()));
        assert!(matches!(parse_callback("GET /callback?code=abc&state=other HTTP/1.1", "xyz"), Callback::Failed(_)));
        assert!(matches!(parse_callback("GET /callback?code=abc HTTP/1.1", "xyz"), Callback::Failed(_)));
        assert!(matches!(parse_callback("GET /callback?state=xyz HTTP/1.1", "xyz"), Callback::Failed(_)));
        assert_eq!(parse_callback("GET /callback?error=access_denied&state=xyz HTTP/1.1", "xyz"), Callback::Failed("sign-in was denied".into()));
    }

    #[test]
    fn other_requests_are_ignored() {
        assert_eq!(parse_callback("GET /favicon.ico HTTP/1.1", "xyz"), Callback::Other);
        assert_eq!(parse_callback("POST /callback?code=abc&state=xyz HTTP/1.1", "xyz"), Callback::Other);
        assert_eq!(parse_callback("", "xyz"), Callback::Other);
    }

    #[test]
    fn percent_encoding_round_trips() {
        assert_eq!(crate::api::encode("read write&é~"), "read%20write%26%C3%A9~");
        assert_eq!(percent_decode("read%20write%26%C3%A9~+x%2"), "read write&é~ x%2");
    }

    #[test]
    fn the_browser_listener_hands_back_the_code_and_tells_the_browser_it_can_close() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let client = std::thread::spawn(move || {
            let ask = |path: &str| {
                let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
                write!(stream, "GET {path} HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
                let mut response = String::new();
                stream.read_to_string(&mut response).unwrap();
                response
            };
            // A favicon request first must not end the wait.
            assert!(ask("/favicon.ico").starts_with("HTTP/1.1 404"));
            ask("/callback?code=the-code&state=xyz")
        });
        assert_eq!(wait_for_callback(&listener, "xyz", Duration::from_secs(10)).unwrap(), "the-code");
        let page = client.join().unwrap();
        assert!(page.starts_with("HTTP/1.1 200") && page.contains("You are signed in"), "{page}");
    }

    #[test]
    fn a_denied_browser_login_is_an_error_and_the_wait_times_out_quietly() {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let client = std::thread::spawn(move || {
            let mut stream = TcpStream::connect(("127.0.0.1", port)).unwrap();
            write!(stream, "GET /callback?error=access_denied&state=xyz HTTP/1.1\r\n\r\n").unwrap();
            let mut response = String::new();
            stream.read_to_string(&mut response).unwrap();
            response
        });
        assert!(wait_for_callback(&listener, "xyz", Duration::from_secs(10)).unwrap_err().to_string().contains("denied"));
        assert!(client.join().unwrap().starts_with("HTTP/1.1 400"));
        assert!(wait_for_callback(&TcpListener::bind("127.0.0.1:0").unwrap(), "xyz", Duration::from_millis(150)).unwrap_err().to_string().contains("timed out"));
    }

    #[test]
    fn device_polling_answers_map_to_actions() {
        assert_eq!(classify_poll("authorization_pending"), Poll::Wait);
        assert_eq!(classify_poll("slow_down"), Poll::SlowDown);
        assert_eq!(classify_poll("access_denied"), Poll::Denied);
        assert_eq!(classify_poll("expired_token"), Poll::Expired);
        assert_eq!(classify_poll("invalid_grant"), Poll::Failed("invalid_grant".into()));
    }

    #[test]
    fn tokens_are_refreshed_a_minute_before_they_expire() {
        let login = OAuthLogin { client_id: "c".into(), access_token: "a".into(), refresh_token: "r".into(), expires_at: 1_000, token_url: "u".into(), revoke_url: None, scope: "read".into() };
        assert!(!login.needs_refresh(900));
        assert!(login.needs_refresh(940));
        assert!(login.needs_refresh(2_000));
    }

    #[test]
    fn token_answers_become_a_token_set() {
        let tokens = parse_tokens(&json!({ "access_token": "sbo_a", "refresh_token": "sbr_a", "expires_in": 3600, "scope": "read write" }), 1_000).unwrap();
        assert_eq!((tokens.access_token.as_str(), tokens.refresh_token.as_str(), tokens.expires_at, tokens.scope.as_str()), ("sbo_a", "sbr_a", 4_600, "read write"));
        assert!(parse_tokens(&json!({ "access_token": "sbo_a" }), 0).is_err());
    }

    #[test]
    fn a_session_with_no_display_looks_headless() {
        let env = |pairs: &'static [(&'static str, &'static str)]| move |name: &str| pairs.iter().find(|(key, _)| *key == name).map(|(_, value)| value.to_string());
        assert!(looks_headless(&env(&[("SSH_CONNECTION", "1.2.3.4 22 5.6.7.8 22")])));
        assert!(looks_headless(&env(&[("SSH_TTY", "/dev/pts/0")])));
        assert!(!looks_headless(&env(&[("DISPLAY", ":0")])));
    }
}
