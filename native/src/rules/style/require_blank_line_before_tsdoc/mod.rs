//! Requires a blank line above the TSDoc block of a declaration — a type, interface, enum,
//! function, class, variable or default export — and fixes it by adding one.
//!
//! Stacked declarations whose docs touch the code above read as one block; the blank line is
//! what lets the eye take each declaration with its comment as a unit. The block is exempt at the
//! top of a file, right after an opening `{` (a function body, a namespace) or a `case x:` label,
//! where nothing sits above it to run into, and when it shares a line with the code before it.
//! Class members are not declarations in this sense: they are checked by the member rules.
//!
//! The doc of an exported declaration sits above `export`, so the gap is measured from there.

use oxc_ast::ast::{Declaration, ExportDefaultDeclarationKind, Program, Statement};
use oxc_ast_visit::{walk, Visit};

use crate::fix::Fix;
use crate::rules::report_with_fix;
use crate::rules::style::comment_before;
use crate::rules::support::bases::Bases;
use crate::{Diagnostic, Source};

/// The id this rule reports under; the registry keys its severity by it.
pub const RULE: &str = "carburetor/require-blank-line-before-tsdoc";

/// What one declaration statement is: where its doc-bearing node starts, what to call it in the
/// message, and its name when it has a plain one.
struct Subject {
    start: u32,
    kind: &'static str,
    name: Option<String>,
}

/// The bound name of a variable declaration's first declarator, when it is a plain identifier.
fn variable_name(variable: &oxc_ast::ast::VariableDeclaration<'_>) -> Option<String> {
    match &variable.declarations.first()?.id {
        oxc_ast::ast::BindingPattern::BindingIdentifier(identifier) => {
            Some(String::from(identifier.name.as_str()))
        }
        _ => None,
    }
}

/// The subject of a declaration, when it is one the rule covers; `start` is where its doc sits.
fn of_declaration(declaration: &Declaration<'_>, start: u32) -> Option<Subject> {
    let (kind, name) = match declaration {
        Declaration::VariableDeclaration(variable) => ("variable", variable_name(variable)),
        Declaration::FunctionDeclaration(function) => (
            "function",
            function
                .id
                .as_ref()
                .map(|id| String::from(id.name.as_str())),
        ),
        Declaration::ClassDeclaration(class) => (
            "class",
            class.id.as_ref().map(|id| String::from(id.name.as_str())),
        ),
        Declaration::TSTypeAliasDeclaration(alias) => {
            ("type", Some(String::from(alias.id.name.as_str())))
        }
        Declaration::TSInterfaceDeclaration(interface) => {
            ("interface", Some(String::from(interface.id.name.as_str())))
        }
        Declaration::TSEnumDeclaration(enumeration) => {
            ("enum", Some(String::from(enumeration.id.name.as_str())))
        }
        _ => return None,
    };

    Some(Subject { start, kind, name })
}

/// The subject of a statement, when it declares something the rule covers.
fn of_statement(statement: &Statement<'_>) -> Option<Subject> {
    match statement {
        Statement::ExportDeclaration(export) => {
            of_declaration(&export.declaration, export.span.start)
        }
        Statement::ExportDefaultDeclaration(export) => {
            let (kind, name) = match &export.declaration {
                ExportDefaultDeclarationKind::FunctionDeclaration(function) => (
                    "function",
                    function
                        .id
                        .as_ref()
                        .map(|id| String::from(id.name.as_str())),
                ),
                ExportDefaultDeclarationKind::ClassDeclaration(class) => (
                    "class",
                    class.id.as_ref().map(|id| String::from(id.name.as_str())),
                ),
                ExportDefaultDeclarationKind::TSInterfaceDeclaration(interface) => {
                    ("interface", Some(String::from(interface.id.name.as_str())))
                }
                _ => ("default export", None),
            };

            Some(Subject {
                start: export.span.start,
                kind,
                name,
            })
        }
        Statement::VariableDeclaration(variable) => Some(Subject {
            start: variable.span.start,
            kind: "variable",
            name: variable_name(variable),
        }),
        Statement::FunctionDeclaration(function) => Some(Subject {
            start: function.span.start,
            kind: "function",
            name: function
                .id
                .as_ref()
                .map(|id| String::from(id.name.as_str())),
        }),
        Statement::ClassDeclaration(class) => Some(Subject {
            start: class.span.start,
            kind: "class",
            name: class.id.as_ref().map(|id| String::from(id.name.as_str())),
        }),
        Statement::TSTypeAliasDeclaration(alias) => Some(Subject {
            start: alias.span.start,
            kind: "type",
            name: Some(String::from(alias.id.name.as_str())),
        }),
        Statement::TSInterfaceDeclaration(interface) => Some(Subject {
            start: interface.span.start,
            kind: "interface",
            name: Some(String::from(interface.id.name.as_str())),
        }),
        Statement::TSEnumDeclaration(enumeration) => Some(Subject {
            start: enumeration.span.start,
            kind: "enum",
            name: Some(String::from(enumeration.id.name.as_str())),
        }),
        _ => None,
    }
}

/// Whether the whitespace gap between the code above a comment and the comment holds an empty
/// line. The first segment is the rest of the code's own line and the last is the comment's
/// indentation, so only the segments between them can be empty lines; `trim` takes a carriage
/// return and spaces alike.
fn has_blank_line(gap: &str) -> bool {
    let segments: Vec<&str> = gap.split('\n').collect();

    segments.len() > 2
        && segments[1..segments.len() - 1]
            .iter()
            .any(|segment| segment.trim().is_empty())
}

struct Check<'s, 'a> {
    source: &'s Source<'s>,
    program: &'a Program<'a>,
    diagnostics: Vec<Diagnostic>,
}

impl Check<'_, '_> {
    /// Reports when the TSDoc block above `subject` has code right above it, with no empty line.
    fn check(&mut self, subject: Subject) {
        let text = self.source.text;
        let Some(comment) = comment_before(self.program, text, subject.start) else {
            return;
        };

        let raw = &text[comment.span.start as usize..comment.span.end as usize];
        if comment.is_line() || !raw.starts_with("/**") || raw.starts_with("/**/") {
            return;
        }

        let before = &text[..comment.span.start as usize];
        let code = before.trim_end();

        // The top of the file, an opening brace and a case label have nothing above to separate
        // from. A brace or colon that ends a comment is not one: that comment is code above.
        let ends_a_comment = self
            .program
            .comments
            .partition_point(|other| (other.span.start as usize) < code.len())
            .checked_sub(1)
            .and_then(|index| self.program.comments.get(index))
            .is_some_and(|other| other.span.end as usize >= code.len());

        if code.is_empty() || (!ends_a_comment && (code.ends_with('{') || code.ends_with(':'))) {
            return;
        }

        let gap = &before[code.len()..];

        // On the code's own line, the comment is not a block of its own.
        if !gap.contains('\n') || has_blank_line(gap) {
            return;
        }

        let newline = if gap.contains("\r\n") { "\r\n" } else { "\n" };
        // The comment's own line starts after the gap's last newline; the blank line goes there.
        let line_start = (code.len() + gap.rfind('\n').map_or(0, |index| index + 1)) as u32;
        let fix = Fix {
            start: line_start,
            end: line_start,
            text: newline.to_string(),
        };

        self.diagnostics.push(report_with_fix(
            self.source,
            comment.span.start,
            RULE,
            format!(
                "Put a blank line before the TSDoc comment of '{}'.",
                subject.name.unwrap_or_else(|| String::from(subject.kind))
            ),
            Some(fix),
        ));
    }
}

impl<'a> Visit<'a> for Check<'_, 'a> {
    fn visit_statement(&mut self, statement: &Statement<'a>) {
        if let Some(subject) = of_statement(statement) {
            self.check(subject);
        }

        walk::walk_statement(self, statement);
    }
}

/// Runs the rule over one parsed file.
pub fn check(program: &Program<'_>, source: &Source, _bases: &Bases) -> Vec<Diagnostic> {
    let mut check = Check {
        source,
        program,
        diagnostics: Vec::new(),
    };

    check.visit_program(program);

    check.diagnostics
}

#[cfg(test)]
mod tests;
