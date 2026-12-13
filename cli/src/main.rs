//! `pm`: every client project and task in one place, from the terminal. It talks to the pm API (the local Docker stack
//! by default) and starts work on this Mac. Run `pm --help`, or see docs/cli.md.

mod accounts_cmd;
mod agent;
mod api;
mod args;
mod capacity_cmd;
mod clock;
mod config;
#[cfg(test)]
mod contract_tests;
mod dispatch;
mod launch;
mod login;
#[cfg(test)]
mod main_tests;
mod notes_cmd;
mod notify_cmd;
mod oauth;
mod out;
mod plan_cmd;
mod pm_notes;
mod project_cmd;
mod render;
mod tasks_cmd;
mod usage;

// The command modules reach these through `use super::*`, as do dispatch.rs and the tests.

use anyhow::{Context, Result};
use clap::{Args, Parser, Subcommand};
use serde_json::{Value, json};

use crate::accounts_cmd::*;
use crate::api::{Api, encode, query};
use crate::args::*;
use crate::capacity_cmd::*;
use crate::config::Config;
use crate::launch::Action;
use crate::login::*;
use crate::notes_cmd::*;
use crate::notify_cmd::*;
use crate::out::{Out, coded};
use crate::plan_cmd::*;
use crate::project_cmd::*;
use crate::render::*;
use crate::tasks_cmd::*;
use crate::dispatch::{project_id, run};

fn main() {
    let json_requested = std::env::args().any(|argument| argument == "--json");
    let cli = match Cli::try_parse() {
        Ok(cli) => cli,
        Err(error) if json_requested && error.use_stderr() => {
            println!("{}", out::usage_failure(&error.to_string()));
            std::process::exit(2);
        }
        Err(error) => error.exit(),
    };
    let out = Out { json: cli.json };
    let result = run(cli.command, &out);
    // On stderr and only at a terminal, so a script or `pm agent`'s log never has it in the way of what it reads.
    if let Some(notice) = api::update_notice().filter(|_| std::io::IsTerminal::is_terminal(&std::io::stderr())) {
        eprintln!("{notice}");
    }
    if let Err(error) = result {
        if out.json {
            println!("{}", out::failure(&error));
        } else {
            eprintln!("pm: {error:#}");
        }
        std::process::exit(1);
    }
}
