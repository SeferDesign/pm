//! `pm login` and `pm logout`.

use super::*;

#[derive(Clone, Copy, PartialEq, Debug)]
pub(crate) enum LoginMethod {
    Browser,
    Device,
    Password,
}

/// How to sign in: a password when asked for (or when a script sets PM_PASSWORD), otherwise the browser, or a code when
/// there is no browser to open.
pub(crate) fn choose_login_method(args: &LoginArgs, env: &dyn Fn(&str) -> Option<String>) -> LoginMethod {
    if args.password || env("PM_PASSWORD").is_some() {
        LoginMethod::Password
    } else if args.device || oauth::looks_headless(env) {
        LoginMethod::Device
    } else {
        LoginMethod::Browser
    }
}

pub(crate) fn login(mut config: Config, args: LoginArgs, out: &Out) -> Result<()> {
    let env = |name: &str| std::env::var(name).ok().filter(|value| !value.is_empty());
    let url = api::normalize_url(&args.url.clone().unwrap_or_else(|| config.url()));
    // Always say which server this is for, since it may have come from a flag, the environment, or an earlier login.
    out.say(format!("Signing in to {url}"));

    // A key or token you already have: saved as it is.
    if let Some(token) = args.token.clone() {
        let api = Api::new(&url, &token);
        let session = api.get("/session")?;
        config.url = Some(url.clone());
        config.token = Some(token);
        config.oauth = None;
        let path = config::save(&config)?;
        out.done(format!("Signed in to {url}. Saved to {}", path.display()), json!({ "url": url, "session": session }));
        return Ok(());
    }

    let label = format!("pm CLI on {}", agent::hostname());
    let method = choose_login_method(&args, &env);
    let (token, oauth_login, email) = match method {
        LoginMethod::Password => {
            let (key, email) = login_with_password(&url, &args, out, &env, &label)?;
            (Some(key), None, email)
        }
        LoginMethod::Browser | LoginMethod::Device => {
            let (login, email) = login_with_oauth(&url, method == LoginMethod::Device, out, &env, &label)?;
            (None, Some(login), email)
        }
    };
    // An earlier browser sign-in is replaced, so end it on the server.
    if let Some(old) = config.oauth.take() {
        oauth::revoke(&Config { url: Some(url.clone()), oauth: Some(old), ..Config::default() });
    }
    config.url = Some(url.clone());
    config.token = token;
    config.oauth = oauth_login;
    config.email = Some(email.clone());
    let path = config::save(&config)?;
    // The background agent reads the settings once, when it starts.
    if agent::restart_if_installed() {
        out.say("Restarted pm agent so it uses this sign-in.");
    }
    // Prove the saved sign-in works.
    let session = Api::for_config(&config).get("/session")?;
    out.done(format!("Signed in as {email}. Saved to {}", path.display()), json!({ "url": url, "email": email, "method": match method { LoginMethod::Browser => "browser", LoginMethod::Device => "device", LoginMethod::Password => "password" }, "session": session }));
    Ok(())
}

/// Signs in through the web page, in the browser or with a code. The tokens are short-lived and renew themselves.
pub(crate) fn login_with_oauth(url: &str, device: bool, out: &Out, env: &dyn Fn(&str) -> Option<String>, label: &str) -> Result<(config::OAuthLogin, String)> {
    let api = Api::bare(url);
    let endpoints = oauth::discover(&api)?;
    let client_id = oauth::register(&api, &endpoints, label)?;
    let tokens = if device {
        let start = oauth::device_start(&api, &endpoints, &client_id)?;
        // These lines are the instructions, so they go to stderr even with --json, which keeps stdout for the result.
        eprintln!("To sign in, open this page on any device:\n\n  {}\n\nand enter the code:\n\n  {}\n", start.verification_uri, start.user_code);
        if let Some(complete) = &start.verification_uri_complete {
            eprintln!("(Or open {complete} directly.) Waiting for you to approve...");
        }
        oauth::device_wait(&api, &endpoints, &client_id, &start)?
    } else {
        oauth::browser_login(&api, &endpoints, &client_id, env("PM_NO_BROWSER").is_none())?
    };
    let email = oauth::email_for(&api, &endpoints, &tokens.access_token).unwrap_or_else(|| "your account".to_string());
    out.say("Approved.");
    Ok((oauth::login_from(&endpoints, &client_id, tokens), email))
}

/// For scripts: trade an email and password for an API key that does not expire (revoke it under Account settings).
pub(crate) fn login_with_password(url: &str, args: &LoginArgs, out: &Out, env: &dyn Fn(&str) -> Option<String>, label: &str) -> Result<(String, String)> {
    let email = match args.email.clone().or_else(|| env("PM_EMAIL")) {
        Some(email) if !email.is_empty() => email,
        _ if out.json => return Err(coded("invalid_input", "pass --email (or set PM_EMAIL): --json never asks questions")),
        _ => {
            eprint!("Email: ");
            let mut typed = String::new();
            std::io::stdin().read_line(&mut typed).context("could not read the email")?;
            typed.trim().to_string()
        }
    };
    let password = match env("PM_PASSWORD") {
        Some(password) => password,
        None if out.json => return Err(coded("invalid_input", "set PM_PASSWORD: --json never asks for a password")),
        None => rpassword::prompt_password("Password: ").context("could not read the password")?,
    };
    let api = Api::bare(url);
    let mut body = json!({ "email": email, "password": password });
    if let Some(otp) = &args.otp {
        body["otp_attempt"] = json!(otp);
    }
    let (status, response) = api.call("POST", "/auth/login", Some(&body), Some(""))?;
    if status != 200 {
        let detail = response.get("error").and_then(Value::as_str).unwrap_or("sign-in failed");
        return Err(coded("unauthorized", format!("{detail}{}", if args.otp.is_none() { " (add --otp CODE if you use two-factor)" } else { "" })));
    }
    let session = response.get("access_token").and_then(Value::as_str).context("the API did not return a session")?.to_string();
    let key = format!("pmk_{}", oauth::make_verifier());
    let (status, response) = api.call("POST", "/auth/api-keys", Some(&json!({ "label": label, "key": key })), Some(&session))?;
    // The session was only needed to make the key.
    let _ = api.call("POST", "/auth/logout", None, Some(&session));
    if status != 201 {
        return Err(anyhow::anyhow!("could not save an API key: {}", response.get("error").and_then(Value::as_str).unwrap_or("HTTP error")));
    }
    Ok((key, email))
}

pub(crate) fn logout(mut config: Config, out: &Out) -> Result<()> {
    oauth::revoke(&config);
    let was = config.email.take();
    config.token = None;
    config.oauth = None;
    let path = config::save(&config)?;
    if agent::restart_if_installed() {
        out.say("Restarted pm agent so it stops using this sign-in.");
    }
    out.done(format!("Signed out{}. Saved {}", was.map(|email| format!(" {email}")).unwrap_or_default(), path.display()), json!({ "signed_out": true }));
    Ok(())
}
