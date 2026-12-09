//! How results leave the program. With `--json` every command prints exactly one JSON object on stdout and never asks a
//! question; without it, people get plain text.
//!
//! Success is `{"ok": true, ...}`. Failure is `{"ok": false, "error": "...", "code": "..."}` with exit status 1. The
//! `code` is stable: `unauthorized`, `offline`, `invalid_input`, `not_found`, `conflict`, `launch_failed`, `usage`, or
//! plain `error`.

use std::fmt;

use serde_json::{Map, Value, json};

pub struct Out {
    pub json: bool,
}

impl Out {
    /// Prints `text` for people, or `{"ok": true, ...data}` for programs.
    pub fn done(&self, text: impl AsRef<str>, data: Value) {
        if self.json {
            println!("{}", success(data));
        } else if !text.as_ref().is_empty() {
            println!("{}", text.as_ref());
        }
    }

    /// A line only people read.
    pub fn say(&self, text: impl AsRef<str>) {
        if !self.json {
            println!("{}", text.as_ref());
        }
    }
}

pub fn success(data: Value) -> Value {
    let mut fields = Map::new();
    fields.insert("ok".into(), Value::Bool(true));
    match data {
        Value::Object(more) => fields.extend(more),
        Value::Null => {}
        other => {
            fields.insert("data".into(), other);
        }
    }
    Value::Object(fields)
}

pub fn failure(error: &anyhow::Error) -> Value {
    json!({ "ok": false, "error": format!("{error:#}"), "code": code_of(error) })
}

pub fn usage_failure(message: &str) -> Value {
    json!({ "ok": false, "error": message.trim(), "code": "usage" })
}

/// An error with a stable machine-readable code.
#[derive(Debug)]
pub struct Coded {
    pub code: &'static str,
    pub message: String,
}

impl fmt::Display for Coded {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str(&self.message)
    }
}

impl std::error::Error for Coded {}

pub fn coded(code: &'static str, message: impl Into<String>) -> anyhow::Error {
    anyhow::Error::new(Coded { code, message: message.into() })
}

/// The code of the first coded error in the chain, or "error".
pub fn code_of(error: &anyhow::Error) -> &'static str {
    error.chain().find_map(|cause| cause.downcast_ref::<Coded>()).map_or("error", |coded| coded.code)
}

#[cfg(test)]
mod tests {
    use anyhow::Context;

    use super::*;

    #[test]
    fn success_merges_objects_and_wraps_lists() {
        assert_eq!(success(json!({ "tasks": [1] })), json!({ "ok": true, "tasks": [1] }));
        assert_eq!(success(json!([1, 2])), json!({ "ok": true, "data": [1, 2] }));
        assert_eq!(success(Value::Null), json!({ "ok": true }));
    }

    #[test]
    fn failures_keep_their_code_under_context() {
        let wrapped = Err::<(), _>(coded("offline", "no network")).context("could not sync").unwrap_err();
        assert_eq!(failure(&wrapped), json!({ "ok": false, "error": "could not sync: no network", "code": "offline" }));
        assert_eq!(code_of(&anyhow::anyhow!("boom")), "error");
    }
}
