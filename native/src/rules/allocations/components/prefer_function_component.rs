//! H40: a component class that only displays its props.
//!
//! Every `AntiHookComponent` instance carries what a component needs to read stores, run effects and
//! compare props, and does commit work for it on every update. A component whose whole class is a
//! `render` that lays out `this.props` uses none of that but the props comparison, which
//! `React.memo` gives a function for less. See docs/hazards.md, H40, for the measurement.
//!
//! The rule only speaks where the rewrite is mechanical: `render` is the only member, `this` appears
//! only as `this.props`, and the body calls no method or hook and creates no function. A method call
//! may be a store read, which belongs in a class.

use oxc_ast::ast::{
    ArrowFunctionExpression, CallExpression, Class, ClassElement, Expression, Function,
    MemberExpression, MethodDefinitionKind, Program, ThisExpression,
};
use oxc_ast_visit::{walk, Visit};
use oxc_syntax::scope::ScopeFlags;

use crate::rules::report;
use crate::rules::support::bases::Bases;
use crate::rules::support::names::{property_key_name, unwrap_expression};
use crate::rules::support::walk::{walk_rule, Context, Rule};
use crate::{Diagnostic, Source};

/// The id this rule reports under; the registry keys its severity by it.
pub const RULE: &str = "carburetor/prefer-function-component";

/// The library's own bases. A project's base class may add behaviour, so its subclasses are not judged.
const OWN_BASES: [&str; 2] = ["AntiHookComponent", "ScopedAntiHookComponent"];

/// Looks for anything in a render body that needs the class, or might.
#[derive(Default)]
struct Needs {
    class: bool,
}

impl<'a> Visit<'a> for Needs {
    fn visit_this_expression(&mut self, _expression: &ThisExpression) {
        self.class = true;
    }

    fn visit_member_expression(&mut self, expression: &MemberExpression<'a>) {
        if let MemberExpression::StaticMemberExpression(member) = expression {
            if matches!(member.object, Expression::ThisExpression(_))
                && member.property.name == "props"
            {
                return;
            }
        }

        walk::walk_member_expression(self, expression);
    }

    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        match unwrap_expression(&call.callee) {
            Expression::Identifier(callee) if !callee.name.starts_with("use") => {
                walk::walk_call_expression(self, call);
            }
            _ => self.class = true,
        }
    }

    fn visit_arrow_function_expression(&mut self, _function: &ArrowFunctionExpression<'a>) {
        self.class = true;
    }

    fn visit_function(&mut self, _function: &Function<'a>, _flags: ScopeFlags) {
        self.class = true;
    }

    fn visit_class(&mut self, _class: &Class<'a>) {
        self.class = true;
    }
}

/// The class's `render`, when that is all the class has.
fn only_render<'c, 'a>(class: &'c Class<'a>) -> Option<&'c Function<'a>> {
    let [ClassElement::MethodDefinition(method)] = class.body.body.as_slice() else {
        return None;
    };

    let is_plain_render = method.kind == MethodDefinitionKind::Method
        && !method.r#static
        && !method.computed
        && method.decorators.is_empty()
        && property_key_name(&method.key) == Some("render")
        && !method.value.r#async
        && !method.value.generator;

    is_plain_render.then_some(&*method.value)
}

struct Check<'s> {
    source: &'s Source<'s>,
    diagnostics: Vec<Diagnostic>,
}

impl<'a, 's> Rule<'a> for Check<'s> {
    fn finish(&mut self) -> Vec<Diagnostic> {
        std::mem::take(&mut self.diagnostics)
    }

    fn class(&mut self, class: &Class<'a>, _context: &Context) {
        let Some(Expression::Identifier(base)) =
            class.heritage.as_ref().map(|heritage| &heritage.expression)
        else {
            return;
        };

        if !OWN_BASES.contains(&base.name.as_str())
            || class.r#abstract
            || !class.decorators.is_empty()
        {
            return;
        }

        let Some(body) = only_render(class).and_then(|render| render.body.as_deref()) else {
            return;
        };
        let mut needs = Needs::default();

        needs.visit_function_body(body);

        if needs.class {
            return;
        }

        let name = class.id.as_ref().map_or("Row", |id| id.name.as_str());
        let message = format!(
            "this class only displays its props, so it pays for store subscriptions and effects it \
             never uses. Write a function: const {name} = memo(function {name}(props) {{ ... }}). \
             memo keeps the props comparison the class had."
        );
        let start = class.id.as_ref().map_or(class.span.start, |id| id.span.start);

        self.diagnostics
            .push(report(self.source, start, RULE, message));
    }
}

/// Builds this rule's state without traversing the program.
pub(in crate::rules) fn make_rule<'a, 's>(source: &'s Source<'s>) -> impl Rule<'a> + 's {
    Check {
        source,
        diagnostics: Vec::new(),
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

    /// A component with the given base and class body.
    fn component(base: &str, body: &str) -> String {
        format!("class Row extends {base} {{\n{body}\n}}\n")
    }

    fn reported(base: &str, body: &str) -> Vec<usize> {
        lines(&diagnose(&component(base, body), check))
    }

    #[test]
    fn a_class_that_only_lays_out_its_props_is_reported() {
        for body in [
            "    render() { return <li>{this.props.title}</li>; }",
            "    public render() { const {title} = this.props; return <li>{title}</li>; }",
            "    render() { return <li>{formatDate(this.props.at)}</li>; }",
            "    render() { return this.props.open ? <Panel>{this.props.children}</Panel> : null; }",
            "    render() { return null; }",
        ] {
            assert_eq!(reported("AntiHookComponent<IProps>", body), [1], "{body}");
            assert_eq!(reported("ScopedAntiHookComponent", body), [1], "{body}");
        }
    }

    #[test]
    fn the_message_keeps_the_component_name_and_the_props_gate() {
        let source = component("AntiHookComponent", "    render() { return null; }");
        let diagnostics = diagnose(&source, check);

        assert!(diagnostics[0]
            .message
            .contains("const Row = memo(function Row(props)"));
    }

    #[test]
    fn a_render_that_uses_the_class_is_left_alone() {
        for body in [
            "    render() { return <li>{this.useCarburetor(store).title}</li>; }",
            "    render() { return <li>{this.state.open}</li>; }",
            "    render() { return <Row owner={this}/>; }",
            "    render() { const {props} = this; return <li>{props.title}</li>; }",
        ] {
            assert_eq!(reported("AntiHookComponent", body), CLEAN, "{body}");
        }
    }

    #[test]
    fn a_method_or_hook_call_or_a_nested_function_is_left_alone() {
        for body in [
            "    render() { return <li>{store.getData().title}</li>; }",
            "    render() { return <ul>{this.props.ids.map(renderRow)}</ul>; }",
            "    render() { return <li>{useTitle()}</li>; }",
            "    render() { return <li onClick={() => open()}/>; }",
        ] {
            assert_eq!(reported("AntiHookComponent", body), CLEAN, "{body}");
        }
    }

    #[test]
    fn any_other_member_keeps_the_class() {
        for member in [
            "    state = {open: false};",
            "    static displayName = 'Row';",
            "    constructor(props) { super(props); }",
            "    protected useEffects() {}",
            "    shouldComponentUpdate() { return true; }",
        ] {
            let body = format!("{member}\n    render() {{ return null; }}");

            assert_eq!(reported("AntiHookComponent", &body), CLEAN, "{member}");
        }
    }

    #[test]
    fn other_bases_and_abstract_or_decorated_classes_are_not_judged() {
        let render = "    render() { return null; }";

        for base in ["React.Component", "Component", "PureComponent", "AppComponent"] {
            assert_eq!(reported(base, render), CLEAN, "{base}");
        }

        let source = component("AntiHookComponent", render);

        assert_eq!(
            lines(&diagnose(&format!("abstract {source}"), check)),
            CLEAN
        );
        assert_eq!(
            lines(&diagnose(&format!("@observer\n{source}"), check)),
            CLEAN
        );
    }
}
