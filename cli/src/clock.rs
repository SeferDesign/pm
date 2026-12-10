//! Times of day the way the reader writes them: "8:50 PM" or "8:50 pm" on a 12-hour clock, "20:50" on a 24-hour one.
//! The clock comes from `PM_CLOCK` (`12` or `24`), else from the language of the terminal (`LC_ALL`, `LC_TIME`, `LANG`).

use std::sync::OnceLock;

#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Style {
    /// "8:50 PM", the United States and most of the English-speaking world's habit.
    Upper12,
    /// "8:50 pm", as Australia, New Zealand and India write it.
    Lower12,
    Hours24,
}

/// The terminal's locale as "en_AU", from the first of `LC_ALL`, `LC_TIME` and `LANG` that is set.
fn locale_name() -> String {
    ["LC_ALL", "LC_TIME", "LANG"].iter().filter_map(|name| std::env::var(name).ok()).find(|value| !value.is_empty())
        .map(|value| value.split(['.', '@']).next().unwrap_or("").to_string()).unwrap_or_default()
}

/// The style for a locale name such as "en_AU" ("C" and "POSIX" and anything unknown count as en_US).
pub fn style_for(clock: Option<&str>, locale: &str) -> Style {
    match clock {
        Some("12") => return Style::Upper12,
        Some("24") => return Style::Hours24,
        _ => {}
    }
    let locale = locale.replace('-', "_");
    match locale.as_str() {
        "" | "C" | "POSIX" => Style::Upper12,
        "en_AU" | "en_NZ" | "en_IN" | "en_IE" => Style::Lower12,
        "en_US" | "en_CA" | "en_PH" | "es_US" | "es_MX" | "ko_KR" | "ar_SA" | "ar_EG" | "hi_IN" => Style::Upper12,
        _ => Style::Hours24,
    }
}

fn style() -> Style {
    static STYLE: OnceLock<Style> = OnceLock::new();
    *STYLE.get_or_init(|| style_for(std::env::var("PM_CLOCK").ok().as_deref(), &locale_name()))
}

/// "en-AU", for the Accept-Language header: pm's server words times the way the terminal's language does.
pub fn accept_language() -> Option<String> {
    let name = locale_name();
    (!name.is_empty() && name != "C" && name != "POSIX").then(|| name.replace('_', "-"))
}

/// "8:50 PM" (or "20:50") for "20:50" or "2026-12-09T20:50"; anything else comes back as it was.
pub fn label(text: &str) -> String {
    label_in(text, style())
}

pub fn label_in(text: &str, style: Style) -> String {
    let time = if text.len() > 5 { text.get(11..16) } else { Some(text) };
    let parsed = time.and_then(|time| time.split_once(':')).and_then(|(hours, minutes)| Some((hours.parse::<u32>().ok()?, minutes.parse::<u32>().ok()?)));
    let Some((hours, minutes)) = parsed.filter(|(hours, minutes)| *hours < 24 && *minutes < 60) else { return text.to_string() };
    if style == Style::Hours24 {
        return format!("{hours:02}:{minutes:02}");
    }
    let marker = match (style, hours < 12) {
        (Style::Upper12, true) => "AM",
        (Style::Upper12, false) => "PM",
        (_, true) => "am",
        (_, false) => "pm",
    };
    let hour = (hours + 11) % 12 + 1;
    if minutes == 0 { format!("{hour} {marker}") } else { format!("{hour}:{minutes:02} {marker}") }
}

/// Times of day inside a sentence the server (or the AI) wrote, such as "it's already 21:47", in the reader's own format. Times
/// already written with am or pm, dates and times with seconds are left alone.
pub fn localize(text: &str) -> String {
    localize_in(text, style())
}

pub fn localize_in(text: &str, style: Style) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::with_capacity(text.len());
    let mut i = 0;
    while i < chars.len() {
        let digit = |index: usize| chars.get(index).is_some_and(char::is_ascii_digit);
        let before_ok = i == 0 || !(chars[i - 1].is_ascii_digit() || matches!(chars[i - 1], ':' | '.' | 'T' | '-'));
        if before_ok && digit(i) {
            let hour_len = if digit(i + 1) { 2 } else { 1 };
            let colon = i + hour_len;
            if chars.get(colon) == Some(&':') && digit(colon + 1) && digit(colon + 2) && !digit(colon + 3) && chars.get(colon + 3) != Some(&':') {
                let hours: u32 = chars[i..colon].iter().collect::<String>().parse().unwrap_or(99);
                let minutes: u32 = chars[colon + 1..colon + 3].iter().collect::<String>().parse().unwrap_or(99);
                let mut rest = colon + 3;
                if chars.get(rest) == Some(&' ') {
                    rest += 1;
                }
                let marker = chars.get(rest).is_some_and(|c| matches!(c.to_ascii_lowercase(), 'a' | 'p'))
                    && (chars.get(rest + 1).is_some_and(|c| c.eq_ignore_ascii_case(&'m')) || (chars.get(rest + 1) == Some(&'.') && chars.get(rest + 2).is_some_and(|c| c.eq_ignore_ascii_case(&'m'))));
                if hours < 24 && minutes < 60 && !marker {
                    out.push_str(&label_in(&format!("{hours:02}:{minutes:02}"), style));
                    i = colon + 3;
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// Seconds since 1970 of an ISO time such as "2026-12-10T03:50:41.000Z" (read as UTC), or None.
pub fn epoch_of(iso: &str) -> Option<i64> {
    let number = |range: std::ops::Range<usize>| iso.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (number(0..4)?, number(5..7)?, number(8..10)?);
    let (hour, minute, second) = (number(11..13).unwrap_or(0), number(14..16).unwrap_or(0), number(17..19).unwrap_or(0));
    // Days from the civil calendar (Howard Hinnant's algorithm).
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let year_of_era = year - era * 400;
    let day_of_year = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    Some((era * 146_097 + day_of_era - 719_468) * 86_400 + hour * 3_600 + minute * 60 + second)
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
    fn times_follow_the_clock_the_reader_uses() {
        assert_eq!(label_in("2026-12-09T20:50", Style::Lower12), "8:50 pm");
        assert_eq!(label_in("20:50", Style::Upper12), "8:50 PM");
        assert_eq!(label_in("09:00", Style::Upper12), "9 AM");
        assert_eq!(label_in("00:15", Style::Upper12), "12:15 AM");
        assert_eq!(label_in("20:50", Style::Hours24), "20:50");
        assert_eq!(label_in("later", Style::Upper12), "later");
        assert_eq!(style_for(None, "en_AU"), Style::Lower12);
        assert_eq!(style_for(None, "en_GB"), Style::Hours24);
        assert_eq!(style_for(None, "en_US"), Style::Upper12);
        assert_eq!(style_for(Some("24"), "en_US"), Style::Hours24);
    }

    #[test]
    fn times_in_sentences_follow_the_clock_once_and_dates_are_left_alone() {
        assert_eq!(localize_in("It's already 21:47, free until 23:00.", Style::Upper12), "It's already 9:47 PM, free until 11 PM.");
        assert_eq!(localize_in("It's already 9:47 PM, free until 11 pm.", Style::Upper12), "It's already 9:47 PM, free until 11 pm.");
        assert_eq!(localize_in("Free 8:30 to 16:30", Style::Hours24), "Free 08:30 to 16:30");
        assert_eq!(localize_in("Planned 2026-12-09T09:30, 10:15:30, ratio 3:1", Style::Upper12), "Planned 2026-12-09T09:30, 10:15:30, ratio 3:1");
    }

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
