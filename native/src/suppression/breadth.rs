//! `--check-suppressions`: the policy for code whose findings must not be switched off wholesale.
//!
//! A directive covers one line, names its rules and says why after ` -- `. The comments are the
//! parser's, so text in a string, a template, a regular expression or between JSX tags is not one.
//! Nothing silences these findings: they are about the directives themselves.

use std::fs;
use std::path::{Path, PathBuf};

use oxc_allocator::Allocator;
use oxc_parser::Parser;
use oxc_span::SourceType;

use crate::rules::LineTable;
use crate::walk::collect_files;
use crate::{Diagnostic, Severity};

use super::directive::{self, Scope};

/// The id the findings report under. Not a registry rule: no config turns it on or off.
const RULE: &str = "carburetor/broad-suppression";

/// Checks every source file under `paths`. A run that finds no file is an error, not a pass.
pub fn check(paths: &[PathBuf], ignores: &[String]) -> Result<Vec<Diagnostic>, String> {
    let files = collect_files(paths, ignores, None)?;

    if files.is_empty() {
        return Err("no source files found".to_string());
    }

    let mut diagnostics = Vec::new();

    for path in &files {
        let text = fs::read_to_string(path)
            .map_err(|error| format!("could not read {}: {error}", path.display()))?;

        diagnostics.extend(check_text(path, &text));
    }

    Ok(diagnostics)
}

/// The findings of one file. A file that does not parse is one: its comments were not all read.
fn check_text(path: &Path, text: &str) -> Vec<Diagnostic> {
    let allocator = Allocator::default();
    let source_type = SourceType::from_path(path).unwrap_or_default();
    let parsed = Parser::new(&allocator, text, source_type).parse();
    let lines = LineTable::new(text);
    let finding = |line: usize, column: usize, message: &str| Diagnostic {
        file: path.to_string_lossy().replace('\\', "/"),
        line,
        column,
        rule: RULE.to_string(),
        message: message.to_string(),
        severity: Severity::Error,
        fix: None,
        scope: None,
    };

    if !parsed.diagnostics.is_empty() {
        return vec![finding(
            1,
            1,
            "does not parse, so its comments were not read",
        )];
    }

    let mut diagnostics = Vec::new();

    for comment in &parsed.program.comments {
        let span = comment.content_span();
        let content = &text[span];
        let Some(problem) = problem_of(content) else {
            continue;
        };
        // Where the keyword is, which is below the opening of a block comment that starts with it.
        let keyword = span.start + (content.len() - content.trim_start().len()) as u32;
        let (line, column) = lines.locate(text, keyword);

        diagnostics.push(finding(line, column, problem));
    }

    diagnostics
}

/// What is wrong with the directive a comment is, if it is one.
fn problem_of(content: &str) -> Option<&'static str> {
    let found = directive::parse(content)?;

    if found.scope == Scope::WholeFile {
        Some("covers the whole file; use a -next-line directive")
    } else if found.rules.is_empty() {
        Some("silences every rule; name the rule")
    } else if found.reason.is_empty() {
        Some("gives no reason; add one after \" -- \"")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// `line: problem` of every finding in a TSX source.
    fn problems(text: &str) -> Vec<String> {
        check_text(Path::new("fixture.tsx"), text)
            .iter()
            .map(|found| format!("{}: {}", found.line, found.message))
            .collect()
    }

    /// The same for a source that must report exactly once, on its first line.
    fn only(text: &str) -> String {
        let found = problems(text);

        assert_eq!(found.len(), 1, "{text:?} reported {found:?}");

        found[0].clone()
    }

    #[test]
    fn a_narrow_explained_directive_is_accepted() {
        for text in [
            "// oxlint-disable-next-line react/refs -- Not a UI ref.\nx();",
            "// carburetor-disable-next-line a, b -- One-shot read.\nx();",
            "call(); // eslint-disable-line no-console -- The one place that prints.",
            "/* oxlint-disable-next-line react/refs -- Not a UI ref. */\nx();",
            "// oxlint-disable-next-line react/refs -- 'Quoted' and \"quoted\" words.\nx();",
            "// see carburetor-disable in the docs\nx();",
            "// oxlint-disabled is not a directive\nx();",
            // No linter reads a keyword behind the stars of a documentation comment.
            "/**\n * oxlint-disable\n */\nx();",
            "// oxlint-enable react/refs\nx();",
        ] {
            assert_eq!(problems(text), Vec::<String>::new(), "{text:?}");
        }
    }

    #[test]
    fn a_broad_or_unexplained_directive_is_reported() {
        for (text, problem) in [
            (
                "// carburetor-disable a -- Reason.",
                "covers the whole file",
            ),
            ("/* oxlint-disable */", "covers the whole file"),
            ("// oxlint-disable-next-line", "silences every rule"),
            (
                "// oxlint-disable-next-line -- Reason.",
                "silences every rule",
            ),
            ("/* eslint-disable-line */", "silences every rule"),
            ("// oxlint-disable-next-line react/refs", "gives no reason"),
            (
                "// oxlint-disable-next-line react/refs --",
                "gives no reason",
            ),
            (
                "/* oxlint-disable-next-line react/refs -- */",
                "gives no reason",
            ),
            ("/* note */ /* oxlint-disable */", "covers the whole file"),
        ] {
            assert!(only(text).contains(problem), "{text:?}");
        }
    }

    #[test]
    fn only_the_parsers_comments_are_read() {
        for text in [
            "const name = \"// oxlint-disable\";",
            "const example = `\n    // oxlint-disable\n`;",
            "const pattern = /\\/\\/ oxlint-disable/;",
            "const view = <span>// oxlint-disable</span>;",
            "const view = <span>/* oxlint-disable */</span>;",
        ] {
            assert_eq!(problems(text), Vec::<String>::new(), "{text:?}");
        }
    }

    #[test]
    fn text_and_literals_before_a_directive_do_not_hide_it() {
        for text in [
            "const view = <span>https://example.org {/* oxlint-disable */}</span>;",
            "const view = <p>Don't</p>; /* oxlint-disable */",
            "if (on) /\"/.test(text); /* oxlint-disable */ const s = \"x\";",
            "while (on) /`/.test(text); /* oxlint-disable */",
            "const quote = /\"/; /* oxlint-disable */ const s = \"x\";",
            "const a = `x ${/* oxlint-disable */ y} z`;",
        ] {
            assert!(only(text).contains("covers the whole file"), "{text:?}");
        }
    }

    #[test]
    fn a_finding_names_the_line_of_its_directive() {
        let whole = "covers the whole file; use a -next-line directive";

        assert_eq!(
            problems("one();\r\n// oxlint-disable a\ntwo();\n/*\n    oxlint-disable\n*/"),
            [format!("2: {whole}"), format!("5: {whole}")]
        );
    }

    #[test]
    fn a_file_that_does_not_parse_is_a_finding() {
        assert!(only("const a = `open\n").contains("does not parse"));
    }
}
