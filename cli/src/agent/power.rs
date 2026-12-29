//! Whether this Mac is saving power (on battery, or in Low Power Mode), when the agent's chatter can slow down while nothing of pm's is
//! open. Asked of `pmset` at most once a minute; where there is none (Linux), never.

use std::process::Command;
use std::time::{Duration, Instant};

#[derive(Default)]
pub(super) struct Power(Option<(Instant, bool)>);

impl Power {
    pub(super) fn saving(&mut self) -> bool {
        match self.0 {
            Some((at, saving)) if at.elapsed() < Duration::from_secs(60) => saving,
            _ => {
                let saving = saving_from(&pmset(&["-g", "batt"]), &pmset(&["-g"]));
                self.0 = Some((Instant::now(), saving));
                saving
            }
        }
    }
}

fn pmset(args: &[&str]) -> String {
    Command::new("pmset").args(args).output().ok().map(|output| String::from_utf8_lossy(&output.stdout).into_owned()).unwrap_or_default()
}

/// From `pmset -g batt` and `pmset -g` (Low Power Mode is `lowpowermode 1`, or `powermode 1` on Macs with energy modes).
fn saving_from(battery: &str, settings: &str) -> bool {
    battery.contains("'Battery Power'") || settings.lines().any(|line| {
        let mut words = line.split_whitespace();
        matches!(words.next(), Some("lowpowermode" | "powermode")) && words.next() == Some("1")
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn power_is_saved_on_battery_or_in_low_power_mode() {
        assert!(saving_from("Now drawing from 'Battery Power'", ""));
        assert!(saving_from("Now drawing from 'AC Power'", " lowpowermode         1"));
        assert!(saving_from("", " powermode            1"));
        assert!(!saving_from("Now drawing from 'AC Power'", " powermode            0\n powermode            2"));
        assert!(!saving_from("", ""));
    }
}
