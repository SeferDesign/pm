//! An AI review of a pull request (`pm agent`): a T3 thread of its own, in a new worktree at the pull request's head, that answers in the
//! shape pm gave. It is waited for in the background (`t3 thread start --wait`), as a message's reply is.

use std::sync::atomic::{AtomicU64, Ordering};

use super::*;

/// A review under way: `waiting.reply` ends with T3's whole answer (JSON) as its `reply`; `repo` and `branch` are where to find its
/// thread while it runs.
pub struct Review {
    pub waiting: Waiting,
    pub repo: PathBuf,
    pub branch: String,
}

/// The branch of a review's worktree. Never a name pm gives a task's branch, so the thread is not taken for work on the task.
pub fn review_branch(number: u64, sha: &str) -> String {
    format!("pm-review/{number}-{}", sha.chars().take(7).collect::<String>())
}

/// Whether a git remote's address is the repository "owner/name".
pub fn remote_is(remote: &str, repository: &str) -> bool {
    let remote = remote.trim().trim_end_matches('/').trim_end_matches(".git").to_lowercase();
    let repository = repository.to_lowercase();
    remote.ends_with(&format!("/{repository}")) || remote.ends_with(&format!(":{repository}"))
}

/// The folder of the project that holds the pull request's repository (the only folder, when there is one).
fn folder_of(repos: &[PathBuf], repository: &str) -> Option<PathBuf> {
    let holds = |repo: &&PathBuf| run_command("git", &["remote", "get-url", "origin"], Some(repo), None).is_ok_and(|ran| ran.ok && remote_is(&ran.stdout, repository));
    repos.iter().find(holds).cloned().or_else(|| (repos.len() == 1).then(|| repos[0].clone()))
}

/// Starts the review a launch's `options` describe.
pub fn start_review(title: &str, options: &Value) -> Result<Review> {
    let t3 = which("t3").ok_or_else(|| coded("launch_failed", "the t3 command is not on PATH. Install T3 Code's CLI"))?;
    let prompt = options["prompt"].as_str().context("the review has no prompt")?;
    let sha = options["sha"].as_str().filter(|sha| sha.len() >= 7 && sha.chars().all(|c| c.is_ascii_hexdigit())).context("the review has no commit")?;
    let number = options["number"].as_u64().context("the review has no pull request")?;
    let repository = options["repository"].as_str().context("the review has no repository")?;
    let repos: Vec<PathBuf> = options["repos"].as_array().map(|list| list.iter().filter_map(Value::as_str).map(expand_home).filter(|path| path.is_dir()).collect()).unwrap_or_default();
    let repo = folder_of(&repos, repository).ok_or_else(|| coded("launch_failed", format!("none of the project's folders on this Mac is {repository}")))?;
    let fetched = run_command("git", &["fetch", "--quiet", "origin", &format!("pull/{number}/head")], Some(&repo), None)?;
    if !run_command("git", &["cat-file", "-e", &format!("{sha}^{{commit}}")], Some(&repo), None)?.ok {
        bail!(coded("launch_failed", format!("could not fetch the pull request's commit: {}", first_line(&fetched.stderr).unwrap_or("it was not there"))));
    }
    let name = review_branch(number, sha);
    let branch = free_branch(&name, &name, |name| run_command("git", &["show-ref", "--verify", "--quiet", &format!("refs/heads/{name}")], Some(&repo), None).is_ok_and(|ran| ran.ok));
    let repo_text = repo.to_string_lossy().into_owned();
    // A folder T3 has not seen yet is added first: the run itself cannot be tried twice.
    let listed = run_command(&t3, &["thread", "list", "--json", "--project", &repo_text], Some(&repo), None)?;
    if !listed.ok {
        run_command(&t3, &["project", "add", &repo_text], Some(&repo), None)?;
    }
    static RUNS: AtomicU64 = AtomicU64::new(0);
    let schema = std::env::temp_dir().join(format!("pm-review-{}-{}.json", std::process::id(), RUNS.fetch_add(1, Ordering::Relaxed)));
    std::fs::write(&schema, options["schema"].to_string())?;
    let title = format!("Review: {title}");
    let mut command = Command::new(&t3);
    command.args(["thread", "start", "--title", &title, "--worktree", sha, "--branch", &branch, "--output-schema"]).arg(&schema).args(["--wait", "--json"]);
    if let (Some(provider), Some(model)) = (options["provider"].as_str(), options["model"].as_str()) {
        command.args(["--provider", provider, "--model", model]);
    }
    let mut child = command.args([&*repo_text, "-"]).current_dir(&repo)
        .stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::piped())
        .spawn().map_err(|error| coded("launch_failed", format!("could not run t3: {error}")))?;
    child.stdin.take().context("no stdin")?.write_all(prompt.as_bytes())?;
    let pid = child.id();
    let (sender, reply) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let result = child.wait_with_output().map_err(anyhow::Error::from).and_then(|output| {
            let stdout = String::from_utf8_lossy(&output.stdout);
            let ended = parse_reply(&stdout).ok_or_else(|| {
                let stderr = String::from_utf8_lossy(&output.stderr);
                coded("launch_failed", format!("t3 thread start failed: {}", first_line(&stderr).unwrap_or(first_line(&stdout).unwrap_or("no output"))))
            })?;
            Ok(Reply { reply: Some(stdout.into_owned()), ..ended })
        });
        let _ = std::fs::remove_file(&schema);
        let _ = sender.send(result);
    });
    Ok(Review { waiting: Waiting { pid, reply, steps: None }, repo, branch })
}

/// The review's thread as (id, link), once T3 lists it on its branch.
pub fn review_thread(repo: &Path, branch: &str) -> Option<(String, Option<String>)> {
    let t3 = which("t3")?;
    let repo_text = repo.to_string_lossy();
    let listed = run_command(&t3, &["thread", "list", "--json", "--project", &repo_text], Some(repo), None).ok().filter(|ran| ran.ok)?;
    let threads: Value = serde_json::from_str(listed.stdout.trim()).ok()?;
    threads.as_array()?.iter().take(8).find_map(|thread| {
        let id = thread.get("threadId").and_then(Value::as_str)?;
        let shown = run_command(&t3, &["thread", "show", id, "--json", "--messages", "0"], Some(repo), None).ok().filter(|ran| ran.ok)?;
        let shown: Value = serde_json::from_str(shown.stdout.trim()).ok()?;
        (shown["thread"]["branch"].as_str() == Some(branch)).then(|| (id.to_string(), shown["thread"]["link"].as_str().map(String::from)))
    })
}

/// The thread of a review that was started before (`options` are its launch's), by the branch of its worktree.
pub fn find_review(options: &Value) -> Option<String> {
    let number = options["number"].as_u64()?;
    let repos: Vec<PathBuf> = options["repos"].as_array()?.iter().filter_map(Value::as_str).map(expand_home).filter(|path| path.is_dir()).collect();
    let repo = folder_of(&repos, options["repository"].as_str()?)?;
    review_thread(&repo, &review_branch(number, options["sha"].as_str()?)).map(|(thread, _)| thread)
}

/// What goes back for a review that ended: the answer in its shape and the thread it was given in, or why there is none.
pub fn review_report(result: Result<Reply>) -> Value {
    match result {
        Ok(ended) => {
            let shown: Value = ended.reply.as_deref().and_then(|text| serde_json::from_str(text.trim()).ok()).unwrap_or(Value::Null);
            let ok = ended.status == "completed";
            let message = match ended.status.as_str() {
                "completed" => "The review is done".to_string(),
                "waiting" => "The reviewer is waiting for you in T3 Code".to_string(),
                status => ended.error.clone().unwrap_or_else(|| format!("The reviewer's run ended: {status}")),
            };
            json!({ "ok": ok, "message": message, "output": { "thread_id": shown["threadId"], "output": shown["output"], "reply": shown["reply"] } })
        }
        Err(error) => json!({ "ok": false, "message": format!("{error:#}") }),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_remote_is_told_by_its_repository() {
        assert!(remote_is("git@github.com:Acme/Site.git\n", "acme/site"));
        assert!(remote_is("https://github.com/acme/site", "acme/site"));
        assert!(!remote_is("https://github.com/acme/site-old", "acme/site"));
    }

    #[test]
    fn a_review_has_a_branch_no_task_has_and_reports_what_it_was_told() {
        assert_eq!(review_branch(9, "0123456789abcdef"), "pm-review/9-0123456");
        let stdout = r#"{"threadId":"t1","status":"completed","reply":"{}","error":null,"output":{"findings":[]}}"#;
        let report = review_report(Ok(Reply { status: "completed".into(), reply: Some(stdout.into()), error: None }));
        assert_eq!(report["ok"], true);
        assert_eq!(report["output"]["thread_id"], "t1");
        assert_eq!(report["output"]["output"]["findings"], json!([]));
        let failed = review_report(Ok(Reply { status: "failed".into(), reply: None, error: Some("No such model".into()) }));
        assert_eq!((failed["ok"].clone(), failed["message"].clone()), (json!(false), json!("No such model")));
    }
}
