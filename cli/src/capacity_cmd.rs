//! Days and weeks that hold more planned work than the working day does: the warning under `pm today`, `pm upcoming` and `pm plan`, and
//! `pm capacity`, which lists them and (with --fix) pushes the lowest-ranked work to the next day with room.

use super::*;

/// The overbooked days and weeks from `from` to `to`, as the API reports them. A server that does not know the question (older than the
/// CLI) says nothing, so the commands that only add a warning to their answer are never broken by it.
pub(crate) fn capacity_warnings(api: &Api, from: &str, to: &str) -> Vec<Value> {
    api.get(&format!("/capacity?from={from}&to={to}")).ok().and_then(|report| report["warnings"].as_array().cloned()).unwrap_or_default()
}

/// The warnings as lines: what is over, and what `pm capacity --fix` would do about it.
pub(crate) fn capacity_text(warnings: &[Value]) -> String {
    let mut lines: Vec<String> = warnings
        .iter()
        .map(|warning| format!("! {} {}", str_of(warning, "message"), str_of(warning, "suggestion")).trim_end().to_string())
        .collect();
    if warnings.iter().any(|warning| warning["moves"].as_array().is_some_and(|moves| !moves.is_empty())) {
        lines.push("  `pm capacity --fix` pushes the lowest-ranked work to the next day with room.".to_string());
    }
    lines.join("\n")
}

/// `pm capacity`: the warnings for today and the next four weeks. With --fix, pushes work off each overbooked day (or week) and says what moved.
pub(crate) fn capacity(api: &Api, fix: bool, out: &Out) -> Result<()> {
    let now = today();
    let to = day_number(&now).map(|number| day_string(number + 27)).unwrap_or_else(|| now.clone());
    let warnings = capacity_warnings(api, &now, &to);
    if warnings.is_empty() {
        out.done("Nothing is overbooked: every day and week holds what is planned in it.", json!({ "warnings": [], "moved": [] }));
        return Ok(());
    }
    if !fix {
        out.done(capacity_text(&warnings), json!({ "warnings": warnings }));
        return Ok(());
    }
    let mut moved = Vec::new();
    let mut lines = Vec::new();
    for warning in &warnings {
        let body = if str_of(warning, "kind") == "week" { json!({ "week": str_of(warning, "day") }) } else { json!({ "day": str_of(warning, "day") }) };
        let result = api.post("/capacity/relieve", &body)?;
        lines.push(format!("{} {}", str_of(warning, "message"), str_of(&result, "message")));
        moved.extend(result["moved"].as_array().cloned().unwrap_or_default());
    }
    out.done(lines.join("\n"), json!({ "warnings": warnings, "moved": moved }));
    Ok(())
}
