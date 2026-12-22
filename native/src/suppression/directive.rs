//! The grammar of a suppression directive, read once for what silences a finding and for the policy
//! about directives, so the two cannot disagree. It is oxlint's: the keyword opens the comment, a
//! list of rules follows, and ` -- ` ends the list.

/// Whose spelling a directive is written in.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Tool {
    Carburetor,
    Oxlint,
    Eslint,
}

/// Which lines a directive covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Scope {
    /// The line directly below the comment.
    NextLine,
    /// The comment's own line.
    Line,
    /// Every line of the file.
    WholeFile,
}

/// What one comment directs.
#[derive(Debug, PartialEq, Eq)]
pub struct Directive<'a> {
    pub tool: Tool,
    pub scope: Scope,
    /// The rule names as written; none means every rule.
    pub rules: Vec<&'a str>,
    /// What follows ` -- `, trimmed; empty when no reason is given.
    pub reason: &'a str,
}

const TOOLS: [(&str, Tool); 3] = [
    ("carburetor-disable", Tool::Carburetor),
    ("oxlint-disable", Tool::Oxlint),
    ("eslint-disable", Tool::Eslint),
];

const SCOPES: [(&str, Scope); 2] = [("-next-line", Scope::NextLine), ("-line", Scope::Line)];

/// The directive a comment is, if it is one, from its content without the comment markers. Prose
/// that mentions a keyword further in is not one, and neither is a word the keyword begins
/// (`oxlint-disabled`).
pub fn parse(content: &str) -> Option<Directive<'_>> {
    let content = content.trim();
    let (tool, rest) = TOOLS
        .iter()
        .find_map(|(keyword, tool)| content.strip_prefix(keyword).map(|rest| (*tool, rest)))?;
    let (scope, rest) = SCOPES
        .iter()
        .find_map(|(suffix, scope)| rest.strip_prefix(suffix).map(|rest| (*scope, rest)))
        .unwrap_or((Scope::WholeFile, rest));

    if !rest.is_empty() && !rest.starts_with(|c: char| c.is_whitespace() || c == ',') {
        return None;
    }

    let (rules, reason) = split_reason(rest);

    Some(Directive {
        tool,
        scope,
        rules: rules
            .split(|c: char| c.is_whitespace() || c == ',')
            .filter(|name| !name.is_empty())
            .collect(),
        reason: reason.trim(),
    })
}

/// The rule list and the reason, divided by a `--` with space before it and space or nothing after.
fn split_reason(rest: &str) -> (&str, &str) {
    for (index, _) in rest.match_indices("--") {
        let (rules, reason) = (&rest[..index], &rest[index + 2..]);

        if rules.ends_with(char::is_whitespace)
            && (reason.is_empty() || reason.starts_with(char::is_whitespace))
        {
            return (rules, reason);
        }
    }

    (rest, "")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(content: &str) -> (Tool, Scope, Vec<&str>, &str) {
        let found = parse(content).unwrap_or_else(|| panic!("{content:?} is a directive"));

        (found.tool, found.scope, found.rules, found.reason)
    }

    #[test]
    fn the_rule_list_ends_at_the_reason() {
        assert_eq!(
            read(" carburetor-disable-next-line a, b -- c is checked separately "),
            (
                Tool::Carburetor,
                Scope::NextLine,
                vec!["a", "b"],
                "c is checked separately"
            )
        );
        assert_eq!(
            read("oxlint-disable-line a --"),
            (Tool::Oxlint, Scope::Line, vec!["a"], "")
        );
        assert_eq!(
            read("eslint-disable -- every rule"),
            (Tool::Eslint, Scope::WholeFile, vec![], "every rule")
        );
    }

    #[test]
    fn a_comment_opens_with_its_keyword_or_is_prose() {
        for content in [
            " see carburetor-disable in the docs",
            "*\n * oxlint-disable\n ",
            " oxlint-disabled",
            " oxlint-enable a",
        ] {
            assert_eq!(parse(content), None, "{content:?}");
        }

        assert_eq!(
            read("\n    oxlint-disable\n"),
            (Tool::Oxlint, Scope::WholeFile, vec![], "")
        );
    }
}
