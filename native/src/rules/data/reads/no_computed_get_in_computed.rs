//! H3: a source read inside a `computed(...)` body without going through its reader.
//!
//! The body receives a `read` function, and that function is what registers dependencies. A direct
//! `get()` or `getData()` bypasses it, so the computed records no dependency on what it just read,
//! is never invalidated, and returns a stale value for the rest of the process's life. This was a
//! real bug in this engine's own history and is the most silent hazard in the catalogue: the value
//! is correct the first time and wrong forever after. See docs/hazards.md, H3.
//!
//! This rule tracks which `computed(...)` call encloses a node and what that body named its reader.

use oxc_ast::ast::{Argument, CallExpression, FormalParameters, Program};
use oxc_semantic::Semantic;
use oxc_span::Span;

use crate::rules::report;
use crate::rules::support::bases::Bases;
use crate::rules::support::closures::build_semantic;
use crate::rules::support::names::origins::Origins;
use crate::rules::support::names::{call_receiver_name, computed_factory, member_call_name};
use crate::rules::support::walk::{walk_rule, Context, Rule};
use crate::{Diagnostic, Source};

/// The id this rule reports under; the registry keys its severity by it.
pub const RULE: &str = "carburetor/no-computed-get-in-computed";

/// The reader parameter a computed body was handed, when it named one.
fn reader_name<'a>(call: &'a CallExpression<'a>) -> Option<&'a str> {
    let Some(Argument::ArrowFunctionExpression(body)) = call.arguments.first() else {
        return first_parameter_name_of_function(call);
    };

    first_parameter_name(&body.params)
}

/// The same question for a body written as `function (read) { ... }`.
fn first_parameter_name_of_function<'a>(call: &'a CallExpression<'a>) -> Option<&'a str> {
    match call.arguments.first() {
        Some(Argument::FunctionExpression(body)) => first_parameter_name(&body.params),
        _ => None,
    }
}

/// The name of the first parameter, when it is a plain binding rather than a pattern.
fn first_parameter_name<'a>(parameters: &'a FormalParameters<'a>) -> Option<&'a str> {
    parameters
        .items
        .first()
        .and_then(|parameter| parameter.pattern.get_binding_identifier())
        .map(|identifier| identifier.name.as_str())
}

struct Check<'a, 's> {
    source: &'s Source<'s>,
    semantic: &'s Semantic<'a>,
    origins: &'s Origins<'a>,
    diagnostics: Vec<Diagnostic>,
    /// The readers of the `computed(...)` calls currently enclosing the walk, innermost last. An
    /// entry is `None` when the body named no reader, which still makes the body a computed body.
    /// Owned, because a borrow out of the arena would have to outlive the visit that reads it. The
    /// span is the computed call's, to know it again on the way out.
    readers: Vec<(Span, Option<String>)>,
}

impl<'a> Rule<'a> for Check<'a, '_> {
    fn finish(&mut self) -> Vec<Diagnostic> {
        std::mem::take(&mut self.diagnostics)
    }

    fn call(&mut self, call: &CallExpression<'a>, _context: &Context) {
        if computed_factory(call, self.origins, self.semantic).is_some() {
            self.readers
                .push((call.span, reader_name(call).map(str::to_string)));
        } else {
            self.check(call);
        }
    }

    fn leave_call(&mut self, call: &CallExpression<'a>, _context: &Context) {
        if self
            .readers
            .last()
            .is_some_and(|(open, _)| *open == call.span)
        {
            self.readers.pop();
        }
    }
}

impl Check<'_, '_> {
    /// Reports a read that bypasses the reader of the computed body it sits in.
    fn check(&mut self, call: &CallExpression<'_>) {
        if self.readers.is_empty() {
            return;
        }

        let Some(name) = member_call_name(&call.callee) else {
            return;
        };

        if name != "get" && name != "getData" {
            return;
        }

        // A keyed lookup is somebody else's `get`, not a computed's.
        if name == "get" && !call.arguments.is_empty() {
            return;
        }

        // Reading through the reader is the correct form and must stay unreported.
        let receiver = call_receiver_name(&call.callee);

        if receiver.is_some()
            && self
                .readers
                .iter()
                .rev()
                .any(|(_, reader)| reader.as_deref() == receiver)
        {
            return;
        }

        let message = format!(
            "{name}() inside a computed body bypasses the reader it was given, so no dependency is \
             registered and this computed will keep returning its first value forever. Read through \
             the reader instead: computed(read => read(source))."
        );

        self.diagnostics
            .push(report(self.source, call.span.start, RULE, message));
    }
}

/// Runs the rule over one parsed file.
pub fn check(program: &Program<'_>, source: &Source, bases: &Bases) -> Vec<Diagnostic> {
    let semantic = build_semantic(program);
    let origins = Origins::from_program(program);

    walk_rule(program, make_rule(source, &semantic, &origins), bases)
}

/// Creates the rule's per-file state for a shared walk.
pub(in crate::rules) fn make_rule<'a, 's>(
    source: &'s Source<'s>,
    semantic: &'s Semantic<'a>,
    origins: &'s Origins<'a>,
) -> impl Rule<'a> + 's {
    Check {
        source,
        semantic,
        origins,
        diagnostics: Vec::new(),
        readers: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::support::testing::{diagnose, lines};

    #[test]
    fn a_direct_read_inside_a_computed_is_reported() {
        let source = "const total = computed((read) => {\n    return store.getData().x;\n});\n";

        assert_eq!(lines(&diagnose(source, check)), [2]);
    }

    #[test]
    fn a_direct_read_inside_a_keyed_computed_is_reported() {
        let direct =
            "const row = keyedComputed((read, id) => {\n    return store.getData()[id];\n});\n";
        let tracked = "const row = keyedComputed((read, id) => read(store)[id]);\n";

        assert_eq!(lines(&diagnose(direct, check)), [2]);
        assert_eq!(lines(&diagnose(tracked, check)), [] as [usize; 0]);
    }

    #[test]
    fn a_renamed_or_namespaced_factory_body_is_checked() {
        let source = "import {computed as derive} from '@react-carburetor/core';
import * as Engine from '@react-carburetor/core/engine';
const a = derive((read) => store.getData().x);
const b = Engine.keyedComputed((read, id) => store.getData()[id]);
";

        assert_eq!(lines(&diagnose(source, check)), [3, 4]);
    }

    #[test]
    fn a_read_through_the_reader_is_correct() {
        let source = "const total = computed((read) => {\n    return read(store).x;\n});\n";

        assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
    }

    #[test]
    fn a_computed_read_through_the_reader_is_correct() {
        // `read.get()` is not how the reader is used, but the receiver is the reader, so the rule
        // stays out of it — the same call on anything else is the hazard.
        let source = "const total = computed((read) => {\n    return read.get();\n});\n";

        assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
    }

    #[test]
    fn a_zero_argument_get_on_another_source_is_reported() {
        let source =
            "const total = computed((read) => {\n    return other.get() + read(store).x;\n});\n";

        assert_eq!(lines(&diagnose(source, check)), [2]);
    }

    #[test]
    fn a_keyed_get_is_somebody_elses_get() {
        let source = "const total = computed((read) => {\n    return cache.get('key');\n});\n";

        assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
    }

    #[test]
    fn the_same_read_outside_a_computed_is_left_alone() {
        assert_eq!(
            lines(&diagnose("const x = store.getData();\n", check)),
            [] as [usize; 0]
        );
    }

    #[test]
    fn a_nested_computed_keeps_its_own_reader() {
        // The inner body names a different reader; reading the outer one from it is still a read
        // that registers no dependency on the inner computed.
        let source = "const total = computed((read) => computed((inner) => read(store).x + inner(other).y));\n";

        assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
    }
}
