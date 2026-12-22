//! Where a called name comes from: which module exported it and under what name, resolved by symbol.

use std::cell::RefCell;
use std::collections::HashMap;

use oxc_ast::ast::{
    Argument, BindingPattern, CallExpression, Expression, ImportDeclarationSpecifier,
    ImportOrExportKind, ModuleExportName, Program, PropertyKey, Statement,
};
use oxc_ast::AstKind;
use oxc_semantic::{ReferenceFlags, Semantic, SymbolId};

use crate::config::SAME_FILE;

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
pub struct Origin<'a> {
    pub module: &'a str,
    pub name: &'a str,
}

/// Where reading an expression or a declaration leads, and the members then taken from that,
/// outermost first.
struct Step<'a> {
    next: Next<'a>,
    members: Vec<&'a str>,
}

enum Next<'a> {
    /// An origin known at once.
    Found(Binding<'a>),
    /// Another symbol to follow.
    Symbol(SymbolId),
}

/// The origin after taking `members`, listed outermost first, from `binding`.
fn taken<'a>(binding: Option<Binding<'a>>, members: &[&'a str]) -> Option<Binding<'a>> {
    members
        .iter()
        .rev()
        .try_fold(binding?, |binding, name| binding.member(name))
}

/// The imports of one file, through which a called name is followed back to where it came from.
/// One index serves every rule that asks, so each symbol is followed once per file.
pub struct Origins<'a> {
    values: HashMap<SymbolId, Binding<'a>>,
    /// What each local symbol followed so far stands for; `None` also while it is being followed,
    /// which is how a cycle of aliases ends.
    followed: RefCell<HashMap<SymbolId, Option<Binding<'a>>>>,
}

/// Static `CommonJS` provenance; a locally shadowed require is not the module loader.
pub fn required_module<'a>(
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

/// This library, and a module of the project itself, which may re-export it. Another package's
/// function of the same name is somebody else's once it is renamed.
fn may_be_library(module: &str) -> bool {
    module == "@react-carburetor/core"
        || module.starts_with("@react-carburetor/core/")
        || module.starts_with(['.', '/', '~', '#'])
        || module.starts_with("@/")
}

impl<'a> Origins<'a> {
    /// Keeps symbol identities, so local shadowing never inherits an imported name's identity.
    pub fn from_program(program: &Program<'a>) -> Self {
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
        Self {
            values,
            followed: RefCell::new(HashMap::new()),
        }
    }

    /// What a step stands for. Aliases are followed in a loop, so no chain is too long for them, and
    /// a symbol met again while it is being followed ends a cycle as unknown.
    fn follow(&self, step: Step<'a>, semantic: &Semantic<'a>) -> Option<Binding<'a>> {
        let Step {
            mut next,
            members: outer,
        } = step;
        // The symbols walked through, each with the members it takes from what the next stands for.
        let mut links = Vec::new();
        let mut found = loop {
            let symbol = match next {
                Next::Found(binding) => break Some(binding),
                Next::Symbol(symbol) => symbol,
            };
            if let Some(binding) = self.values.get(&symbol) {
                break Some(*binding);
            }
            if let Some(known) = self.followed.borrow().get(&symbol) {
                break *known;
            }
            self.followed.borrow_mut().insert(symbol, None);
            let Some(step) = self.declaration(symbol, semantic) else {
                break None;
            };
            links.push((symbol, step.members));
            next = step.next;
        };

        for (symbol, members) in links.into_iter().rev() {
            found = taken(found, &members);
            self.followed.borrow_mut().insert(symbol, found);
        }

        taken(found, &outer)
    }

    /// What a local symbol's own declaration leads to: a function this file declares, or an alias;
    /// nothing when it is written again.
    fn declaration(&self, symbol: SymbolId, semantic: &Semantic<'a>) -> Option<Step<'a>> {
        if semantic
            .scoping()
            .get_resolved_references(symbol)
            .any(|reference| reference.flags().contains(ReferenceFlags::Write))
        {
            return None;
        }
        let local = |name: &'a str| Step {
            next: Next::Found(Binding {
                module: SAME_FILE,
                export: Export::Named(name),
            }),
            members: Vec::new(),
        };
        let declaration = match semantic.symbol_declaration(symbol).kind() {
            AstKind::Function(function) => {
                return Some(local(function.id.as_ref()?.name.as_str()));
            }
            AstKind::VariableDeclarator(declaration) => declaration,
            _ => return None,
        };
        let value = declaration.init.as_ref()?;
        if let Some(name) = declaration.id.get_binding_identifier() {
            return match value.get_inner_expression() {
                Expression::ArrowFunctionExpression(_) | Expression::FunctionExpression(_) => {
                    Some(local(name.name.as_str()))
                }
                _ => Self::read(value, semantic, Vec::new()),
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
        Self::read(value, semantic, vec![name])
    }

    /// Strips the member accesses off an expression, down to what they are taken from.
    fn read(
        mut expression: &Expression<'a>,
        semantic: &Semantic<'a>,
        mut members: Vec<&'a str>,
    ) -> Option<Step<'a>> {
        loop {
            expression = match expression.get_inner_expression() {
                Expression::Identifier(identifier) => {
                    let symbol = identifier
                        .reference_id
                        .get()
                        .and_then(|id| semantic.scoping().get_reference(id).symbol_id())?;
                    let next = Next::Symbol(symbol);
                    return Some(Step { next, members });
                }
                Expression::StaticMemberExpression(member) => {
                    members.push(member.property.name.as_str());
                    &member.object
                }
                Expression::ComputedMemberExpression(member) => {
                    let Expression::StringLiteral(name) = member.expression.get_inner_expression()
                    else {
                        return None;
                    };
                    members.push(name.value.as_str());
                    &member.object
                }
                Expression::CallExpression(call) => {
                    let module = required_module(call, Some(semantic))?;
                    let next = Next::Found(Binding {
                        module,
                        export: Export::Namespace,
                    });
                    return Some(Step { next, members });
                }
                _ => return None,
            };
        }
    }

    /// Resolves named imports, namespace calls and unmodified same-file forwarding aliases.
    pub fn call_origin(
        &self,
        expression: &Expression<'a>,
        semantic: &Semantic<'a>,
    ) -> Option<Origin<'a>> {
        let step = Self::read(expression, semantic, Vec::new())?;
        let Binding { module, export } = self.follow(step, semantic)?;
        match export {
            Export::Named(name) | Export::Default(name) => Some(Origin { module, name }),
            Export::Namespace => None,
        }
    }

    /// Which of `names` a callee stands for under another spelling: an alias, a namespace member or
    /// a destructured one, of this library or of a project module that may re-export it.
    pub fn library_name(
        &self,
        expression: &Expression<'a>,
        semantic: &Semantic<'a>,
        names: &[&'static str],
    ) -> Option<&'static str> {
        // A member names the export itself, so one of another name needs no following.
        let other_member = expression
            .get_inner_expression()
            .as_member_expression()
            .and_then(|member| member.static_property_name())
            .is_some_and(|property| names.iter().all(|name| *name != property));

        if other_member {
            return None;
        }

        let origin = self.call_origin(expression, semantic)?;

        names
            .iter()
            .copied()
            .find(|name| *name == origin.name)
            .filter(|_| may_be_library(origin.module))
    }

    /// The React export a name stands for, such as `memo` or `Component`.
    pub fn react_export(
        &self,
        expression: &Expression<'a>,
        semantic: &Semantic<'a>,
    ) -> Option<&'a str> {
        self.call_origin(expression, semantic)
            .filter(|origin| origin.module == "react")
            .map(|origin| origin.name)
    }
}
