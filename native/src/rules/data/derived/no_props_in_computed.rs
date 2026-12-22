//! H39: a computed body that reads the component's props or state.
//!
//! A computed depends on what its body reads through the reader, and on nothing else. `this.props`
//! and `this.state` are not stores: a new prop does not invalidate the value, so the component goes
//! on showing the one computed for the old prop until some store it read happens to change.
//!
//! One report per computed, at the first such read. A computed created in render is H38's finding:
//! moving it out is the same edit that answers this one. See docs/hazards.md, H39.

use oxc_ast::ast::{
    BindingPattern, CallExpression, Expression, MemberExpression, Program, VariableDeclarator,
};
use oxc_semantic::Semantic;
use oxc_span::{GetSpan, Span};

use crate::rules::report;
use crate::rules::support::bases::Bases;
use crate::rules::support::closures::build_semantic;
use crate::rules::support::names::origins::Origins;
use crate::rules::support::names::{computed_factory, property_key_name, unwrap_expression};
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

struct Check<'a, 's> {
    source: &'s Source<'s>,
    semantic: &'s Semantic<'a>,
    origins: Origins<'a>,
    diagnostics: Vec<Diagnostic>,
    /// The computed calls enclosing the walk, innermost last.
    bodies: Vec<Body>,
}

impl Check<'_, '_> {
    /// Reports `this.props` or `this.state` read at `span`, once per computed body around it.
    fn read(&mut self, name: &str, span: Span, context: &Context) {
        if !matches!(name, "props" | "state") {
            return;
        }

        let Some(body) = self.bodies.last_mut() else {
            return;
        };

        if body.settled
            || body.class != context.class_span
            || !body.span.is_some_and(|outer| Context::within(span, outer))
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
            .push(report(self.source, span.start, RULE, message));
    }
}

impl<'a> Rule<'a> for Check<'a, '_> {
    fn finish(&mut self) -> Vec<Diagnostic> {
        std::mem::take(&mut self.diagnostics)
    }

    fn call(&mut self, call: &CallExpression<'a>, context: &Context) {
        if computed_factory(call, &self.origins, self.semantic).is_some() {
            self.bodies.push(Body {
                span: call.arguments.first().map(|argument| argument.span()),
                class: context.class_span,
                settled: context.in_render || !context.in_component,
            });
        }
    }

    fn leave_call(&mut self, call: &CallExpression<'a>, _context: &Context) {
        if computed_factory(call, &self.origins, self.semantic).is_some() {
            self.bodies.pop();
        }
    }

    /// `this.props` and `this['props']` alike.
    fn member(&mut self, expression: &MemberExpression<'a>, context: &Context) {
        if !matches!(
            unwrap_expression(expression.object()),
            Expression::ThisExpression(_)
        ) {
            return;
        }

        if let Some(name) = expression.static_property_name() {
            self.read(name, expression.span(), context);
        }
    }

    /// `const {props} = this`, which reads it without a member expression.
    fn declarator(&mut self, declarator: &VariableDeclarator<'a>, context: &Context) {
        let (BindingPattern::ObjectPattern(pattern), Some(value)) =
            (&declarator.id, &declarator.init)
        else {
            return;
        };

        if !matches!(unwrap_expression(value), Expression::ThisExpression(_)) {
            return;
        }

        for property in &pattern.properties {
            if let Some(name) = property_key_name(&property.key) {
                self.read(name, property.span, context);
            }
        }
    }
}

/// Builds this rule's state without traversing the program.
pub(in crate::rules) fn make_rule<'a, 's>(
    program: &'a Program<'a>,
    source: &'s Source<'s>,
    semantic: &'s Semantic<'a>,
) -> impl Rule<'a> + 's {
    Check {
        source,
        semantic,
        origins: Origins::from_program(program),
        diagnostics: Vec::new(),
        bodies: Vec::new(),
    }
}

/// Runs the rule over one parsed file.
pub fn check(program: &Program<'_>, source: &Source, bases: &Bases) -> Vec<Diagnostic> {
    let semantic = build_semantic(program);

    walk_rule(program, make_rule(program, source, &semantic), bases)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::support::testing::{diagnose, lines};

    const CLEAN: [usize; 0] = [];

    /// Wraps a class field in a component that renders nothing.
    fn field(body: &str) -> String {
        format!(
            "class Row extends AntiHookComponent {{\n{body}\n    render() {{ return null; }}\n}}\n"
        )
    }

    #[test]
    fn a_prop_or_state_read_in_a_field_computed_is_reported() {
        let props = field("    a = computed((read) => read(store).items[this.props.id]);");
        let state = field(
            "    a = computed((read) => { const {id} = this.state; return read(store)[id]; });",
        );
        let keyed = field("    a = keyedComputed((read, id) => read(store)[id][this.props.name]);");

        assert_eq!(lines(&diagnose(&props, check)), [2]);
        assert_eq!(lines(&diagnose(&state, check)), [2]);
        assert_eq!(lines(&diagnose(&keyed, check)), [2]);
    }

    #[test]
    fn a_computed_member_read_of_this_is_the_same_read() {
        let props = field("    a = computed((read) => read(store).items[this['props'].id]);");
        let state = field("    a = computed((read) => read(store).items[this[`state`].id]);");
        let cast = field("    a = computed((read) => read(store).items[(this as Row).props.id]);");
        let unknown = field("    a = computed((read) => read(store).items[this[name].id]);");

        assert_eq!(lines(&diagnose(&props, check)), [2]);
        assert_eq!(lines(&diagnose(&state, check)), [2]);
        assert_eq!(lines(&diagnose(&cast, check)), [2]);
        assert_eq!(lines(&diagnose(&unknown, check)), CLEAN);
    }

    #[test]
    fn destructuring_props_or_state_out_of_this_is_a_read() {
        let props = field(
            "    a = computed((read) => {
        const {props} = this;
        return read(store).items[props.id];
    });",
        );
        let renamed =
            field("    a = computed((read) => { const {'state': own} = this; return own.id; });");
        let other =
            field("    a = computed((read) => { const {store} = this; return read(store).n; });");
        let outside =
            field("    a() { const {props} = this; return computed((read) => read(store)[0]); }");

        assert_eq!(lines(&diagnose(&props, check)), [3]);
        assert_eq!(lines(&diagnose(&renamed, check)), [2]);
        assert_eq!(lines(&diagnose(&other, check)), CLEAN);
        assert_eq!(lines(&diagnose(&outside, check)), CLEAN);
    }

    #[test]
    fn a_renamed_or_namespaced_factory_body_is_checked() {
        let source = "import {computed as derive} from '@react-carburetor/core';
import * as Engine from '@react-carburetor/core/engine';
class Row extends AntiHookComponent {
    a = derive((read) => read(store).items[this.props.id]);
    b = Engine.keyedComputed((read, id) => read(store)[id][this.state.name]);
    render() { return null; }
}
";

        assert_eq!(lines(&diagnose(source, check)), [4, 5]);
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
        let source = field(
            "    a = computed((read) => read(store).ids.filter((id) => id !== this.props.id));",
        );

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
