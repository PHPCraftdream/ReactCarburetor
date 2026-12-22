//! A component that watches a store by hand where `useStoreEffect` would.
//!
//! A `watch(select, onChange)` on a store, or `watch(onChange)` on a computed, started inside a
//! `this.useEffect` callback or in `componentDidMount`, is the code `useStoreEffect` replaces: the
//! component has to run the effect once for the current value itself, keep the disposer, and order
//! the run's cleanup against the watch's. `useStoreEffect(name, store, select, effect)` (or
//! `(name, computed, effect)`) does all three. Calls on `this` (a store watching itself) and
//! arguments that cannot be callbacks (`fs.watch('dir')`) are not reported.
//!
//! `storeEffect(store, select, effect)` started the same way is reported too: it is
//! `useStoreEffect` without the component's bookkeeping. And a `storeEffect` or `watch` started in
//! `render` subscribes again on every render, so it is reported with that reason; a function
//! nested in `render` (an event handler) runs later, not on every render, and is not entered.

use oxc_ast::ast::{
    Argument, ArrowFunctionExpression, CallExpression, Class, ClassElement, Expression, Function,
    MethodDefinition, Program,
};
use oxc_ast_visit::{walk, Visit};
use oxc_semantic::Semantic;
use oxc_syntax::scope::ScopeFlags;

use crate::rules::report;
use crate::rules::support::bases::Bases;
use crate::rules::support::closures::build_semantic;
use crate::rules::support::names::origins::Origins;
use crate::rules::support::names::{
    called_on_this, is_store_effect, member_call_name, property_key_name,
};
use crate::{Diagnostic, Source};

/// The id this rule reports under; the registry keys its severity by it.
pub const RULE: &str = "carburetor/prefer-store-effect";

const MESSAGE: &str = "this component watches a store by hand: it has to run the effect for the \
    current value itself, keep the disposer and order the cleanups. \
    this.useStoreEffect(name, store, select, effect), or (name, computed, effect), does all of \
    that inside useEffects.";

/// Whether an argument can be a callback: a function, or a name or member that may hold one.
fn callback_like(argument: &Argument<'_>) -> bool {
    matches!(
        argument,
        Argument::ArrowFunctionExpression(_)
            | Argument::FunctionExpression(_)
            | Argument::Identifier(_)
            | Argument::StaticMemberExpression(_)
            | Argument::CallExpression(_)
    )
}

const RENDER_MESSAGE: &str = "this subscription starts in render, so every render adds another one and none is ever stopped. this.useStoreEffect(name, store, select, effect) in useEffects follows the store once, for the component's lifetime.";

/// Whether a call is a store's `watch(select, onChange)` or a computed's `watch(onChange)`.
fn is_store_watch(call: &CallExpression<'_>) -> bool {
    if member_call_name(&call.callee) != Some("watch") || called_on_this(&call.callee) {
        return false;
    }

    match call.arguments.as_slice() {
        [only] => callback_like(only),
        [select, on_change] => callback_like(select) && callback_like(on_change),
        _ => false,
    }
}

/// The watches inside one effect body, one `componentDidMount` or one `render`.
struct Watches<'a, 's> {
    source: &'s Source<'s>,
    semantic: &'s Semantic<'a>,
    origins: &'s Origins<'a>,
    diagnostics: Vec<Diagnostic>,
    message: &'static str,
    /// Whether functions nested in the body are entered: not in `render`, where they are handlers.
    nested: bool,
}

impl<'a> Visit<'a> for Watches<'a, '_> {
    fn visit_function(&mut self, function: &Function<'a>, flags: ScopeFlags) {
        if self.nested {
            walk::walk_function(self, function, flags);
        }
    }

    fn visit_arrow_function_expression(&mut self, arrow: &ArrowFunctionExpression<'a>) {
        if self.nested {
            walk::walk_arrow_function_expression(self, arrow);
        }
    }

    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if is_store_watch(call) || is_store_effect(call, self.origins, self.semantic) {
            self.diagnostics.push(report(
                self.source,
                call.span.start,
                RULE,
                self.message.to_string(),
            ));
        }

        walk::walk_call_expression(self, call);
    }

    // A class declared inside has a component, or a store, of its own.
    fn visit_class(&mut self, _class: &Class<'a>) {}
}

/// One pass over one file: effect callbacks handed to `this.useEffect`, and `componentDidMount`.
struct Check<'a, 's> {
    source: &'s Source<'s>,
    semantic: &'s Semantic<'a>,
    origins: &'s Origins<'a>,
    diagnostics: Vec<Diagnostic>,
}

impl<'a> Check<'a, '_> {
    fn scan_argument(&mut self, argument: &Argument<'a>) {
        let mut watches = Watches {
            source: self.source,
            semantic: self.semantic,
            origins: self.origins,
            diagnostics: Vec::new(),
            message: MESSAGE,
            nested: true,
        };

        match argument {
            Argument::ArrowFunctionExpression(arrow) => {
                watches.visit_arrow_function_expression(arrow)
            }
            Argument::FunctionExpression(function) => {
                if let Some(body) = &function.body {
                    watches.visit_function_body(body);
                }
            }
            _ => {}
        }
        self.diagnostics.append(&mut watches.diagnostics);
    }

    fn scan_function(&mut self, function: &Function<'a>, message: &'static str, nested: bool) {
        if let Some(body) = &function.body {
            let mut watches = Watches {
                source: self.source,
                semantic: self.semantic,
                origins: self.origins,
                diagnostics: Vec::new(),
                message,
                nested,
            };

            watches.visit_function_body(body);
            self.diagnostics.append(&mut watches.diagnostics);
        }
    }
}

impl<'a> Visit<'a> for Check<'a, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if member_call_name(&call.callee) == Some("useEffect") && called_on_this(&call.callee) {
            // `useEffect(name, body, deps)` or `useEffect(effect, deps)`.
            let body = if call
                .arguments
                .first()
                .and_then(Argument::as_expression)
                .is_some_and(|first| matches!(first, Expression::StringLiteral(_)))
            {
                call.arguments.get(1)
            } else {
                call.arguments.first()
            };

            if let Some(body) = body {
                self.scan_argument(body);
            }

            return;
        }

        walk::walk_call_expression(self, call);
    }

    fn visit_class(&mut self, class: &Class<'a>) {
        if class.heritage.is_some() {
            for element in &class.body.body {
                if let ClassElement::MethodDefinition(method) = element {
                    self.inspect_method(method);
                }
            }
        }

        walk::walk_class(self, class);
    }
}

impl<'a> Check<'a, '_> {
    fn inspect_method(&mut self, method: &MethodDefinition<'a>) {
        match property_key_name(&method.key) {
            Some("componentDidMount") => self.scan_function(&method.value, MESSAGE, true),
            // A function nested in render is a handler: it runs later, not on every render.
            Some("render") => self.scan_function(&method.value, RENDER_MESSAGE, false),
            _ => {}
        }
    }
}

/// Runs the rule over one parsed file.
pub fn check(program: &Program<'_>, source: &Source<'_>, _bases: &Bases) -> Vec<Diagnostic> {
    let semantic = build_semantic(program);

    check_with_semantic(program, source, &semantic, &Origins::from_program(program))
}

/// Runs the rule with a semantic pass shared across rules.
pub(in crate::rules) fn check_with_semantic<'a>(
    program: &Program<'a>,
    source: &Source<'_>,
    semantic: &Semantic<'a>,
    origins: &Origins<'a>,
) -> Vec<Diagnostic> {
    let mut check = Check {
        source,
        semantic,
        origins,
        diagnostics: Vec::new(),
    };

    check.visit_program(program);

    check.diagnostics
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rules::support::testing::{diagnose, lines};

    #[test]
    fn a_watch_inside_an_effect_callback_is_reported() {
        let source = concat!(
            "class A extends AntiHookComponent {\n",
            "    useEffects() {\n",
            "        this.useEffect('theme', () => settings.watch(selectTheme, applyTheme), [settings]);\n",
            "        this.useEffect(() => { return this.props.total.watch(show); }, []);\n",
            "    }\n",
            "}\n",
        );

        assert_eq!(lines(&diagnose(source, check)), [3, 4]);
    }

    #[test]
    fn a_store_effect_inside_an_effect_or_component_did_mount_is_reported() {
        let source = concat!(
            "class A extends AntiHookComponent {
",
            "    useEffects() {
",
            "        this.useEffect('theme', () => storeEffect(settings, selectTheme, applyTheme), [settings]);
",
            "    }
",
            "    componentDidMount() {
",
            "        super.componentDidMount();
",
            "        this.stop = Engine.storeEffect(this.props.total, show);
",
            "    }
",
            "}
",
        );

        // componentDidMount is visited with the class, before the effect callbacks.
        let mut found = lines(&diagnose(source, check));
        found.sort_unstable();
        assert_eq!(found, [3, 7]);
    }

    #[test]
    fn a_subscription_started_in_render_is_reported_with_its_own_reason() {
        let source = concat!(
            "class A extends AntiHookComponent {
",
            "    render() {
",
            "        this.stop = storeEffect(settings, selectTheme, applyTheme);
",
            "        settings.watch(selectTheme, applyTheme);
",
            "        const items = list.map((item) => item.name);
",
            "        return <div>{items}</div>;
",
            "    }
",
            "}
",
        );
        let found = diagnose(source, check);

        assert_eq!(lines(&found), [3, 4]);
        assert!(found[0].message.contains("starts in render"));
    }

    #[test]
    fn a_handler_defined_in_render_is_not_entered() {
        let source = concat!(
            "class A extends AntiHookComponent {\n",
            "    render() {\n",
            "        const follow = () => settings.watch(selectTheme, applyTheme);\n",
            "        return <button onClick={() => { this.stop = storeEffect(total, show); }} />;\n",
            "    }\n",
            "    componentDidMount() {\n",
            "        this.items.forEach(function () { settings.watch(selectTheme, applyTheme); });\n",
            "    }\n",
            "}\n",
        );

        // componentDidMount still enters nested functions: they run while it does.
        assert_eq!(lines(&diagnose(source, check)), [7]);
    }

    #[test]
    fn a_store_effect_outside_components_is_not_this_rules_business() {
        let source = "export const stop = storeEffect(settings, selectTheme, applyTheme);
";

        assert!(diagnose(source, check).is_empty());
    }

    #[test]
    fn a_renamed_store_effect_is_still_one() {
        let source = "import {storeEffect as follow} from '@react-carburetor/core';
import {storeEffect as foreign} from 'another-library';
class A extends AntiHookComponent {
    useEffects() {
        this.useEffect('theme', () => follow(settings, selectTheme, applyTheme), [settings]);
        this.useEffect('other', () => foreign(settings, selectTheme, applyTheme), [settings]);
    }
}
";

        assert_eq!(lines(&diagnose(source, check)), [5]);
    }

    #[test]
    fn a_watch_in_component_did_mount_is_reported() {
        let source = concat!(
            "class A extends AntiHookComponent {\n",
            "    componentDidMount() {\n",
            "        super.componentDidMount();\n",
            "        this.stop = this.props.store.watch((s) => s.title, (title) => log(title));\n",
            "    }\n",
            "}\n",
        );

        assert_eq!(lines(&diagnose(source, check)), [4]);
    }

    #[test]
    fn use_store_effect_a_store_watching_itself_and_non_callbacks_are_fine() {
        let source = concat!(
            "class A extends AntiHookComponent {\n",
            "    useEffects() {\n",
            "        this.useStoreEffect('theme', settings, selectTheme, applyTheme);\n",
            "        this.useEffect('files', () => fs.watch('dir'), []);\n",
            "    }\n",
            "}\n",
            "class S extends Carburetor {\n",
            "    componentDidMount() { this.watch(selectA, onA); }\n",
            "}\n",
        );

        assert!(diagnose(source, check).is_empty());
    }

    #[test]
    fn a_watch_outside_effects_and_did_mount_is_not_this_rule() {
        let source = concat!(
            "const stop = store.watch(selectA, onA);\n",
            "class A extends AntiHookComponent {\n",
            "    handle() { this.stop = store.watch(selectA, onA); }\n",
            "}\n",
        );

        assert!(diagnose(source, check).is_empty());
    }
}
