//! A date for naming conflict copies of notes written in pm (see pm_notes.rs).

use std::time::UNIX_EPOCH;

/// Today's date in UTC, "2026-12-09" (names conflict copies of notes).
pub fn today() -> String {
    let now = std::time::SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |time| time.as_secs());
    chrono_free_iso(now)[..10].to_string()
}

/// "2026-01-02T03:04:05Z" from seconds since 1970, without a date library.
fn chrono_free_iso(seconds: u64) -> String {
    let days = (seconds / 86_400) as i64;
    let rest = seconds % 86_400;
    // Civil date from days since 1970 (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let year = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = if month <= 2 { year + 1 } else { year };
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest % 3600 / 60, rest % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_are_written_as_iso() {
        assert_eq!(chrono_free_iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(chrono_free_iso(1_767_323_045), "2026-01-02T03:04:05Z");
        assert_eq!(chrono_free_iso(951_782_400), "2000-02-29T00:00:00Z");
    }
}
