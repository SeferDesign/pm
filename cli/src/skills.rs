//! The skills on this Mac (`/name` in a message to an agent), read from the folders Claude Code keeps them in and sent to pm, so
//! a message box in the web or Apple app can suggest them as you type. Only `pm agent` reads these files; the server never does.
//!
//! - your own: `~/.claude/skills/<name>/SKILL.md` and `~/.claude/commands/<name>.md`;
//! - a plugin's, named `plugin:name`: `skills/` and `commands/` in each installed plugin (`~/.claude/plugins/installed_plugins.json`).
//!
//! A repository's own `.claude/skills` are not read: the list is the Mac's, not a project's.

use std::fs;
use std::path::{Path, PathBuf};

use anyhow::Result;
use serde_json::{Value, json};

use crate::api::Api;

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Skill {
    pub name: String,
    pub description: String,
}

/// What a skill file's front matter says (the `---` block at the top): its name, its description, and whether people can call it.
fn front_matter(text: &str) -> (Option<String>, String, bool) {
    let mut lines = text.lines();
    if lines.next().map(str::trim) != Some("---") {
        return (None, String::new(), true);
    }
    let block: Vec<&str> = lines.take_while(|line| line.trim() != "---").collect();
    let (mut name, mut description, mut callable) = (None, String::new(), true);
    let mut index = 0;
    while index < block.len() {
        let line = block[index];
        index += 1;
        let Some((key, value)) = line.split_once(':').filter(|_| !line.starts_with([' ', '\t'])) else { continue };
        let value = value.trim();
        // A folded or literal block (`description: >`) is the indented lines under it.
        let value = if value.starts_with(['>', '|']) {
            let mut folded = Vec::new();
            while index < block.len() && (block[index].starts_with([' ', '\t']) || block[index].trim().is_empty()) {
                folded.push(block[index].trim());
                index += 1;
            }
            folded.join(" ")
        } else {
            value.to_string()
        };
        let value = value.trim().trim_matches(['"', '\'']).trim().to_string();
        match key.trim() {
            "name" => name = Some(value).filter(|name| !name.is_empty()),
            "description" => description = value,
            "user-invocable" => callable = value != "false",
            _ => {}
        }
    }
    (name, description, callable)
}

/// A name the API accepts: letters, digits, `.`, `_`, `-` and `:`.
fn usable(name: &str) -> bool {
    name.chars().next().is_some_and(|first| first.is_ascii_alphanumeric()) && name.chars().all(|c| c.is_ascii_alphanumeric() || "._-:".contains(c))
}

fn skill(name: &str, prefix: Option<&str>, file: &Path) -> Option<Skill> {
    let (named, description, callable) = front_matter(&fs::read_to_string(file).ok()?);
    let name = named.filter(|named| usable(named)).unwrap_or_else(|| name.to_string());
    // A plugin's skills are called `plugin:name`, whatever the file calls itself.
    let name = match prefix {
        Some(prefix) => format!("{prefix}:{}", name.rsplit(':').next().unwrap_or(&name)),
        None => name,
    };
    (callable && usable(&name)).then_some(Skill { name, description })
}

/// The skills (`<dir>/<name>/SKILL.md`) and commands (`<dir>/<name>.md`) under a plugin's or the user's `.claude` folder.
fn read_folder(root: &Path, prefix: Option<&str>) -> Vec<Skill> {
    let entries = |dir: &str| fs::read_dir(root.join(dir)).map(|read| read.filter_map(|entry| entry.ok().map(|entry| entry.path())).collect::<Vec<_>>()).unwrap_or_default();
    let mut found = Vec::new();
    for dir in entries("skills") {
        if let Some(name) = dir.file_name().and_then(|name| name.to_str()).filter(|name| !name.starts_with('.')) {
            found.extend(skill(name, prefix, &dir.join("SKILL.md")));
        }
    }
    for file in entries("commands") {
        let stem = file.file_stem().and_then(|stem| stem.to_str()).filter(|stem| !stem.starts_with('.'));
        if let (Some(stem), Some("md")) = (stem, file.extension().and_then(|ext| ext.to_str())) {
            found.extend(skill(stem, prefix, &file));
        }
    }
    found
}

/// The folders of the installed plugins, as (plugin name, folder).
fn plugin_folders(claude: &Path) -> Vec<(String, PathBuf)> {
    let Some(installed) = fs::read_to_string(claude.join("plugins/installed_plugins.json")).ok().and_then(|text| serde_json::from_str::<Value>(&text).ok()) else { return Vec::new() };
    installed["plugins"].as_object().into_iter().flatten().filter_map(|(key, installs)| {
        let path = installs.as_array()?.last()?.get("installPath")?.as_str()?;
        Some((key.split('@').next().unwrap_or(key).to_string(), PathBuf::from(path)))
    }).collect()
}

/// Every skill on this Mac, each name once (your own before a plugin's), in name order.
pub fn list(home: &Path) -> Vec<Skill> {
    let claude = home.join(".claude");
    let mut found = read_folder(&claude, None);
    for (plugin, folder) in plugin_folders(&claude) {
        found.extend(read_folder(&folder, Some(&plugin)));
    }
    let mut seen = std::collections::HashSet::new();
    found.retain(|skill| seen.insert(skill.name.clone()));
    found.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
    found
}

fn body(skills: &[Skill]) -> Value {
    json!({ "skills": skills.iter().map(|skill| json!({ "name": skill.name, "description": skill.description })).collect::<Vec<_>>() })
}

/// Sends the skills to pm when they differ from what was last sent (`last`). Returns how many there are.
pub fn sync(api: &Api, last: &mut Option<Value>) -> Result<usize> {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    let skills = list(&home);
    let sending = body(&skills);
    if last.as_ref() != Some(&sending) {
        api.put("/agent/skills", &sending)?;
        *last = Some(sending);
    }
    Ok(skills.len())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn write(path: &Path, text: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, text).unwrap();
    }

    #[test]
    fn front_matter_gives_a_name_a_description_and_whether_people_can_call_it() {
        let (name, description, callable) = front_matter("---\nname: simplify\ndescription: \"Review the changed code\"\n---\n# Body\nname: not this");
        assert_eq!((name.as_deref(), description.as_str(), callable), (Some("simplify"), "Review the changed code", true));
        let (_, folded, _) = front_matter("---\nname: a\ndescription: >\n  First line\n  second line\nother: 1\n---\n");
        assert_eq!(folded, "First line second line");
        assert!(!front_matter("---\nuser-invocable: false\n---\n").2);
        assert_eq!(front_matter("no front matter"), (None, String::new(), true));
    }

    #[test]
    fn skills_are_read_from_your_folder_and_the_installed_plugins() {
        let home = std::env::temp_dir().join(format!("pm-skills-{}", std::process::id()));
        let _ = fs::remove_dir_all(&home);
        write(&home.join(".claude/skills/pm/SKILL.md"), "---\nname: pm\ndescription: Talk to pm\n---\n");
        write(&home.join(".claude/skills/bare/SKILL.md"), "no front matter");
        write(&home.join(".claude/skills/hidden/SKILL.md"), "---\nuser-invocable: false\n---\n");
        write(&home.join(".claude/commands/ship.md"), "---\ndescription: Ship it\n---\n");
        write(&home.join(".claude/skills/stray-file"), "not a folder");
        let plugin = home.join(".claude/plugins/cache/market/figma/1.0");
        write(&plugin.join("skills/figma-use/SKILL.md"), "---\nname: figma-use\ndescription: Use Figma\n---\n");
        write(&plugin.join("skills/pm/SKILL.md"), "---\nname: pm\n---\n");
        write(&home.join(".claude/plugins/installed_plugins.json"), &format!(r#"{{"plugins":{{"figma@market":[{{"installPath":"{}"}}]}}}}"#, plugin.display()));
        let names: Vec<(String, String)> = list(&home).into_iter().map(|skill| (skill.name, skill.description)).collect();
        assert_eq!(names, vec![
            ("bare".to_string(), String::new()),
            ("figma:figma-use".to_string(), "Use Figma".to_string()),
            ("figma:pm".to_string(), String::new()),
            ("pm".to_string(), "Talk to pm".to_string()),
            ("ship".to_string(), "Ship it".to_string()),
        ]);
        let _ = fs::remove_dir_all(&home);
    }

    #[test]
    fn a_mac_without_skills_has_none() {
        assert!(list(Path::new("/nonexistent/pm-home")).is_empty());
        assert_eq!(body(&[]), json!({ "skills": [] }));
    }
}
