//! What agents used, read from the logs on this Mac and sent to pm as per-day totals, so pm can show it on a task, on a client and for
//! the account. Only `pm agent` reads these files; the server never does. They are append-only and large, so only what was added since the
//! last read is read, what each held is kept in `~/.pm/usage-cache.json`, and only the days that changed are sent.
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
use std::io::{BufRead, BufReader, Read, Seek, SeekFrom};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use chrono::{DateTime, Local, SecondsFormat, Utc};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

use super::*;

/// How many days back are read and sent each time (a sent window replaces what pm had for it). Claude Code deletes a session's log once it
/// has been idle for `cleanupPeriodDays` (30 unless its settings say otherwise), so a day older than that can be only partly on disk, and
/// sending it would replace the full day pm already holds with a part. The window stays two days inside the cleanup period.
pub(crate) const LOOKBACK_DAYS: i64 = 28;

pub(crate) fn lookback_days() -> i64 {
    let settings = fs::read_to_string(home().join(".claude/settings.json")).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok());
    lookback_for(settings.as_ref().and_then(|settings| settings["cleanupPeriodDays"].as_i64()))
}

/// The window for Claude Code's `cleanupPeriodDays` (none: its default); never longer than `LOOKBACK_DAYS`, never shorter than a day.
fn lookback_for(cleanup_days: Option<i64>) -> i64 {
    cleanup_days.map_or(LOOKBACK_DAYS, |days| (days - 2).clamp(1, LOOKBACK_DAYS))
}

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
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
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

/// Raised when what is read from a line changes, so a cache made by an older `pm` is read again from the start.
const CACHE_VERSION: u32 = 1;

/// What a file held the last time it was read.
#[derive(Default, Serialize, Deserialize)]
struct Entry {
    /// The file's size, time and number then: the same ones mean there is nothing to read.
    size: u64,
    modified: u128,
    inode: u64,
    /// Where the last whole line ended, and where it started and what it hashes to: a log that only grew still has it there (each line has
    /// an id of its own), one written again does not.
    offset: u64,
    mark_at: u64,
    mark: Vec<u8>,
    messages: BTreeMap<String, Message>,
    /// Unreadable whole lines, and whether the line still being written (read again next time) looked unreadable.
    skipped: u64,
    tail_skipped: u64,
    /// The file could not be read (or was not text): it counts as one skipped line, and is read from the start when it changes.
    broken: bool,
}

/// What each log held, so only what was added is read; kept on disk so a restart does not read them all again.
#[derive(Default, Serialize, Deserialize)]
pub(crate) struct Cache {
    version: u32,
    /// The time zone the days were worked out in.
    zone: i32,
    files: HashMap<PathBuf, Entry>,
    #[serde(skip)]
    path: Option<PathBuf>,
    #[serde(skip)]
    changed: bool,
}

fn zone() -> i32 {
    Local::now().offset().local_minus_utc()
}

impl Cache {
    /// The cache kept in `path`; empty when there is none, or it is from another version or time zone.
    pub(crate) fn load(path: Option<PathBuf>) -> Cache {
        let kept = path.as_ref().and_then(|path| fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str::<Cache>(&text).ok())
            .filter(|cache| cache.version == CACHE_VERSION && cache.zone == zone());
        Cache { path, ..kept.unwrap_or_default() }
    }

    /// Writes it, when something changed. A failure costs only a full read after the next restart.
    pub(crate) fn save(&mut self) {
        let Some(path) = self.path.clone().filter(|_| self.changed) else { return };
        (self.version, self.zone) = (CACHE_VERSION, zone());
        let partial = path.with_extension("tmp");
        let written = fs::File::create(&partial).ok().is_some_and(|file| {
            let mut writer = std::io::BufWriter::new(file);
            serde_json::to_writer(&mut writer, self).is_ok() && std::io::Write::flush(&mut writer).is_ok()
        });
        if written && fs::rename(&partial, &path).is_ok() {
            self.changed = false;
        }
    }
}

/// What a read of the logs found: the messages, how many files they came from, and how many lines looked like usage but could not be read.
pub(crate) struct Reading<'a> {
    pub messages: Vec<&'a Message>,
    pub files: usize,
    pub skipped_lines: u64,
}

#[derive(Clone, Copy)]
struct Stamp {
    size: u64,
    modified: u128,
    inode: u64,
}

fn stamp(meta: &fs::Metadata) -> Stamp {
    #[cfg(unix)]
    let inode = std::os::unix::fs::MetadataExt::ino(meta);
    #[cfg(not(unix))]
    let inode = 0;
    let modified = meta.modified().ok().and_then(|time| time.duration_since(UNIX_EPOCH).ok()).map_or(0, |since| since.as_nanos());
    Stamp { size: meta.len(), modified, inode }
}

fn jsonl_files(dir: &Path, since: SystemTime, found: &mut Vec<(PathBuf, Stamp)>) {
    let Ok(entries) = fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(meta) = entry.metadata() else { continue };
        if meta.is_dir() {
            jsonl_files(&path, since, found);
        } else if path.extension().is_some_and(|extension| extension == "jsonl") && meta.modified().is_ok_and(|modified| modified >= since) {
            found.push((path, stamp(&meta)));
        }
    }
}

/// A message logged more than once (one line per content block) keeps its largest counts.
fn keep(messages: &mut BTreeMap<String, Message>, message: Message) {
    match messages.get_mut(&message.id) {
        Some(known) => {
            known.output = known.output.max(message.output);
            known.input = known.input.max(message.input);
            known.cache_read = known.cache_read.max(message.cache_read);
            known.cache_creation_5m = known.cache_creation_5m.max(message.cache_creation_5m);
            known.cache_creation_1h = known.cache_creation_1h.max(message.cache_creation_1h);
        }
        None => { messages.insert(message.id.clone(), message); }
    }
}

fn hash_at(file: &mut fs::File, from: u64, length: u64) -> std::io::Result<Vec<u8>> {
    file.seek(SeekFrom::Start(from))?;
    let mut bytes = Vec::new();
    file.take(length).read_to_end(&mut bytes)?;
    Ok(Sha256::digest(&bytes).to_vec())
}

/// Brings `entry` up to the file as `now` says it is, a line at a time: from where it stopped when the file only grew, else from the start.
fn read_file(path: &Path, entry: &mut Entry, now: Stamp) -> std::io::Result<()> {
    let mut file = fs::File::open(path)?;
    let grew = !entry.broken && entry.inode == now.inode && now.size > entry.size
        && hash_at(&mut file, entry.mark_at, entry.offset - entry.mark_at)? == entry.mark;
    if !grew {
        *entry = Entry::default();
    }
    file.seek(SeekFrom::Start(entry.offset))?;
    // Only up to the size seen: what is written meanwhile is the next read's.
    let mut reader = BufReader::new((&mut file).take(now.size - entry.offset));
    let mut line = Vec::new();
    entry.tail_skipped = 0;
    loop {
        line.clear();
        let read = reader.read_until(b'\n', &mut line)?;
        if read == 0 {
            break;
        }
        let whole = line.last() == Some(&b'\n');
        let text = match std::str::from_utf8(&line) {
            Ok(text) => text.trim_end_matches('\n').trim_end_matches('\r'),
            // Not text: the file cannot be read, as a whole.
            Err(_) if whole => return Err(std::io::ErrorKind::InvalidData.into()),
            Err(_) => { entry.tail_skipped = 1; break }
        };
        match read_claude_line(text) {
            Line::Usage(message) => keep(&mut entry.messages, message),
            Line::Nothing => {}
            Line::Unreadable if whole => entry.skipped += 1,
            Line::Unreadable => entry.tail_skipped = 1,
        }
        if whole {
            entry.mark_at = entry.offset;
            entry.offset += read as u64;
        }
    }
    entry.mark = hash_at(&mut file, entry.mark_at, entry.offset - entry.mark_at)?;
    Ok(())
}

/// Every Claude Code assistant message under `root` modified in the last `days`, each once.
pub(crate) fn read_claude<'a>(root: &Path, days: i64, cache: &'a mut Cache) -> Reading<'a> {
    let since = SystemTime::now() - Duration::from_secs(days.max(1) as u64 * 86_400);
    let mut files = Vec::new();
    jsonl_files(root, since, &mut files);
    let live: HashSet<&PathBuf> = files.iter().map(|(path, _)| path).collect();
    let before = cache.files.len();
    cache.files.retain(|path, _| live.contains(path));
    cache.changed |= cache.files.len() != before;
    for (path, now) in &files {
        let entry = cache.files.entry(path.clone()).or_default();
        if entry.size == now.size && entry.modified == now.modified && entry.inode == now.inode {
            continue;
        }
        // A file that cannot be read at all counts as one line that was skipped, so it is not mistaken for an empty one.
        if read_file(path, entry, *now).is_err() {
            *entry = Entry { skipped: 1, broken: true, ..Entry::default() };
        }
        (entry.size, entry.modified, entry.inode) = (now.size, now.modified, now.inode);
        cache.changed = true;
    }
    let cache: &'a Cache = cache;
    let mut seen = HashSet::new();
    let mut messages = Vec::new();
    let mut skipped_lines = 0;
    for (path, _) in &files {
        let entry = &cache.files[path];
        skipped_lines += entry.skipped + entry.tail_skipped;
        messages.extend(entry.messages.values().filter(|message| seen.insert(message.id.as_str())));
    }
    Reading { messages, files: files.len(), skipped_lines }
}

/// Messages as daily totals per model and branch, with the cost where the model has a price: the rows `POST /usage` takes.
pub(crate) fn daily_rows(messages: &[&Message], rates: &Rates, from: &str) -> Vec<Value> {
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

/// Usage that says nothing new is still sent this often: pm warns when it has heard nothing for three hours.
const HEARTBEAT: Duration = Duration::from_secs(60 * 60);

/// What was last sent to pm.
struct Sent {
    to: String,
    rows: Vec<Value>,
    reading: Value,
    limits: Option<Value>,
    at: Instant,
}

/// What `pm agent` keeps between reads: the logs' cache and what pm was last told.
#[derive(Default)]
pub(crate) struct Usage {
    cache: Cache,
    sent: Option<Sent>,
}

impl Usage {
    /// With the cache kept in pm's folder on this Mac.
    pub(crate) fn new() -> Usage {
        Usage { cache: Cache::load(crate::config::ensure_home().ok().map(|home| home.join("usage-cache.json"))), sent: None }
    }
}

/// The first day to send, so that every day that differs from what was sent is in [that day, `to`]. None when nothing differs.
fn first_changed<'a>(sent: &'a [Value], rows: &'a [Value], from: &str) -> Option<&'a str> {
    let day = |row: &'a Value| row["day"].as_str().unwrap_or_default();
    let before: Vec<&Value> = sent.iter().filter(|row| day(row) >= from).collect();
    before.iter().filter(|row| !rows.contains(row)).map(|row| day(row))
        .chain(rows.iter().filter(|row| !before.contains(row)).map(day))
        .min()
}

/// Reads what was added to the logs and sends pm the days of usage (of the last `lookback_days()`) that changed, with the latest limits
/// reading. The first send of each day (and after a start) has the whole window. Returns how many daily rows were sent.
pub(crate) fn sync(api: &Api, usage: &mut Usage) -> Result<usize> {
    let rates = Rates::load();
    let lookback = lookback_days();
    let now = Local::now();
    let from = (now - chrono::Duration::days(lookback - 1)).format("%Y-%m-%d").to_string();
    let to = now.format("%Y-%m-%d").to_string();
    let limits = read_claude_limits(&home().join(".t3/userdata/logs/provider"));
    let (rows, reading) = {
        let reading = read_claude(&home().join(".claude/projects"), lookback, &mut usage.cache);
        let rows = daily_rows(&reading.messages, &rates, &from);
        let counts = json!({ "files": reading.files, "messages": reading.messages.len(), "skipped_lines": reading.skipped_lines, "rates_found": !rates.is_empty(), "limits_found": limits.is_some() });
        (rows, counts)
    };
    usage.cache.save();
    send(api, &mut usage.sent, &from, &to, rows, reading, limits)
}

/// Sends what of `rows` differs from what was last sent, or nothing.
fn send(api: &Api, sent: &mut Option<Sent>, from: &str, to: &str, rows: Vec<Value>, reading: Value, limits: Option<Value>) -> Result<usize> {
    let since = match sent.as_ref().filter(|sent| sent.to == to) {
        None => from,
        Some(before) => match first_changed(&before.rows, &rows, from) {
            Some(day) => day,
            None if before.reading == reading && before.limits == limits && before.at.elapsed() < HEARTBEAT => return Ok(0),
            None => to,
        },
    };
    let changed: Vec<&Value> = rows.iter().filter(|row| row["day"].as_str().is_some_and(|day| day >= since)).collect();
    let mut body = json!({ "host": crate::agent::hostname(), "provider": "claude", "from": since, "to": to, "rows": changed, "reading": reading });
    if let Some(limits) = &limits {
        body["limits"] = json!({ "claude": limits });
    }
    api.post("/usage", &body)?;
    let count = changed.len();
    *sent = Some(Sent { to: to.to_string(), rows, reading, limits, at: Instant::now() });
    Ok(count)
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
    fn the_window_stays_inside_what_claude_code_keeps() {
        assert_eq!([lookback_for(None), lookback_for(Some(30)), lookback_for(Some(7)), lookback_for(Some(365)), lookback_for(Some(0))], [28, 28, 5, 28, 1]);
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

    /// The algorithm before only appended lines were read (every changed file whole, in memory): what the reader must still say.
    fn whole_files(root: &Path) -> (Vec<Message>, usize, u64) {
        let mut files = Vec::new();
        jsonl_files(root, UNIX_EPOCH, &mut files);
        let (mut seen, mut messages, mut skipped) = (HashSet::new(), Vec::new(), 0);
        for (path, _) in &files {
            let mut parsed: HashMap<String, Message> = HashMap::new();
            match fs::read_to_string(path) {
                Err(_) => skipped += 1,
                Ok(text) => for line in text.lines() {
                    let message = match read_claude_line(line) {
                        Line::Usage(message) => message,
                        Line::Nothing => continue,
                        Line::Unreadable => { skipped += 1; continue }
                    };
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
            for message in parsed.into_values() {
                if seen.insert(message.id.clone()) {
                    messages.push(message);
                }
            }
        }
        (messages, files.len(), skipped)
    }

    fn same_as_whole_files(root: &Path, cache: &mut Cache, step: &str) {
        let (old, old_files, old_skipped) = whole_files(root);
        let reading = read_claude(root, 3650, cache);
        assert_eq!((reading.files, reading.skipped_lines, reading.messages.len()), (old_files, old_skipped, old.len()), "{step}");
        assert_eq!(daily_rows(&reading.messages, &rates(), ""), daily_rows(&old.iter().collect::<Vec<_>>(), &rates(), ""), "{step}");
    }

    fn append(path: &Path, text: &str) {
        std::io::Write::write_all(&mut fs::OpenOptions::new().append(true).create(true).open(path).unwrap(), text.as_bytes()).unwrap();
    }

    #[test]
    fn reading_only_what_was_added_gives_the_totals_of_reading_every_file_whole() {
        let root = std::env::temp_dir().join(format!("pm-usage-append-{}", std::process::id()));
        fs::remove_dir_all(&root).ok();
        fs::create_dir_all(&root).unwrap();
        let (a, b, kept) = (root.join("a.jsonl"), root.join("b.jsonl"), root.join("cache.json"));
        let of = |id: &str, output: u64| line(id, output, "sdc-1-fix", "claude-sonnet-5-5");
        let mut cache = Cache::load(Some(kept.clone()));
        append(&a, &format!("{}\n", of("m1", 20)));
        same_as_whole_files(&root, &mut cache, "one line");
        // A line half written: counted as the whole-file read counted it, and read properly once finished.
        let next = of("m2", 30);
        append(&a, &next[..next.len() / 2]);
        same_as_whole_files(&root, &mut cache, "half a line");
        append(&a, &next[next.len() / 2..]);
        same_as_whole_files(&root, &mut cache, "a whole line with no newline yet");
        append(&a, &format!("\r\n{}\nbroken \"usage\" \"assistant\"\n\n", of("m1", 90)));
        append(&b, &format!("{}\n{}\n", of("m1", 500), of("m3", 7)));
        same_as_whole_files(&root, &mut cache, "appends, a repeated message, a bad line, a second file");
        // A restart reads the kept cache.
        cache.save();
        let mut cache = Cache::load(Some(kept.clone()));
        assert_eq!(cache.files.len(), 2);
        assert!(!cache.changed);
        same_as_whole_files(&root, &mut cache, "after a restart");
        assert!(!cache.changed, "unchanged files are not read again");
        append(&a, &format!("{}\n", of("m4", 1)));
        same_as_whole_files(&root, &mut cache, "an append after a restart");
        // Truncated, written again longer, written again the same size, and replaced by another file.
        fs::write(&a, format!("{}\n", of("m5", 2))).unwrap();
        same_as_whole_files(&root, &mut cache, "truncated");
        fs::write(&a, format!("{}\n{}\n", of("m6", 3), of("m7", 4))).unwrap();
        same_as_whole_files(&root, &mut cache, "written again, longer");
        std::thread::sleep(Duration::from_millis(20));
        fs::write(&a, format!("{}\n{}\n", of("m8", 5), of("m9", 6))).unwrap();
        same_as_whole_files(&root, &mut cache, "written again, same size");
        fs::write(root.join("new"), format!("{}\n{}\n{}\n", of("m10", 7), of("m11", 8), of("m12", 9))).unwrap();
        fs::rename(root.join("new"), &a).unwrap();
        same_as_whole_files(&root, &mut cache, "replaced");
        // Not text: the whole file is left out, and read again once it is.
        std::io::Write::write_all(&mut fs::OpenOptions::new().append(true).open(&a).unwrap(), b"\xff\xfe\n").unwrap();
        same_as_whole_files(&root, &mut cache, "not text");
        append(&a, &format!("{}\n", of("m13", 1)));
        same_as_whole_files(&root, &mut cache, "still not text");
        fs::write(&a, format!("{}\n", of("m14", 1))).unwrap();
        same_as_whole_files(&root, &mut cache, "text again");
        fs::remove_file(&b).unwrap();
        same_as_whole_files(&root, &mut cache, "a file deleted");
        fs::remove_dir_all(&root).ok();
    }

    #[test]
    fn only_the_days_from_the_first_that_changed_are_sent() {
        let row = |day: &str, output: u64| json!({ "day": day, "output_tokens": output });
        let sent = [row("2026-12-01", 1), row("2026-12-02", 2), row("2026-12-03", 3)];
        assert_eq!(first_changed(&sent, &sent, "2026-12-01"), None);
        // A day that left the window is not a change.
        assert_eq!(first_changed(&sent, &sent[1..], "2026-12-02"), None);
        assert_eq!(first_changed(&sent, &[row("2026-12-01", 1), row("2026-12-02", 9), row("2026-12-03", 3)], "2026-12-01"), Some("2026-12-02"));
        // A row that is gone, or new, counts.
        assert_eq!(first_changed(&sent, &sent[..2], "2026-12-01"), Some("2026-12-03"));
        assert_eq!(first_changed(&sent[..2], &sent, "2026-12-01"), Some("2026-12-03"));
    }

}
