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
}
