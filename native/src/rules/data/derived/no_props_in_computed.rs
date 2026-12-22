//! H39: a computed body that reads the component's props or state.
//!
//! A computed depends on what its body reads through the reader, and on nothing else. `this.props`
//! and `this.state` are not stores: a new prop does not invalidate the value, so the component goes
//! on showing the one computed for the old prop until some store it read happens to change.
//!
//! One report per computed, at the first such read. A computed created in render is H38's finding:
//! moving it out is the same edit that answers this one. See docs/hazards.md, H39.

use oxc_ast::ast::{
    Argument, BindingPattern, CallExpression, Expression, MemberExpression, Program,
    VariableDeclarator,
};
use oxc_ast::AstKind;
use oxc_semantic::{NodeId, Semantic};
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
    /// The computed call itself, to know it again on the way out.
    call: Span,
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
    origins: &'s Origins<'a>,
    diagnostics: Vec<Diagnostic>,
    /// The computed calls enclosing the walk, innermost last.
    bodies: Vec<Body>,
}

/// The array methods that call the function passed first with the argument after it as `this`.
const THIS_ARG_METHODS: [&str; 10] = [
    "every",
    "filter",
    "find",
    "findIndex",
    "findLast",
    "findLastIndex",
    "flatMap",
    "forEach",
    "map",
    "some",
];

/// Whether the function at `span` is handed the `this` around it: `fn.bind(this)`, `fn.call(this)`,
/// `fn.apply(this)`, `Reflect.apply(fn, this, args)`, `rows.map(fn, this)` and
/// `Array.from(rows, fn, this)`. `this` anywhere else is an ordinary argument. `Array` and `Reflect` mean
/// the globals; an array method is recognised by name, without knowing what it is called on. `ancestors`
/// start at the function's parent.
fn handed_outer_this<'a>(
    semantic: &Semantic<'a>,
    ancestors: impl Iterator<Item = AstKind<'a>>,
    span: Span,
) -> bool {
    let is_this = |argument: Option<&Argument<'_>>| {
        argument
            .and_then(Argument::as_expression)
            .is_some_and(|argument| {
                matches!(unwrap_expression(argument), Expression::ThisExpression(_))
            })
    };
    // Brackets and TypeScript's assertions change nothing about who calls what.
    let mut ancestors = ancestors.filter(|kind| {
        !matches!(
            kind,
            AstKind::ParenthesizedExpression(_)
                | AstKind::TSAsExpression(_)
                | AstKind::TSSatisfiesExpression(_)
                | AstKind::TSTypeAssertion(_)
                | AstKind::TSNonNullExpression(_)
                | AstKind::TSInstantiationExpression(_)
        )
    });
    let parent = ancestors.next();
    // `fn.call` and `fn['call']` alike.
    let binds = |name: &str| matches!(name, "bind" | "call" | "apply");
    let mut bound = || {
        matches!(
            ancestors.next(),
            Some(AstKind::CallExpression(call)) if is_this(call.arguments.first())
        )
    };

    match parent {
        Some(AstKind::StaticMemberExpression(member)) if binds(&member.property.name) => bound(),
        Some(AstKind::ComputedMemberExpression(member))
            if member
                .static_property_name()
                .is_some_and(|name| binds(&name)) =>
        {
            bound()
        }
        Some(AstKind::CallExpression(call)) => {
            let Some(method) = call.callee.get_inner_expression().as_member_expression() else {
                return false;
            };
            // A local or imported `Array` or `Reflect` is somebody else's.
            let on = |global: &str| match method.object().get_inner_expression() {
                Expression::Identifier(object) => {
                    object.name == global
                        && object.reference_id.get().is_some_and(|reference| {
                            semantic
                                .scoping()
                                .get_reference(reference)
                                .symbol_id()
                                .is_none()
                        })
                }
                _ => false,
            };
            let position = match method.static_property_name() {
                Some("from") if on("Array") => 1,
                Some("apply") if on("Reflect") => 0,
                Some(name) if THIS_ARG_METHODS.contains(&name) => 0,
                _ => return false,
            };

            call.arguments
                .get(position)
                .is_some_and(|callback| Context::within(span, callback.span()))
                && is_this(call.arguments.get(position + 1))
        }
        _ => false,
    }
}

impl Check<'_, '_> {
    /// Whether `this` at the node `id` is another object than the one around the computed body: an
    /// arrow keeps it, any other function inside the body brings its own unless handed that one.
    fn has_own_this(&self, id: NodeId, body: Span) -> bool {
        let mut ancestors = self.semantic.nodes().ancestor_kinds(id);

        while let Some(kind) = ancestors.next() {
            let AstKind::Function(function) = kind else {
                continue;
            };

            if !Context::within(function.span, body) {
                return false;
            }

            if !handed_outer_this(self.semantic, ancestors.clone(), function.span) {
                return true;
            }
        }

        false
    }

    /// Reports `this.props` or `this.state` read at `span`, once per computed body around it.
    fn read(&mut self, name: &str, span: Span, id: NodeId, context: &Context) {
        if !matches!(name, "props" | "state") {
            return;
        }

        let Some(outer) = self
            .bodies
            .last()
            .filter(|body| !body.settled && body.class == context.class_span)
            .and_then(|body| body.span)
        else {
            return;
        };

        if !Context::within(span, outer) || self.has_own_this(id, outer) {
            return;
        }

        if let Some(body) = self.bodies.last_mut() {
            body.settled = true;
        }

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
        if computed_factory(call, self.origins, self.semantic).is_some() {
            self.bodies.push(Body {
                call: call.span,
                span: call.arguments.first().map(|argument| argument.span()),
                class: context.class_span,
                settled: context.in_render || !context.in_component,
            });
        }
    }

    fn leave_call(&mut self, call: &CallExpression<'a>, _context: &Context) {
        if self
            .bodies
            .last()
            .is_some_and(|body| body.call == call.span)
        {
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
            self.read(name, expression.span(), expression.node_id(), context);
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
                self.read(name, property.span, declarator.node_id.get(), context);
            }
        }
    }
}

/// Builds this rule's state without traversing the program.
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
        bodies: Vec::new(),
    }
}

/// Runs the rule over one parsed file.
pub fn check(program: &Program<'_>, source: &Source, bases: &Bases) -> Vec<Diagnostic> {
    let semantic = build_semantic(program);
    let origins = Origins::from_program(program);

    walk_rule(program, make_rule(source, &semantic, &origins), bases)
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
    fn a_function_inside_the_body_has_a_this_of_its_own() {
        for body in [
            "read(store).rows.map(function (row) { return row.value * this.props.factor; }, {})",
            "({ get x() { return this.props.id; } }).x",
            "read(store).rows.map(function () { const {props} = this; return props; })",
            "read(store).rows.map(function () { return [1].map(() => this.state.a); })",
        ] {
            let source = field(&format!("    a = computed((read) => {body});"));

            assert_eq!(lines(&diagnose(&source, check)), CLEAN, "{body}");
        }

        let function_body = field("    a = computed(function (read) { return this.props.id; });");

        assert_eq!(lines(&diagnose(&function_body, check)), CLEAN);
    }

    #[test]
    fn a_function_handed_the_outer_this_reads_the_components_props() {
        for body in [
            "read(store).rows.map(function () { return this.props.factor; }, this)",
            "read(store).rows.map(function () { return this.props.factor; }.bind(this))",
            "read(store).rows.map((function () { return this.state.factor; }).bind(this))",
            "function () { return this.props.factor; }.call(this)",
            "(function () { return this.props.factor; }).apply(this, [])",
            "read(store).rows.filter(function () { return this.props.factor; }, this)",
            "Array.from(read(store).rows, function () { return this.props.factor; }, this)",
            "Reflect.apply(function () { return this.props.factor; }, this, [])",
            "function () { return this.props.factor; }['call'](this)",
            "function () { return this.props.factor; }['bind'](this)",
            "(function () { return this.props.factor; })[`apply`](this, [])",
            "(function () { return this.props.factor; } as () => number).call(this)",
            "(function () { return this.props.factor; }! satisfies () => number).call(this)",
            "((function () { return this.props.factor; }).call as Function)(this)",
        ] {
            let source = field(&format!("    a = computed((read) => {body});"));

            assert_eq!(lines(&diagnose(&source, check)), [2], "{body}");
        }
    }

    #[test]
    fn a_local_array_or_reflect_hands_nothing_over() {
        for (binding, call) in [
            ("const Reflect = other;", "Reflect.apply(fn, this, [])"),
            (
                "import {Array} from './array';",
                "Array.from(rows, fn, this)",
            ),
        ] {
            let call = call.replace("fn", "function () { return this.props.factor; }");
            let body = field(&format!("    a = computed((read) => {call});"));
            let source = format!("{binding}\n{body}");

            assert_eq!(lines(&diagnose(&source, check)), CLEAN, "{binding}");
        }
    }

    #[test]
    fn this_outside_the_context_position_is_an_ordinary_argument() {
        for body in [
            "function () { return this.props.factor; }.bind({props: {factor: 2}}, this)",
            "function () { return this.props.factor; }.call({props: {factor: 2}}, this)",
            "read(store).rows.reduce(function () { return this.props.factor; }, this)",
            "read(store).rows.map(function () { return this.props.factor; }, {}, this)",
            "register(function () { return this.props.factor; }, this)",
            "Other.from(read(store).rows, function () { return this.props.factor; }, this)",
            "Reflect.apply(function () { return this.props.factor; }, {props: {factor: 2}}, [this])",
            "Other.apply(function () { return this.props.factor; }, this, [])",
        ] {
            let source = field(&format!("    a = computed((read) => {body});"));

            assert_eq!(lines(&diagnose(&source, check)), CLEAN, "{body}");
        }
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
