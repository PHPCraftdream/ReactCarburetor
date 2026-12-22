//! What makes a called name a hook, and whether a file can hold one at all.

use oxc_ast::ast::{CallExpression, ImportOrExportKind, Program, Statement};
use oxc_ast_visit::{walk, Visit};

use crate::config::{HookPolicy, SAME_FILE};
use crate::rules::support::names::origins::required_module;

/// React reserves `use` and use-prefixed camel-case exports for hook-style functions.
pub(super) fn is_hook_name(name: &str) -> bool {
    name == "use"
        || name
            .strip_prefix("use")
            .and_then(|tail| tail.as_bytes().first())
            .is_some_and(|first| first.is_ascii_uppercase() || first.is_ascii_digit())
}

struct RequiresHooks<'p> {
    policy: &'p HookPolicy<'p>,
    found: bool,
}

impl<'a> Visit<'a> for RequiresHooks<'_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        self.found |=
            required_module(call, None).is_some_and(|module| self.policy.reports_module(module));
        if !self.found {
            walk::walk_call_expression(self, call);
        }
    }
}

/// Whether the file can hold a reported hook at all; most files cannot, and stop here.
///
/// Parsed module names handle escaped spellings without raw-source heuristics.
pub(super) fn may_hold_hooks(program: &Program<'_>, policy: &HookPolicy<'_>) -> bool {
    if policy.reports_module(SAME_FILE) {
        return true;
    }
    if program.body.iter().any(|statement| {
        matches!(statement, Statement::ImportDeclaration(import)
            if import.import_kind == ImportOrExportKind::Value
                && policy.reports_module(import.source.value.as_str()))
    }) {
        return true;
    }
    let mut scan = RequiresHooks {
        policy,
        found: false,
    };
    scan.visit_program(program);
    scan.found
}
