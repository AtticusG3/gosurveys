/// One logical WITS record parsed from a single line (before frame assembly).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedWitsLine {
    pub record_id: String,
    pub value: String,
}

/// Parse a WITS text line into record id (4 chars) and payload value.
/// Shared with the async client and `cargo bench` for optimisation tracking.
pub fn parse_wits_line(line: &str) -> Option<ParsedWitsLine> {
    let trimmed = line.trim_matches(&['\r', '\n'][..]).trim();
    if trimmed.is_empty() || trimmed == "&&" || trimmed == "!!" || trimmed.len() < 5 {
        return None;
    }
    Some(ParsedWitsLine {
        record_id: trimmed[0..4].to_string(),
        value: trimmed[4..].to_string(),
    })
}
