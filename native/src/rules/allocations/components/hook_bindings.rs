//! Where a called name comes from: which module exported it and under what name, resolved by symbol.

use std::collections::HashMap;

use oxc_ast::ast::{
    Argument, BindingPattern, CallExpression, Expression, ImportDeclarationSpecifier,
    ImportOrExportKind, ModuleExportName, Program, PropertyKey, Statement,
};
use oxc_ast::AstKind;
use oxc_ast_visit::{walk, Visit};
use oxc_semantic::{ReferenceFlags, Semantic, SymbolId};

use crate::config::{HookPolicy, SAME_FILE};

/// React reserves `use` and use-prefixed camel-case exports for hook-style functions.
pub(super) fn is_hook_name(name: &str) -> bool {
    name == "use"
        || name
            .strip_prefix("use")
            .and_then(|tail| tail.as_bytes().first())
            .is_some_and(|first| first.is_ascii_uppercase() || first.is_ascii_digit())
}

#[derive(Clone, Copy)]
enum Export<'a> {
    Namespace,
    /// A default import: a namespace for member access, and callable under its local name.
    Default(&'a str),
    Named(&'a str),
}

#[derive(Clone, Copy)]
struct Binding<'a> {
    module: &'a str,
    export: Export<'a>,
}

impl<'a> Binding<'a> {
    fn member(self, name: &'a str) -> Option<Binding<'a>> {
        (!matches!(self.export, Export::Named(_))).then_some(Binding {
            module: self.module,
            export: Export::Named(name),
        })
    }
}

/// The module a called function belongs to, and the name it has there.
pub(super) struct Origin<'a> {
    pub(super) module: &'a str,
    pub(super) name: &'a str,
}

pub(super) struct HookBindings<'a> {
    values: HashMap<SymbolId, Binding<'a>>,
}

/// Static `CommonJS` provenance; a locally shadowed require is not the module loader.
fn required_module<'a>(
    call: &CallExpression<'a>,
    semantic: Option<&Semantic<'_>>,
) -> Option<&'a str> {
    let Expression::Identifier(identifier) = call.callee.get_inner_expression() else {
        return None;
    };
    let [Argument::StringLiteral(module)] = call.arguments.as_slice() else {
        return None;
    };
    let is_loader = identifier.name == "require"
        && semantic.is_none_or(|semantic| {
            identifier
                .reference_id
                .get()
                .and_then(|id| semantic.scoping().get_reference(id).symbol_id())
                .is_none()
        });

    is_loader.then_some(module.value.as_str())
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

impl<'a> HookBindings<'a> {
    /// Keeps symbol identities, so local shadowing never inherits an imported hook's identity.
    pub(super) fn from_program(program: &'a Program<'a>) -> Self {
        let mut values = HashMap::new();
        for statement in &program.body {
            let Statement::ImportDeclaration(import) = statement else {
                continue;
            };
            if import.import_kind != ImportOrExportKind::Value {
                continue;
            }
            for specifier in import.specifiers.iter().flatten() {
                let (local, export) = match specifier {
                    ImportDeclarationSpecifier::ImportSpecifier(specifier) => {
                        if specifier.import_kind != ImportOrExportKind::Value {
                            continue;
                        }
                        let name = match &specifier.imported {
                            ModuleExportName::IdentifierName(name) => name.name.as_str(),
                            ModuleExportName::IdentifierReference(name) => name.name.as_str(),
                            ModuleExportName::StringLiteral(name) => name.value.as_str(),
                        };
                        (&specifier.local, Export::Named(name))
                    }
                    ImportDeclarationSpecifier::ImportDefaultSpecifier(specifier) => (
                        &specifier.local,
                        Export::Default(specifier.local.name.as_str()),
                    ),
                    ImportDeclarationSpecifier::ImportNamespaceSpecifier(specifier) => {
                        (&specifier.local, Export::Namespace)
                    }
                };
                if let Some(symbol) = local.symbol_id.get() {
                    let module = import.source.value.as_str();
                    values.insert(symbol, Binding { module, export });
                }
            }
        }
        Self { values }
    }

    /// What an identifier stands for: an import, a hook this file declares, or an alias of either.
    fn declared(
        &self,
        symbol: SymbolId,
        semantic: &Semantic<'a>,
        next: usize,
    ) -> Option<Binding<'a>> {
        if let Some(binding) = self.values.get(&symbol) {
            return Some(*binding);
        }
        if semantic
            .scoping()
            .get_resolved_references(symbol)
            .any(|reference| reference.flags().contains(ReferenceFlags::Write))
        {
            return None;
        }
        let own_hook = |name: &'a str| {
            is_hook_name(name).then_some(Binding {
                module: SAME_FILE,
                export: Export::Named(name),
            })
        };
        let declaration = match semantic.symbol_declaration(symbol).kind() {
            AstKind::Function(function) => return own_hook(function.id.as_ref()?.name.as_str()),
            AstKind::VariableDeclarator(declaration) => declaration,
            _ => return None,
        };
        let value = declaration.init.as_ref()?;
        if let Some(name) = declaration.id.get_binding_identifier() {
            return match value.get_inner_expression() {
                Expression::ArrowFunctionExpression(_) | Expression::FunctionExpression(_) => {
                    own_hook(name.name.as_str())
                }
                _ => self.origin(value, semantic, next),
            };
        }
        let BindingPattern::ObjectPattern(pattern) = &declaration.id else {
            return None;
        };
        let property = pattern.properties.iter().find(|property| {
            property
                .value
                .get_binding_identifier()
                .and_then(|id| id.symbol_id.get())
                == Some(symbol)
        })?;
        let name = match &property.key {
            PropertyKey::StaticIdentifier(name) => name.name.as_str(),
            PropertyKey::StringLiteral(name) => name.value.as_str(),
            _ => return None,
        };
        self.origin(value, semantic, next)?.member(name)
    }

    fn origin(
        &self,
        expression: &Expression<'a>,
        semantic: &Semantic<'a>,
        depth: usize,
    ) -> Option<Binding<'a>> {
        if depth >= 8 {
            return None;
        }
        let next = depth.checked_add(1)?;
        match expression.get_inner_expression() {
            Expression::Identifier(identifier) => {
                let symbol = identifier
                    .reference_id
                    .get()
                    .and_then(|id| semantic.scoping().get_reference(id).symbol_id())?;
                self.declared(symbol, semantic, next)
            }
            Expression::StaticMemberExpression(member) => self
                .origin(&member.object, semantic, next)?
                .member(member.property.name.as_str()),
            Expression::ComputedMemberExpression(member) => {
                let Expression::StringLiteral(name) = member.expression.get_inner_expression()
                else {
                    return None;
                };
                self.origin(&member.object, semantic, next)?
                    .member(name.value.as_str())
            }
            Expression::CallExpression(call) => {
                required_module(call, Some(semantic)).map(|module| Binding {
                    module,
                    export: Export::Namespace,
                })
            }
            _ => None,
        }
    }

    /// Resolves named imports, namespace calls and unmodified same-file forwarding aliases.
    pub(super) fn call_origin(
        &self,
        expression: &Expression<'a>,
        semantic: &Semantic<'a>,
    ) -> Option<Origin<'a>> {
        let Binding { module, export } = self.origin(expression, semantic, 0)?;
        match export {
            Export::Named(name) | Export::Default(name) => Some(Origin { module, name }),
            Export::Namespace => None,
        }
    }

    /// The React export a name stands for, such as `memo` or `Component`.
    pub(super) fn react_export(
        &self,
        expression: &Expression<'a>,
        semantic: &Semantic<'a>,
    ) -> Option<&'a str> {
        self.call_origin(expression, semantic)
            .filter(|origin| origin.module == "react")
            .map(|origin| origin.name)
    }
}
