//! Components call no hooks: what a hook does, `AntiHookComponent` has a method for.
//!
//! A component is a function while it only displays its props, and becomes an `AntiHookComponent` the
//! moment it needs state, an effect or a store read. The hooks of `react` and of this library's own
//! interop entry are reported by default. A hook of another library has no such method, so it is
//! reported only when the `modules` option covers its module; `allow` exempts hooks by mask.

use oxc_ast::ast::{CallExpression, Expression, FunctionBody, Program, ReturnStatement};
use oxc_ast::AstKind;
use oxc_ast_visit::{walk, Visit};
use oxc_semantic::{NodeId, Semantic};
use oxc_syntax::scope::ScopeFlags;

use crate::rules::report;
use crate::rules::support::bases::Bases;
use crate::rules::support::closures::{build_semantic, is_component_class};
use crate::rules::support::names::origins::Origins;
use crate::{Diagnostic, Source};

use super::hook_bindings::{is_hook_name, may_hold_hooks};
use crate::config::{HookPolicy, SAME_FILE};

/// The rule's public diagnostic id.
pub const RULE: &str = "carburetor/no-react-hooks-in-components";

/// React component names begin with an uppercase ASCII letter.
fn component_name(name: &str) -> bool {
    name.as_bytes().first().is_some_and(u8::is_ascii_uppercase)
}

/// Whether a returned expression produces JSX without inspecting nested functions.
fn jsx_result(expression: &Expression<'_>) -> bool {
    match expression.get_inner_expression() {
        Expression::JSXElement(_) | Expression::JSXFragment(_) => true,
        Expression::ConditionalExpression(value) => {
            jsx_result(&value.consequent) || jsx_result(&value.alternate)
        }
        Expression::LogicalExpression(value) => jsx_result(&value.left) || jsx_result(&value.right),
        Expression::SequenceExpression(value) => value.expressions.last().is_some_and(jsx_result),
        _ => false,
    }
}

struct ReturnsJsx {
    found: bool,
}

impl<'a> Visit<'a> for ReturnsJsx {
    fn visit_function(&mut self, _: &oxc_ast::ast::Function<'a>, _: ScopeFlags) {}

    fn visit_arrow_function_expression(&mut self, _: &oxc_ast::ast::ArrowFunctionExpression<'a>) {}

    fn visit_class(&mut self, _: &oxc_ast::ast::Class<'a>) {}

    fn visit_return_statement(&mut self, value: &ReturnStatement<'a>) {
        self.found |= value.argument.as_ref().is_some_and(jsx_result);
    }
}

/// Checks only this function's own returns, including returns nested in control flow.
fn returns_jsx(body: &FunctionBody<'_>) -> bool {
    let mut scan = ReturnsJsx { found: false };
    scan.visit_function_body(body);
    scan.found
}

struct Check<'a, 's> {
    source: &'s Source<'s>,
    semantic: &'s Semantic<'a>,
    bases: &'s Bases,
    bindings: &'s Origins<'a>,
    policy: &'s HookPolicy<'s>,
    diagnostics: Vec<Diagnostic>,
}

impl<'a> Check<'a, '_> {
    fn component_class(&self, class: &oxc_ast::ast::Class<'a>) -> bool {
        is_component_class(class, self.semantic, self.bases)
            || class
                .heritage
                .as_ref()
                .and_then(|heritage| self.bindings.react_export(&heritage.expression, self.semantic))
                .is_some_and(|name| matches!(name, "Component" | "PureComponent"))
    }

    /// Anonymous callbacks of React memo/forwardRef and default exports are components too.
    fn component_binding(&self, id: NodeId) -> bool {
        for parent in self.semantic.nodes().ancestor_kinds(id) {
            match parent {
                AstKind::VariableDeclarator(declaration) => {
                    return declaration
                        .id
                        .get_binding_identifier()
                        .is_some_and(|name| component_name(name.name.as_str()));
                }
                AstKind::ExportDefaultDeclaration(_) => return true,
                AstKind::CallExpression(call) => {
                    return self
                        .bindings
                        .react_export(&call.callee, self.semantic)
                        .is_some_and(|name| matches!(name, "memo" | "forwardRef"));
                }
                AstKind::MethodDefinition(_) | AstKind::PropertyDefinition(_) => {
                    return self.semantic.nodes().ancestor_kinds(id).any(
                        |kind| matches!(kind, AstKind::Class(class) if self.component_class(class)),
                    );
                }
                AstKind::Function(_) | AstKind::ArrowFunctionExpression(_) | AstKind::Class(_) => {
                    return false;
                }
                _ => {}
            }
        }
        false
    }

    /// Finds a component owner rather than treating every use-prefixed utility as a component.
    fn in_component(&self, call: &CallExpression<'a>) -> bool {
        for parent in self.semantic.nodes().ancestor_kinds(call.node_id.get()) {
            match parent {
                AstKind::Function(function) => {
                    // A named default export is a component only by its name.
                    let named_default = function.id.is_some()
                        && matches!(
                            self.semantic
                                .nodes()
                                .ancestor_kinds(function.node_id.get())
                                .next(),
                            Some(AstKind::ExportDefaultDeclaration(_))
                        );
                    if function
                        .id
                        .as_ref()
                        .is_some_and(|id| component_name(id.name.as_str()))
                        || (!named_default && self.component_binding(function.node_id.get()))
                        || function.body.as_ref().is_some_and(|body| returns_jsx(body))
                    {
                        return true;
                    }
                }
                AstKind::ArrowFunctionExpression(function) => {
                    let jsx = match &function.body {
                        oxc_ast::ast::ArrowFunctionBody::FunctionBody(body) => returns_jsx(body),
                        body => body.as_expression().is_some_and(jsx_result),
                    };
                    if jsx || self.component_binding(function.node_id.get()) {
                        return true;
                    }
                }
                AstKind::Class(class) => return self.component_class(class),
                _ => {}
            }
        }
        false
    }
}

/// What to say about one hook: the class member that replaces it, or how a foreign one is kept out;
/// and the mask that allows it, ready to paste.
fn message(module: &str, name: &str) -> String {
    if HookPolicy::default().reports_module(module) {
        return format!(
            "{name}() is a hook, and a component that needs one is an AntiHookComponent: \
             state and @bind methods, this.useCarburetor, this.useComputed and \
             this.useResource in render, this.useEffect in useEffects. To keep it, allow it: \
             \"allow\": [\"{module}#{name}\"]."
        );
    }

    let place = if module == SAME_FILE {
        "this file".to_string()
    } else {
        format!("\"{module}\"")
    };

    format!(
        "{name}() of {place} is a hook, and this project keeps hooks out of components. Move what it \
         does into an AntiHookComponent or a store, or allow it: \"allow\": [\"{module}#{name}\"]."
    )
}

impl<'a> Visit<'a> for Check<'a, '_> {
    fn visit_call_expression(&mut self, call: &CallExpression<'a>) {
        if let Some(origin) = self.bindings.call_origin(&call.callee, self.semantic) {
            if is_hook_name(origin.name)
                && self.policy.reports(origin.module, origin.name)
                && self.in_component(call)
            {
                self.diagnostics.push(report(
                    self.source,
                    call.span.start,
                    RULE,
                    message(origin.module, origin.name),
                ));
            }
        }
        walk::walk_call_expression(self, call);
    }
}

/// Runs the rule over one parsed file with its default options.
pub fn check(program: &Program<'_>, source: &Source<'_>, bases: &Bases) -> Vec<Diagnostic> {
    let semantic = build_semantic(program);

    let origins = Origins::from_program(program);

    check_with_semantic(
        program,
        source,
        &semantic,
        &origins,
        bases,
        &HookPolicy::default(),
    )
}

/// Runs the rule with a semantic pass shared across rules.
pub(in crate::rules) fn check_with_semantic<'a>(
    program: &Program<'a>,
    source: &Source<'_>,
    semantic: &Semantic<'a>,
    origins: &Origins<'a>,
    bases: &Bases,
    policy: &HookPolicy<'_>,
) -> Vec<Diagnostic> {
    if !may_hold_hooks(program, policy) {
        return Vec::new();
    }
    let mut check = Check {
        source,
        semantic,
        bases,
        bindings: origins,
        policy,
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
    fn named_react_aliases_are_reported_only_in_components() {
        let source = "import {useState as state, useMemo as memo} from 'react';\n\
        function utility() { return state(0); }\n\
        function Widget() {\n\
            const [value] = state(0);\n\
            return <p>{memo(() => value, [value])}</p>;\n\
        }";
        assert_eq!(lines(&diagnose(source, check)), [4, 5]);
    }

    #[test]
    fn namespaces_aliases_and_literal_members_keep_react_provenance() {
        let source = "import * as R from 'react';\n\
        const Alias = R;\n\
        const ref = Alias.useRef;\n\
        const Widget = () => {\n\
            ref(null);\n\
            Alias['useEffect'](() => {}, []);\n\
            return <p/>;\n\
        };";
        assert_eq!(lines(&diagnose(source, check)), [5, 6]);
    }

    #[test]
    fn local_shadowing_and_unrelated_use_named_functions_are_not_react() {
        let source = "import React, {useState} from 'react';\n\
        import {useEffect} from 'other-library';\n\
        function Widget(useState: (v: number) => number) {\n\
            useState(0); useEffect();\n\
            function Child(React: {useRef: () => void}) { React.useRef(); return <p/>; }\n\
            return <Child/>;\n\
        }";
        assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
    }

    #[test]
    fn the_hooks_of_the_interop_entry_are_hooks_too() {
        let source = "import {useCarburetorValue, useComputedValue as read} from '@react-carburetor/core/interop';\n\
        function Widget() {\n\
            const count = useCarburetorValue(store, selectCount);\n\
            return <p>{count}{read(total)}</p>;\n\
        }\n\
        function useTotal() { return read(total); }";
        assert_eq!(lines(&diagnose(source, check)), [3, 4]);
    }

    #[test]
    fn the_interop_entry_is_allowed_by_mask_while_react_stays_reported() {
        let source = "import {useState} from 'react';
import {useCarburetorValue, useComputedValue as read} from '@react-carburetor/core/interop';
function Widget() {
    useState(0);
    useCarburetorValue(store, selectCount);
    return <p>{read(total)}</p>;
}";
        for (allow, expected) in [
            ("@react-carburetor/core/interop", vec![4]),
            ("@react-carburetor/core/interop#*", vec![4]),
            ("@react-carburetor/*", vec![4]),
            ("@react-carburetor/core/interop#useCarburetorValue", vec![4, 6]),
        ] {
            let options = format!(r#"{{"allow": ["{allow}"]}}"#);

            assert_eq!(lines(&diagnose_options(source, &options)), expected, "{allow}");
        }
    }

    /// Runs the rule with the options a config file would give it.
    fn diagnose_options(source: &str, options: &str) -> Vec<Diagnostic> {
        let config = crate::config::parse(&format!(
            r#"{{"rules": {{"no-react-hooks-in-components": ["error", {options}]}}}}"#
        ))
        .unwrap();
        let allocator = oxc_allocator::Allocator::default();
        let parsed =
            oxc_parser::Parser::new(&allocator, source, oxc_span::SourceType::tsx()).parse();
        let semantic = build_semantic(&parsed.program);
        let origins = Origins::from_program(&parsed.program);

        check_with_semantic(
            &parsed.program,
            &Source::new(std::path::Path::new("fixture.tsx"), source),
            &semantic,
            &origins,
            &Bases::default(),
            &config.hook_policy(),
        )
    }

    const FOREIGN: &str = "import {useNavigate} from 'react-router-dom';
import useTheme from './hooks/useTheme';
import {useId} from 'react';
import * as Query from '@tanstack/react-query';
function useOwn() { return useTheme(); }
const useArrow = () => 1;
function Widget() {
    useNavigate();
    useTheme();
    useId();
    Query.useQuery({});
    useOwn();
    useArrow();
    return <p/>;
}";

    #[test]
    fn a_foreign_hook_is_reported_only_when_its_module_is_covered() {
        assert_eq!(lines(&diagnose(FOREIGN, check)), [10]);
        assert_eq!(
            lines(&diagnose_options(FOREIGN, r#"{"modules": ["*"]}"#)),
            [8, 9, 10, 11, 12, 13]
        );
        assert_eq!(
            lines(&diagnose_options(FOREIGN, r#"{"modules": ["react", "@tanstack/*"]}"#)),
            [10, 11]
        );
        assert_eq!(
            lines(&diagnose_options(FOREIGN, r#"{"modules": ["./*"]}"#)),
            [9]
        );
        assert_eq!(
            lines(&diagnose_options(FOREIGN, r#"{"modules": ["."]}"#)),
            [12, 13]
        );
    }

    #[test]
    fn allow_exempts_hooks_by_module_and_by_name() {
        for (allow, expected) in [
            (r#"["react-router-dom"]"#, vec![9, 10, 11, 12, 13]),
            (
                r#"["react-router*#useNavigate", "@tanstack/*#use*Query"]"#,
                vec![9, 10, 12, 13],
            ),
            (r#"["*#useId", "./hooks/*"]"#, vec![8, 11, 12, 13]),
            (r#"[".#useOwn"]"#, vec![8, 9, 10, 11, 13]),
            (r#"["*"]"#, vec![]),
        ] {
            let options = format!(r#"{{"modules": ["*"], "allow": {allow}}}"#);

            assert_eq!(lines(&diagnose_options(FOREIGN, &options)), expected, "{allow}");
        }

        assert_eq!(
            lines(&diagnose_options(FOREIGN, r#"{"allow": ["react#useId"]}"#)),
            [] as [usize; 0]
        );
    }

    #[test]
    fn a_foreign_hook_keeps_its_module_and_exported_name() {
        let source = "import {useQuery as load} from '@tanstack/react-query';
import type {useGhost} from 'types-only';
import store, {useDispatch} from 'store';
const Router = require('react-router-dom');
const {useParams: params} = Router;
function Widget({useLater}) {
    load();
    Router.useNavigate();
    params();
    store.useStore();
    useDispatch();
    useLater();
    useGhost();
    this.useOwn();
    return <p/>;
}";
        let all = r#"{"modules": ["*"]}"#;

        assert_eq!(lines(&diagnose_options(source, all)), [7, 8, 9, 10, 11]);
        assert_eq!(
            lines(&diagnose_options(
                source,
                r#"{"modules": ["*"], "allow": ["*#useQuery", "react-router-dom#useParams", "store"]}"#
            )),
            [8]
        );
        // Alone in the file, a required module is found without an import declaration.
        assert_eq!(
            lines(&diagnose_options(
                "const {useParams} = require('react-router-dom');\nfunction Page() { useParams(); return <p/>; }",
                r#"{"modules": ["react-router-*"]}"#
            )),
            [2]
        );
    }

    #[test]
    fn the_message_of_a_foreign_hook_gives_the_mask_that_allows_it() {
        let rows = diagnose_options(FOREIGN, r#"{"modules": ["react-router-dom"]}"#);

        assert_eq!(rows.len(), 1);
        assert!(rows[0]
            .message
            .contains(r#""allow": ["react-router-dom#useNavigate"]"#));
    }

    #[test]
    fn the_message_of_a_default_hook_names_the_class_api_and_the_mask() {
        let source = "import {useMemo} from 'react';
import {useCarburetorValue as read} from '@react-carburetor/core/interop';
function Widget() { useMemo(build, []); return <p>{read(store, select)}</p>; }";
        let rows = diagnose(source, check);

        assert_eq!(rows.len(), 2);
        for (row, mask) in rows.iter().zip([
            "react#useMemo",
            "@react-carburetor/core/interop#useCarburetorValue",
        ]) {
            assert!(row.message.contains("AntiHookComponent"));
            assert!(row.message.contains(&format!(r#""allow": ["{mask}"]"#)));

            // The mask the message gives does allow the hook.
            let options = format!(r#"{{"allow": ["{mask}"]}}"#);
            assert_eq!(diagnose_options(source, &options).len(), 1);
        }
    }

    #[test]
    fn memo_forward_ref_and_anonymous_default_components_are_checked() {
        let source = "import {memo as wrap, forwardRef as forward, useId as id} from 'react';\n\
        const first = wrap(() => { id(); return null; });\n\
        const second = forward(function(props, ref) { id(); return null; });\n\
        export default () => { id(); return null; };";
        assert_eq!(lines(&diagnose(source, check)), [2, 3, 4]);
    }

    #[test]
    fn named_default_export_hooks_are_not_components() {
        let source = "import {useId as id} from 'react';
        export default function useCounter() { id(); return null; }";
        assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
        let source = "import {useId as id} from 'react';
        export default function Counter() { id(); return null; }";
        assert_eq!(lines(&diagnose(source, check)), [2]);
    }

    #[test]
    fn jsx_returning_functions_and_react_use_are_checked() {
        let source = "import React from 'react';\n\
        const render = () => { React.use(resource); return <p/>; };\n\
        function widget() { React.useTransition(); if (visible) return <p/>; return null; }";
        assert_eq!(lines(&diagnose(source, check)), [2, 3]);
    }

    #[test]
    fn class_component_react_hooks_do_not_confuse_instance_read_apis() {
        let source = "import React from 'react';\n\
        class Widget extends AntiHookComponent {\n\
            render() { React.useState(0); this.useCarburetor(store); return <p/>; }\n\
            helper() { this.useState(); }\n\
        }";
        assert_eq!(lines(&diagnose(source, check)), [3]);
    }

    #[test]
    fn mutable_reassignment_type_imports_and_dynamic_members_are_not_guessed() {
        let source = "import React, {useState} from 'react';\n\
        import type {useRef} from 'react';\n\
        let state = useState; state = unrelated;\n\
        function Widget() { state(0); useRef(); React[method](); return <p/>; }";
        assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
    }

    #[test]
    fn escaped_react_module_and_hook_names_preserve_import_identity() {
        let source = r"import {use\u0053tate as state} from '\u0072eact';
        function Widget() { state(0); return <p/>; }";
        assert_eq!(lines(&diagnose(source, check)), [2]);
    }

    #[test]
    fn aliased_hook_diagnostics_point_to_the_exact_callee() {
        let source = r"import {useSyncExternalStore as read} from 'react';
function Widget() {
    read(subscribe, snapshot);
    return <p/>;
}";
        let rows = diagnose(source, check);
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].rule, RULE);
        assert_eq!((rows[0].line, rows[0].column), (3, 5));
    }

    #[test]
    fn commonjs_namespaces_and_destructured_react_bindings_are_checked() {
        let source = r"const React = require('react');
const {useState: state, useMemo: memo} = React;
function Widget() {
    state(0);
    memo(() => 1, []);
    React.useRef(null);
    return <p/>;
}";
        assert_eq!(lines(&diagnose(source, check)), [4, 5, 6]);
    }

    #[test]
    fn a_locally_shadowed_require_is_not_assumed_to_load_react() {
        let source = r"function require(name) { return custom; }
const React = require('react');
function Widget() { React.useState(0); return <p/>; }";
        assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
    }

    #[test]
    fn aliased_react_component_classes_preserve_component_ownership() {
        let source = r"import {Component as Base, useState} from 'react';
class Widget extends Base {
    render() { useState(0); return null; }
}";
        assert_eq!(lines(&diagnose(source, check)), [3]);
    }
}
