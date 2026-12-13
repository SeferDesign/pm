//! What agents used, read from the logs on this Mac and sent to pm as per-day totals, so pm can show it on a task, on a client and for
//! the account. Only `pm agent` and `pm usage --sync` read these files; the server never does.
//!
//! T3 Code has no command or API for usage (its own Usage page scans the providers' logs the same way), so this reads them directly:
//! - **Claude Code** (`~/.claude/projects/**/*.jsonl`): every assistant message carries its `usage` (input, output, cache read and cache
//!   creation tokens), its model, its time and the git branch it ran on. pm starts agents on a branch named for the task, which is how
//!   a day's totals are later tied to a task. A message is counted once however many times it was logged.
//! - **Cost** is an estimate: tokens times the model's list price from the rates T3 Code keeps (`~/.t3/userdata/usage-model-rates.json`,
//!   LiteLLM's price table). A model with no price there has tokens and no cost.
//! - **Limits**: T3 Code's provider logs hold the `rate_limit_event`s the Claude SDK reports (the five-hour and seven-day windows);
//!   the latest is sent with the totals. Only Claude Code is read: Codex keeps no sessions or limits on this Mac that pm could use.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::io::{Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use chrono::{DateTime, Local, SecondsFormat, Utc};
use serde_json::{Value, json};

use super::*;

/// How many days back are read and sent each time (a sent window replaces what pm had for it).
pub(crate) const LOOKBACK_DAYS: i64 = 35;

fn home() -> PathBuf {
    std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default()
}

/// Dollars per token for one model.
#[derive(Clone, Debug, Default, PartialEq)]
pub(crate) struct Rate {
    pub input: f64,
    pub output: f64,
    pub cache_read: f64,
    pub cache_creation: f64,
    pub cache_creation_1h: f64,
}

/// The price table: model name to its per-token rates.
#[derive(Default)]
pub(crate) struct Rates(HashMap<String, Rate>);

impl Rates {
    /// T3 Code's rates (`PM_USAGE_RATES` names another file). Empty when there is none, which leaves every cost unknown.
    pub(crate) fn load() -> Rates {
        let path = std::env::var_os("PM_USAGE_RATES").map(PathBuf::from).unwrap_or_else(|| home().join(".t3/userdata/usage-model-rates.json"));
        let Some(document) = fs::read_to_string(path).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()) else { return Rates::default() };
        Rates::from_document(document.get("document").unwrap_or(&document))
    }

    pub(crate) fn from_document(document: &Value) -> Rates {
        let mut rates = HashMap::new();
        for (name, entry) in document.as_object().into_iter().flatten() {
            let (Some(input), Some(output)) = (entry["input_cost_per_token"].as_f64(), entry["output_cost_per_token"].as_f64()) else { continue };
            let cache_creation = entry["cache_creation_input_token_cost"].as_f64().unwrap_or(input);
            rates.insert(name.clone(), Rate {
                input,
                output,
                cache_read: entry["cache_read_input_token_cost"].as_f64().unwrap_or(input),
                cache_creation,
                cache_creation_1h: entry["cache_creation_input_token_cost_above_1hr"].as_f64().unwrap_or(cache_creation),
            });
        }
        Rates(rates)
    }

    pub(crate) fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// The rate for a model as the logs name it: as is, or without a trailing date ("claude-x-5-20261201").
    pub(crate) fn rate(&self, model: &str) -> Option<&Rate> {
        self.0.get(model).or_else(|| {
            let (base, tail) = model.rsplit_once('-')?;
            (tail.len() == 8 && tail.chars().all(|c| c.is_ascii_digit())).then(|| self.0.get(base)).flatten()
        })
    }
}

/// One assistant message's usage.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Message {
    pub id: String,
    pub day: String,
    pub model: String,
    pub branch: String,
    pub session: String,
    pub input: u64,
    pub output: u64,
    pub cache_read: u64,
    pub cache_creation_5m: u64,
    pub cache_creation_1h: u64,
}

/// The local day ("2026-12-12") of an ISO time.
fn local_day(timestamp: &str) -> Option<String> {
    Some(DateTime::parse_from_rfc3339(timestamp).ok()?.with_timezone(&Local).format("%Y-%m-%d").to_string())
}

/// What one line of a Claude Code log is: usage, nothing to count, or a line that looks like usage but cannot be understood (which
/// a log format that changed shows up as, and which `pm agent` reports instead of quietly undercounting).
pub(crate) enum Line {
    Usage(Message),
    Nothing,
    Unreadable,
}

/// The usage in one line of a Claude Code log, if it is an assistant message that has any.
#[cfg(test)]
pub(crate) fn parse_claude_line(line: &str) -> Option<Message> {
    match read_claude_line(line) {
        Line::Usage(message) => Some(message),
        _ => None,
    }
}

pub(crate) fn read_claude_line(line: &str) -> Line {
    if !line.contains("\"usage\"") || !line.contains("\"assistant\"") {
        return Line::Nothing;
    }
    let Ok(value) = serde_json::from_str::<Value>(line) else { return Line::Unreadable };
    if value["type"] != "assistant" {
        return Line::Nothing;
    }
    let message = &value["message"];
    let Some(usage) = message.get("usage").filter(|usage| usage.is_object()) else { return Line::Nothing };
    // A message with no model, or one of Claude Code's own placeholders ("<synthetic>"), used nothing.
    let Some(model) = message["model"].as_str().filter(|model| !model.is_empty() && !model.starts_with('<')) else { return Line::Nothing };
    let count = |name: &str| usage[name].as_u64().unwrap_or(0);
    let creation = count("cache_creation_input_tokens");
    // Cache writes are priced by how long they are kept; when the log says, the hour-long ones are counted separately.
    let hour = usage["cache_creation"]["ephemeral_1h_input_tokens"].as_u64().unwrap_or(0).min(creation);
    let id = message["id"].as_str().or_else(|| value["requestId"].as_str()).or_else(|| value["uuid"].as_str());
    let day = value["timestamp"].as_str().and_then(local_day);
    let (Some(id), Some(day)) = (id, day) else { return Line::Unreadable };
    Line::Usage(Message {
        id: id.to_string(),
        day,
        model: model.to_string(),
        branch: value["gitBranch"].as_str().unwrap_or("").to_string(),
        session: value["sessionId"].as_str().unwrap_or("").to_string(),
        input: count("input_tokens"),
        output: count("output_tokens"),
        cache_read: count("cache_read_input_tokens"),
        cache_creation_5m: creation - hour,
        cache_creation_1h: hour,
    })
}

/// What a file contributed the last time it was read, so an unchanged file is not read again.
#[derive(Default)]
pub(crate) struct Cache(HashMap<PathBuf, (u64, SystemTime, Vec<Message>, u64)>);

/// What a read of the logs found: the messages, how many files they came from, and how many lines looked like usage but could not be read.
pub(crate) struct Reading {
    pub messages: Vec<Message>,
    pub files: usize,
    pub skipped_lines: u64,
}

fn jsonl_files(dir: &Path, since: SystemTime, found: &mut Vec<(PathBuf, u64, SystemTime)>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            jsonl_files(&path, since, found);
        } else if path.extension().is_some_and(|extension| extension == "jsonl") && meta.modified().is_ok_and(|modified| modified >= since) {
            found.push((path, meta.len(), meta.modified().unwrap_or(since)));
        }
    }
}

/// Every Claude Code assistant message under `root` modified in the last `days`, each once.
pub(crate) fn read_claude(root: &Path, days: i64, cache: &mut Cache) -> Reading {
    let since = SystemTime::now() - Duration::from_secs(days.max(1) as u64 * 86_400);
    let mut files = Vec::new();
    jsonl_files(root, since, &mut files);
    let live: HashSet<PathBuf> = files.iter().map(|(path, _, _)| path.clone()).collect();
    cache.0.retain(|path, _| live.contains(path));
    let mut seen = HashSet::new();
    let mut messages = Vec::new();
    let mut skipped_lines = 0;
    let file_count = files.len();
    for (path, length, modified) in files {
        let fresh = cache.0.get(&path).is_some_and(|(cached_length, cached_modified, _, _)| *cached_length == length && *cached_modified == modified);
        if !fresh {
            let mut parsed: HashMap<String, Message> = HashMap::new();
            let mut skipped = 0;
            // A file that cannot be read at all counts as one line that was skipped, so it is not mistaken for an empty one.
            match fs::read_to_string(&path) {
                Err(_) => skipped += 1,
                Ok(text) => for line in text.lines() {
                    let message = match read_claude_line(line) {
                        Line::Usage(message) => message,
                        Line::Nothing => continue,
                        Line::Unreadable => { skipped += 1; continue }
                    };
                    // A message logged more than once (one line per content block) keeps its largest counts.
                    match parsed.get_mut(&message.id) {
                        Some(known) => {
                            known.output = known.output.max(message.output);
                            known.input = known.input.max(message.input);
                            known.cache_read = known.cache_read.max(message.cache_read);
                            known.cache_creation_5m = known.cache_creation_5m.max(message.cache_creation_5m);
                            known.cache_creation_1h = known.cache_creation_1h.max(message.cache_creation_1h);
                        }
                        None => { parsed.insert(message.id.clone(), message); }
                    }
                },
            }
            cache.0.insert(path.clone(), (length, modified, parsed.into_values().collect(), skipped));
        }
        let (_, _, found, skipped) = &cache.0[&path];
        skipped_lines += skipped;
        for message in found {
            if seen.insert(message.id.clone()) {
                messages.push(message.clone());
            }
        }
    }
    Reading { messages, files: file_count, skipped_lines }
}

/// Messages as daily totals per model and branch, with the cost where the model has a price: the rows `POST /usage` takes.
pub(crate) fn daily_rows(messages: &[Message], rates: &Rates, from: &str) -> Vec<Value> {
    #[derive(Default)]
    struct Bucket { input: u64, output: u64, cache_read: u64, cache_creation: u64, messages: u64, sessions: HashSet<String>, cost: Option<f64> }
    let mut buckets: BTreeMap<(String, String, String), Bucket> = BTreeMap::new();
    for message in messages.iter().filter(|message| message.day.as_str() >= from) {
        let bucket = buckets.entry((message.day.clone(), message.model.clone(), message.branch.clone())).or_default();
        bucket.input += message.input;
        bucket.output += message.output;
        bucket.cache_read += message.cache_read;
        bucket.cache_creation += message.cache_creation_5m + message.cache_creation_1h;
        bucket.messages += 1;
        bucket.sessions.insert(message.session.clone());
        if let Some(rate) = rates.rate(&message.model) {
            let cost = message.input as f64 * rate.input + message.output as f64 * rate.output + message.cache_read as f64 * rate.cache_read
                + message.cache_creation_5m as f64 * rate.cache_creation + message.cache_creation_1h as f64 * rate.cache_creation_1h;
            bucket.cost = Some(bucket.cost.unwrap_or(0.0) + cost);
        }
    }
    buckets.into_iter().map(|((day, model, branch), bucket)| json!({
        "day": day, "model": model, "branch": branch, "input_tokens": bucket.input, "output_tokens": bucket.output, "cache_read_tokens": bucket.cache_read,
        "cache_creation_tokens": bucket.cache_creation, "messages": bucket.messages, "sessions": bucket.sessions.len(),
        "cost_usd": bucket.cost.map(|cost| (cost * 1_000_000.0).round() / 1_000_000.0),
    })).collect()
}

/// The newest reading of Claude's limits in T3 Code's provider logs: { as_of, five_hour, seven_day, source }, each window as
/// { utilization (0 to 1), resets_at (epoch seconds) }. Only the tail of the few newest logs is read (they can be very large).
pub(crate) fn read_claude_limits(dir: &Path) -> Option<Value> {
    let mut logs: Vec<(PathBuf, SystemTime)> = fs::read_dir(dir).ok()?.flatten()
        .filter(|entry| entry.file_name().to_string_lossy().starts_with("events.") && entry.path().extension().is_some_and(|extension| extension == "log"))
        .filter_map(|entry| Some((entry.path(), entry.metadata().ok()?.modified().ok()?))).collect();
    logs.sort_by_key(|(_, modified)| std::cmp::Reverse(*modified));
    let mut newest: Option<(String, Value)> = None;
    for (path, _) in logs.into_iter().take(6) {
        let Ok(mut file) = fs::File::open(&path) else { continue };
        let length = file.metadata().map(|meta| meta.len()).unwrap_or(0);
        let tail: u64 = 8 * 1024 * 1024;
        if file.seek(SeekFrom::Start(length.saturating_sub(tail))).is_err() {
            continue;
        }
        let mut bytes = Vec::new();
        if file.take(tail).read_to_end(&mut bytes).is_err() {
            continue;
        }
        for line in String::from_utf8_lossy(&bytes).lines().filter(|line| line.contains("\"rate_limit_event\"")) {
            let (Some(stamp), Some(start)) = (line.strip_prefix('[').and_then(|rest| rest.split_once(']')).map(|(stamp, _)| stamp.to_string()), line.find('{')) else { continue };
            let Ok(event) = serde_json::from_str::<Value>(&line[start..]) else { continue };
            let windows = &event["event"]["payload"]["rate_limit_info"]["unifiedWindows"];
            if !windows.is_object() || newest.as_ref().is_some_and(|(seen, _)| *seen >= stamp) {
                continue;
            }
            newest = Some((stamp, windows.clone()));
        }
    }
    let (stamp, windows) = newest?;
    let window = |name: &str| windows.get(name).filter(|item| item["utilization"].is_number()).map(|item| json!({ "utilization": item["utilization"], "resets_at": item["resetsAt"] }));
    let as_of = DateTime::parse_from_rfc3339(&stamp).ok()?.with_timezone(&Utc).to_rfc3339_opts(SecondsFormat::Millis, true);
    Some(json!({ "as_of": as_of, "five_hour": window("five_hour"), "seven_day": window("seven_day"), "source": "T3 Code provider log" }))
}

/// Reads the logs and sends the last `LOOKBACK_DAYS` days of usage (and the latest limits reading) to pm. Returns how many daily rows.
pub(crate) fn sync(api: &Api, cache: &mut Cache) -> Result<usize> {
    let rates = Rates::load();
    let reading = read_claude(&home().join(".claude/projects"), LOOKBACK_DAYS, cache);
    let messages = &reading.messages;
    let now = Local::now();
    let from = (now - chrono::Duration::days(LOOKBACK_DAYS - 1)).format("%Y-%m-%d").to_string();
    let to = now.format("%Y-%m-%d").to_string();
    let rows = daily_rows(messages, &rates, &from);
    let limits = read_claude_limits(&home().join(".t3/userdata/logs/provider"));
    let mut body = json!({
        "host": crate::agent::hostname(), "provider": "claude", "from": from, "to": to, "rows": rows,
        "reading": { "files": reading.files, "messages": messages.len(), "skipped_lines": reading.skipped_lines, "rates_found": !rates.is_empty(), "limits_found": limits.is_some() },
    });
    if let Some(limits) = limits {
        body["limits"] = json!({ "claude": limits });
    }
    api.post("/usage", &body)?;
    Ok(rows.len())
}

/// 1234 -> "1.2k", 3_400_000 -> "3.4M".
pub(crate) fn tokens_text(count: i64) -> String {
    let count = count.max(0) as f64;
    if count >= 1e9 { format!("{:.1}B", count / 1e9) } else if count >= 1e6 { format!("{:.1}M", count / 1e6) } else if count >= 1e3 { format!("{:.0}k", count / 1e3) } else { format!("{count:.0}") }
}

/// "$12.40" (or "<$0.01"); "unknown" when nothing in it has a price.
pub(crate) fn cost_text(totals: &Value) -> String {
    let cost = totals["cost_usd"].as_f64().unwrap_or(0.0);
    let priced = num(totals, "total_tokens") > num(totals, "unpriced_tokens") || num(totals, "total_tokens") == 0;
    match (priced, cost) {
        (false, _) => "unknown".to_string(),
        (true, cost) if cost > 0.0 && cost < 0.01 => "<$0.01".to_string(),
        (true, cost) => format!("${cost:.2}"),
    }
}

fn totals_line(totals: &Value) -> String {
    let unpriced = num(totals, "unpriced_tokens");
    format!("{}  {} tokens ({} in, {} out, {} cached){}", cost_text(totals), tokens_text(num(totals, "total_tokens")), tokens_text(num(totals, "input_tokens")), tokens_text(num(totals, "output_tokens")),
        tokens_text(num(totals, "cache_read_tokens") + num(totals, "cache_creation_tokens")), if unpriced > 0 { format!("; {} with no price", tokens_text(unpriced)) } else { String::new() })
}

/// One limit window: "5-hour 32% (resets 3:30 PM)", "weekly 19%".
fn window_text(name: &str, window: &Value) -> Option<String> {
    if window.is_null() { return None; }
    Some(match window["percent"].as_i64() {
        Some(percent) => format!("{name} {percent}%{}", window["resets_at"].as_str().map(|at| format!(" (resets {})", at.get(..16).unwrap_or(at).replace('T', " "))).unwrap_or_default()),
        None => format!("{name}: reset since the last reading"),
    })
}

/// The limits as the API presents them: what is known, how old, or why not.
pub(crate) fn limits_text(limits: &Value) -> String {
    let item = &limits["claude"];
    if item["available"].as_bool() == Some(true) {
        let windows: Vec<String> = [window_text("5-hour", &item["five_hour"]), window_text("weekly", &item["seven_day"])].into_iter().flatten().collect();
        format!("Claude limits: {} (read {} min ago)", windows.join(", "), num(item, "age_minutes"))
    } else if let Some(reason) = item["reason"].as_str() {
        format!("Claude: {reason}")
    } else {
        String::new()
    }
}

/// Usage as `GET /usage`, `/tasks/:id/usage` or `/clients/:ref/usage` says it, as text.
pub(crate) fn usage_text(usage: &Value) -> String {
    let mut lines = vec![format!("Estimated cost  {}", totals_line(&usage["totals"]))];
    if let Some(series) = usage["series"].as_array().or_else(|| usage["by_day"].as_array()) {
        let name = if usage["series"].is_array() { "period" } else { "day" };
        lines.push(String::new());
        lines.push(format!("By {}", usage["by"].as_str().unwrap_or("day")));
        for item in series.iter().rev().take(14) {
            lines.push(format!("  {}  {:>8}  {:>7} tokens", str_of(item, name), cost_text(item), tokens_text(num(item, "total_tokens"))));
        }
    }
    if let Some(models) = usage["by_model"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("By model".to_string());
        for item in models.iter().take(8) {
            lines.push(format!("  {:<28} {:>8}  {:>7} tokens", str_of(item, "model"), cost_text(item), tokens_text(num(item, "total_tokens"))));
        }
    }
    if let Some(clients) = usage["by_client"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("By client".to_string());
        for item in clients.iter().take(8) {
            lines.push(format!("  {:<28} {:>8}  {:>7} tokens", item["client_name"].as_str().unwrap_or("No client"), cost_text(item), tokens_text(num(item, "total_tokens"))));
        }
    }
    if let Some(tasks) = usage["top_tasks"].as_array().filter(|list| !list.is_empty()) {
        lines.push(String::new());
        lines.push("Busiest tasks".to_string());
        for item in tasks.iter().take(8) {
            lines.push(format!("  {:>5}  {:<40} {:>8}", num(item, "task_id"), str_of(item, "title").chars().take(40).collect::<String>(), cost_text(item)));
        }
    }
    if usage["not_tied_to_a_task"]["total_tokens"].as_i64().unwrap_or(0) > 0 {
        lines.push(String::new());
        lines.push(format!("Not tied to a task  {}", totals_line(&usage["not_tied_to_a_task"])));
    }
    if usage["limits"].is_object() {
        lines.push(String::new());
        lines.push(limits_text(&usage["limits"]));
    }
    if let Some(reading) = reading_text(&usage["reading"]) {
        lines.push(String::new());
        lines.push(reading);
    }
    lines.push(String::new());
    lines.push("Cost is an estimate: tokens at the model's list price.".to_string());
    lines.join("\n")
}

/// How the last read of the logs went, and anything wrong with it: "Read 4 min ago: 128 files, 41,200 messages", then a line for each warning.
pub(crate) fn reading_text(reading: &Value) -> Option<String> {
    if reading["available"].as_bool() != Some(true) {
        return None;
    }
    let mut lines = vec![format!("Logs read {} min ago: {} files, {} messages", num(reading, "age_minutes"), num(reading, "files"), num(reading, "messages"))];
    lines.extend(reading["warnings"].as_array().into_iter().flatten().filter_map(Value::as_str).map(|warning| format!("Warning: {warning}")));
    Some(lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn line(id: &str, output: u64, branch: &str, model: &str) -> String {
        format!(r#"{{"type":"assistant","timestamp":"2026-12-10T15:30:00.000Z","sessionId":"s1","gitBranch":"{branch}","uuid":"u","message":{{"id":"{id}","model":"{model}","usage":{{"input_tokens":10,"cache_creation_input_tokens":300,"cache_read_input_tokens":1000,"output_tokens":{output},"cache_creation":{{"ephemeral_1h_input_tokens":200,"ephemeral_5m_input_tokens":100}}}}}}}}"#)
    }

    fn rates() -> Rates {
        Rates::from_document(&json!({
            "claude-sonnet-5-5": { "input_cost_per_token": 2e-6, "output_cost_per_token": 1e-5, "cache_read_input_token_cost": 1e-7, "cache_creation_input_token_cost": 2.5e-6, "cache_creation_input_token_cost_above_1hr": 4e-6 },
            "embedding-only": { "input_cost_per_token": 1e-7 }
        }))
    }

    #[test]
    fn a_message_is_read_with_its_tokens_model_branch_and_cache_split() {
        let message = parse_claude_line(&line("m1", 50, "sdc-1-fix", "claude-sonnet-5-5")).expect("an assistant message with usage");
        assert_eq!((message.input, message.output, message.cache_read, message.cache_creation_5m, message.cache_creation_1h), (10, 50, 1000, 100, 200));
        assert_eq!((message.model.as_str(), message.branch.as_str(), message.session.as_str(), message.id.as_str()), ("claude-sonnet-5-5", "sdc-1-fix", "s1", "m1"));
        assert!(message.day.len() == 10 && message.day.starts_with("2026-12-"));
        // Not usage: a user line, a synthetic model, and text that merely mentions the words.
        assert!(parse_claude_line(r#"{"type":"user","message":{"content":"the \"usage\" of \"assistant\""}}"#).is_none());
        assert!(parse_claude_line(&line("m2", 1, "b", "<synthetic>")).is_none());
        assert!(parse_claude_line("not json with \"usage\" and \"assistant\"").is_none());
    }

    #[test]
    fn a_message_logged_twice_is_counted_once_with_its_largest_counts_and_costed_at_the_models_rate() {
        let root = std::env::temp_dir().join(format!("pm-usage-test-{}", std::process::id()));
        let project = root.join("-Users-me-repo");
        fs::create_dir_all(&project).unwrap();
        let log = [line("m1", 20, "sdc-1-fix", "claude-sonnet-5-5"), line("m1", 50, "sdc-1-fix", "claude-sonnet-5-5"), line("m2", 10, "", "claude-unpriced-9")].join("\n");
        fs::write(project.join("a.jsonl"), &log).unwrap();
        // The same message in another file (a resumed session) is not counted again.
        fs::write(project.join("b.jsonl"), line("m1", 50, "sdc-1-fix", "claude-sonnet-5-5")).unwrap();
        let mut cache = Cache::default();
        let reading = read_claude(&root, 3650, &mut cache);
        let messages = reading.messages;
        assert_eq!((messages.len(), reading.files, reading.skipped_lines), (2, 2, 0), "{messages:?}");
        let rows = daily_rows(&messages, &rates(), "2000-01-01");
        let priced = rows.iter().find(|row| row["model"] == "claude-sonnet-5-5").unwrap();
        assert_eq!((priced["input_tokens"].as_u64(), priced["output_tokens"].as_u64(), priced["cache_read_tokens"].as_u64(), priced["cache_creation_tokens"].as_u64()), (Some(10), Some(50), Some(1000), Some(300)));
        // 10*2e-6 + 50*1e-5 + 1000*1e-7 + 100*2.5e-6 + 200*4e-6 = 0.00002 + 0.0005 + 0.0001 + 0.00025 + 0.0008
        assert_eq!(priced["cost_usd"].as_f64(), Some(0.00167));
        assert_eq!(priced["branch"], "sdc-1-fix");
        let unpriced = rows.iter().find(|row| row["model"] == "claude-unpriced-9").unwrap();
        assert!(unpriced["cost_usd"].is_null(), "a model with no price has no cost, not a guess");
        // A second read of unchanged files uses the cache and says the same.
        assert_eq!(read_claude(&root, 3650, &mut cache).messages.len(), 2);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn lines_that_look_like_usage_but_cannot_be_read_are_counted_not_dropped_silently() {
        assert!(matches!(read_claude_line("not json with \"usage\" and \"assistant\""), Line::Unreadable));
        // Usage with no id or no time (a log format that changed) is unreadable; a user line and a placeholder model are simply nothing.
        assert!(matches!(read_claude_line(r#"{"type":"assistant","message":{"model":"claude-sonnet-5-5","usage":{"input_tokens":1}}}"#), Line::Unreadable));
        assert!(matches!(read_claude_line(&line("m2", 1, "b", "<synthetic>")), Line::Nothing));
        assert!(matches!(read_claude_line(r#"{"type":"user","message":{"content":"the \"usage\" of \"assistant\""}}"#), Line::Nothing));
        let root = std::env::temp_dir().join(format!("pm-usage-skip-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        fs::write(root.join("a.jsonl"), [line("m1", 5, "b", "claude-sonnet-5-5"), "{broken \"usage\" \"assistant\"".to_string()].join("\n")).unwrap();
        let mut cache = Cache::default();
        let reading = read_claude(&root, 3650, &mut cache);
        assert_eq!((reading.messages.len(), reading.skipped_lines), (1, 1));
        // The count is kept with the cached file, so a read that finds it unchanged still reports it.
        assert_eq!(read_claude(&root, 3650, &mut cache).skipped_lines, 1);
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn rates_find_a_dated_model_and_skip_entries_with_no_price() {
        let rates = rates();
        assert!(rates.rate("claude-sonnet-5-5").is_some() && rates.rate("claude-sonnet-5-5-20261201").is_some());
        assert!(rates.rate("embedding-only").is_none(), "input and output are both needed");
        assert!(rates.rate("who-knows").is_none());
    }

    #[test]
    fn the_newest_limits_reading_is_found_in_the_provider_logs() {
        let dir = std::env::temp_dir().join(format!("pm-limits-test-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        let event = |stamp: &str, five: f64| format!(r#"[{stamp}] NTIVE: {{"provider":"claudeAgent","event":{{"payload":{{"type":"rate_limit_event","rate_limit_info":{{"unifiedWindows":{{"five_hour":{{"utilization":{five},"resetsAt":1796801400,"status":"allowed"}},"seven_day":{{"utilization":0.19,"resetsAt":1797026400}}}}}}}}}}}}"#);
        fs::write(dir.join("events.a.log"), [event("2026-12-09T06:10:30.486Z", 0.32), "[2026-12-09T06:11:00.000Z] NTIVE: {\"nothing\":true}".to_string(), event("2026-12-09T07:00:00.000Z", 0.5)].join("\n")).unwrap();
        fs::write(dir.join("events.b.log"), event("2026-12-08T01:00:00.000Z", 0.9)).unwrap();
        let limits = read_claude_limits(&dir).expect("a reading");
        assert_eq!(limits["as_of"], "2026-12-09T07:00:00.000Z");
        assert_eq!((limits["five_hour"]["utilization"].as_f64(), limits["seven_day"]["utilization"].as_f64(), limits["five_hour"]["resets_at"].as_i64()), (Some(0.5), Some(0.19), Some(1796801400)));
        assert!(read_claude_limits(&dir.join("missing")).is_none());
        fs::remove_dir_all(&dir).ok();
    }

    #[test]
    fn usage_reads_as_cost_tokens_and_limits_or_why_there_are_none() {
        let usage = json!({
            "by": "day", "totals": { "cost_usd": 12.4, "total_tokens": 18_200_000, "unpriced_tokens": 0, "input_tokens": 100_000, "output_tokens": 2_000_000, "cache_read_tokens": 16_000_000, "cache_creation_tokens": 100_000 },
            "series": [{ "period": "2026-12-11", "cost_usd": 2.1, "total_tokens": 3_200_000, "unpriced_tokens": 0 }],
            "by_model": [{ "model": "claude-sonnet-5-5", "cost_usd": 12.4, "total_tokens": 18_200_000, "unpriced_tokens": 0 }],
            "limits": { "claude": { "available": true, "age_minutes": 7, "five_hour": { "percent": 32, "resets_at": "2026-12-12T20:30:00.000Z" }, "seven_day": { "percent": null } } }
        });
        let text = usage_text(&usage);
        assert!(text.starts_with("Estimated cost  $12.40  18.2M tokens (100k in, 2.0M out, 16.1M cached)"), "{text}");
        assert!(text.contains("2026-12-11     $2.10     3.2M tokens") && text.contains("claude-sonnet-5-5"), "{text}");
        assert!(text.contains("Claude limits: 5-hour 32% (resets 2026-12-12 20:30), weekly: reset since the last reading (read 7 min ago)"), "{text}");
        assert!(text.contains("Cost is an estimate"), "{text}");
        assert_eq!(limits_text(&json!({ "claude": { "available": false, "reason": "Limit not available: x" } })), "Claude: Limit not available: x");
        assert_eq!(reading_text(&json!({ "available": false, "warnings": [] })), None);
        let reading = json!({ "available": true, "age_minutes": 4, "files": 12, "messages": 340, "warnings": ["3 lines of Claude Code's logs could not be read"] });
        assert_eq!(reading_text(&reading).unwrap(), "Logs read 4 min ago: 12 files, 340 messages\nWarning: 3 lines of Claude Code's logs could not be read");
        assert_eq!(cost_text(&json!({ "cost_usd": 0, "total_tokens": 10, "unpriced_tokens": 10 })), "unknown");
        assert_eq!(cost_text(&json!({ "cost_usd": 0.004, "total_tokens": 10, "unpriced_tokens": 0 })), "<$0.01");
    }
}
