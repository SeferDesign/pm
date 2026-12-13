//! Times as the reader writes them: "3 minutes ago", and the terminal's language (`LC_ALL`, `LC_TIME`, `LANG`) for the server.

/// The terminal's locale as "en_AU", from the first of `LC_ALL`, `LC_TIME` and `LANG` that is set.
fn locale_name() -> String {
    ["LC_ALL", "LC_TIME", "LANG"].iter().filter_map(|name| std::env::var(name).ok()).find(|value| !value.is_empty())
        .map(|value| value.split(['.', '@']).next().unwrap_or("").to_string()).unwrap_or_default()
}

/// "en-AU", for the Accept-Language header: pm's server words times the way the terminal's language does.
pub fn accept_language() -> Option<String> {
    let name = locale_name();
    (!name.is_empty() && name != "C" && name != "POSIX").then(|| name.replace('_', "-"))
}

/// Seconds since 1970 of an ISO time such as "2026-12-10T03:50:41.000Z" (read as UTC), or None.
pub fn epoch_of(iso: &str) -> Option<i64> {
    let number = |range: std::ops::Range<usize>| iso.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (number(0..4)?, number(5..7)?, number(8..10)?);
    let (hour, minute, second) = (number(11..13).unwrap_or(0), number(14..16).unwrap_or(0), number(17..19).unwrap_or(0));
    let date = chrono::NaiveDate::from_ymd_opt(i32::try_from(year).ok()?, u32::try_from(month).ok()?, u32::try_from(day).ok()?)?;
    Some((i64::from(chrono::Datelike::num_days_from_ce(&date)) - 719_163) * 86_400 + hour * 3_600 + minute * 60 + second)
}

/// "3 minutes ago" for an ISO time, which needs no time zone, so it reads the same wherever you are.
pub fn ago(iso: &str) -> String {
    let Some(then) = epoch_of(iso) else { return iso.to_string() };
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() as i64).unwrap_or(then);
    ago_between(then, now)
}

pub fn ago_between(then: i64, now: i64) -> String {
    let seconds = now - then;
    if seconds < 45 {
        return "just now".into();
    }
    let (count, unit) = [(31_536_000, "year"), (2_592_000, "month"), (604_800, "week"), (86_400, "day"), (3_600, "hour"), (60, "minute")]
        .into_iter().find(|(length, _)| seconds >= *length).map(|(length, unit)| ((seconds + length / 2) / length, unit)).unwrap_or((1, "minute"));
    format!("{count} {unit}{} ago", if count == 1 { "" } else { "s" })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_timestamp_becomes_how_long_ago_it_was() {
        assert_eq!(epoch_of("1970-01-02T00:00:00Z"), Some(86_400));
        assert_eq!(epoch_of("2026-12-10T03:50:41.000Z"), Some(1_796_874_641));
        assert_eq!(ago_between(1_000, 1_030), "just now");
        assert_eq!(ago_between(0, 180), "3 minutes ago");
        assert_eq!(ago_between(0, 3_600 * 49), "2 days ago");
        assert_eq!(ago_between(0, 90), "2 minutes ago");
    }
}
