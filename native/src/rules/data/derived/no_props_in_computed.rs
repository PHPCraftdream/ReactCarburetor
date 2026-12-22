//! H39: a computed body that reads the component's props or state.
//!
//! A computed depends on what its body reads through the reader, and on nothing else. `this.props`
//! and `this.state` are not stores: a new prop does not invalidate the value, so the component goes
//! on showing the one computed for the old prop until some store it read happens to change.
//!
//! One report per computed, at the first such read. A computed created in render is H38's finding:
//! moving it out is the same edit that answers this one. See docs/hazards.md, H39.

use oxc_ast::ast::{CallExpression, Expression, MemberExpression, Program};
use oxc_span::{GetSpan, Span};

use crate::rules::report;
use crate::rules::support::bases::Bases;
use crate::rules::support::names::computed_factory;
use crate::rules::support::walk::{walk_rule, Context, Rule};
use crate::{Diagnostic, Source};

/// The id this rule reports under; the registry keys its severity by it.
pub const RULE: &str = "carburetor/no-props-in-computed";

/// One computed call the walk is inside of.
struct Body {
    /// The body argument; reads in the options are not the body's.
    span: Option<Span>,
    /// The class around the call: `this` in a class declared inside the body is another instance.
    class: Option<Span>,
    /// Nothing more to report here: already reported, or created in render.
    settled: bool,
}

struct Check<'s> {
    source: &'s Source<'s>,
    diagnostics: Vec<Diagnostic>,
    /// The computed calls enclosing the walk, innermost last.
    bodies: Vec<Body>,
}

impl<'a, 's> Rule<'a> for Check<'s> {
    fn finish(&mut self) -> Vec<Diagnostic> {
        std::mem::take(&mut self.diagnostics)
    }

    fn call(&mut self, call: &CallExpression<'a>, context: &Context) {
        if computed_factory(call).is_some() {
            self.bodies.push(Body {
                span: call.arguments.first().map(|argument| argument.span()),
                class: context.class_span,
                settled: context.in_render || !context.in_component,
            });
        }
    }

    fn leave_call(&mut self, call: &CallExpression<'a>, _context: &Context) {
        if computed_factory(call).is_some() {
            self.bodies.pop();
        }
    }

    fn member(&mut self, expression: &MemberExpression<'a>, context: &Context) {
        let Some(body) = self.bodies.last_mut() else {
            return;
        };

        if body.settled || body.class != context.class_span {
            return;
        }

        let MemberExpression::StaticMemberExpression(member) = expression else {
            return;
        };
        let name = member.property.name.as_str();

        if !matches!(member.object, Expression::ThisExpression(_))
            || !matches!(name, "props" | "state")
            || !body
                .span
                .is_some_and(|span| Context::within(member.span, span))
        {
            return;
        }

        body.settled = true;

        let message = format!(
            "this.{name} inside a computed body is not a dependency: when it changes, the computed \
             keeps the value it had for the old one. Give the value a key with keyedComputed((read, \
             id) => ...) and read this.useComputed(value(this.{name}.id)), or select with \
             connectSelection, which runs on every render."
        );

        self.diagnostics
            .push(report(self.source, member.span.start, RULE, message));
    }
}

/// Builds this rule's state without traversing the program.
pub(in crate::rules) fn make_rule<'a, 's>(source: &'s Source<'s>) -> impl Rule<'a> + 's {
    Check {
        source,
        diagnostics: Vec::new(),
        bodies: Vec::new(),
    }
}

/// Runs the rule over one parsed file.
pub fn check(program: &Program<'_>, source: &Source, bases: &Bases) -> Vec<Diagnostic> {
    walk_rule(program, make_rule(source), bases)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::support::testing::{diagnose, lines};

    const CLEAN: [usize; 0] = [];

    /// Wraps a class field in a component that renders nothing.
    fn field(body: &str) -> String {
        format!("class Row extends AntiHookComponent {{\n{body}\n    render() {{ return null; }}\n}}\n")
    }

    #[test]
    fn a_prop_or_state_read_in_a_field_computed_is_reported() {
        let props = field("    a = computed((read) => read(store).items[this.props.id]);");
        let state = field("    a = computed((read) => { const {id} = this.state; return read(store)[id]; });");
        let keyed = field("    a = keyedComputed((read, id) => read(store)[id][this.props.name]);");

        assert_eq!(lines(&diagnose(&props, check)), [2]);
        assert_eq!(lines(&diagnose(&state, check)), [2]);
        assert_eq!(lines(&diagnose(&keyed, check)), [2]);
    }

    #[test]
    fn one_computed_gets_one_report() {
        let source = field(
            "    a = computed((read) => read(store)[this.props.a] + this.props.b);
    b = computed((read) => read(store)[this.props.a]);",
        );

        assert_eq!(lines(&diagnose(&source, check)), [2, 3]);
    }

    #[test]
    fn a_read_in_a_callback_of_the_body_is_reported() {
        let source = field("    a = computed((read) => read(store).ids.filter((id) => id !== this.props.id));");

        assert_eq!(lines(&diagnose(&source, check)), [2]);
    }

    #[test]
    fn a_nested_computed_does_not_hide_the_outer_read() {
        let source = field(
            "    a = computed((read) => read(computed((inner) => inner(store).n)) + this.props.n);",
        );

        assert_eq!(lines(&diagnose(&source, check)), [2]);
    }

    #[test]
    fn a_body_that_reads_only_stores_is_clean() {
        let source = field(
            "    a = computed((read) => read(this.store).items.length);
    b = computed((read) => read(store).props.id, {equals: this.props.equals});",
        );

        assert_eq!(lines(&diagnose(&source, check)), CLEAN);
    }

    #[test]
    fn a_computed_created_in_render_is_h38s() {
        let source = "class Row extends AntiHookComponent {
    render() {
        return this.useComputed(computed((read) => read(store)[this.props.id]));
    }
}
";

        assert_eq!(lines(&diagnose(source, check)), CLEAN);
    }

    #[test]
    fn a_store_or_a_plain_class_has_no_props_of_a_component() {
        let store = "class Views extends Carburetor {
    a = computed((read) => read(this).items[this.state.id]);
}
";
        let plain = "class Views {
    a = computed((read) => read(store).items[this.props.id]);
}
";

        assert_eq!(lines(&diagnose(store, check)), CLEAN);
        assert_eq!(lines(&diagnose(plain, check)), CLEAN);
    }
}
