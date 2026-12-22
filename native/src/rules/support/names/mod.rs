//! Reading names out of the AST, and only the ones that are knowable statically.
//!
//! A computed key or a computed member name is built at runtime, so a rule cannot reason about it;
//! every function here answers `None` in that case rather than guessing, because a report a reader
//! cannot verify is worse than no report.

pub mod origins;

use oxc_ast::ast::{CallExpression, Expression, IdentifierReference, PropertyKey};
use oxc_semantic::{Semantic, SymbolId};

use origins::Origins;

/// The method name in `something.name(...)`, given the call's callee.
pub fn member_call_name<'a>(callee: &'a Expression<'a>) -> Option<&'a str> {
    match callee {
        Expression::StaticMemberExpression(member) => Some(member.property.name.as_str()),
        _ => None,
    }
}

/// Whether a call was made directly on `this`: `this.useCarburetor()` yes, `a.this` no.
pub fn called_on_this(callee: &Expression<'_>) -> bool {
    match callee {
        Expression::StaticMemberExpression(member) => {
            matches!(member.object, Expression::ThisExpression(_))
        }
        _ => false,
    }
}

/// The object a member call was made on, when it is a plain identifier.
pub fn call_receiver_name<'a>(callee: &'a Expression<'a>) -> Option<&'a str> {
    match callee {
        Expression::StaticMemberExpression(member) => match &member.object {
            Expression::Identifier(identifier) => Some(identifier.name.as_str()),
            _ => None,
        },
        _ => None,
    }
}

/// The name a class member is declared under.
pub fn property_key_name<'a>(key: &'a PropertyKey<'a>) -> Option<&'a str> {
    match key {
        PropertyKey::StaticIdentifier(identifier) => Some(identifier.name.as_str()),
        PropertyKey::StringLiteral(literal) => Some(literal.value.as_str()),
        _ => None,
    }
}

/// The name a base class is referenced by, bare or through a namespace.
pub fn super_class_name<'a>(expression: &'a Expression<'a>) -> Option<&'a str> {
    match expression {
        Expression::Identifier(identifier) => Some(identifier.name.as_str()),
        // `carburetor.AntiHookComponent` — the last segment is the one that names the base.
        Expression::StaticMemberExpression(member) => Some(member.property.name.as_str()),
        _ => None,
    }
}

/// The symbol an identifier reference resolves to through the semantic model, if it was resolved.
pub fn referenced_symbol(
    identifier: &IdentifierReference<'_>,
    semantic: &Semantic<'_>,
) -> Option<SymbolId> {
    identifier
        .reference_id
        .get()
        .and_then(|id| semantic.scoping().get_reference(id).symbol_id())
}

/// The factory a `computed(...)` or `keyedComputed(...)` call names, for the rules about computed
/// bodies. The bare name counts wherever it comes from; a renamed one, a namespace member or a
/// destructured one counts when it is the library's or a project module's. A method of an object of
/// that name belongs to somebody else.
pub fn computed_factory<'a>(
    call: &CallExpression<'a>,
    origins: &Origins<'a>,
    semantic: &Semantic<'a>,
) -> Option<&'static str> {
    const FACTORIES: [&str; 2] = ["computed", "keyedComputed"];

    let bare = match &call.callee {
        Expression::Identifier(identifier) => {
            FACTORIES.into_iter().find(|name| identifier.name == *name)
        }
        _ => None,
    };

    bare.or_else(|| origins.library_name(&call.callee, semantic, &FACTORIES))
}

/// Whether a call is `storeEffect(store, select, effect)` or `storeEffect(computed, effect)`,
/// called by name, under an import alias or through a namespace import
/// (`Engine.storeEffect(...)`), never on `this`.
pub fn is_store_effect<'a>(
    call: &CallExpression<'a>,
    origins: &Origins<'a>,
    semantic: &Semantic<'a>,
) -> bool {
    if !matches!(call.arguments.len(), 2 | 3) {
        return false;
    }

    let spelled = match unwrap_expression(&call.callee) {
        Expression::Identifier(identifier) => identifier.name == "storeEffect",
        callee => member_call_name(callee) == Some("storeEffect") && !called_on_this(callee),
    };

    spelled
        || origins
            .library_name(&call.callee, semantic, &["storeEffect"])
            .is_some()
}

/// The expression with its type-level and syntactic wrappers removed.
pub fn unwrap_expression<'a>(expression: &'a Expression<'a>) -> &'a Expression<'a> {
    match expression {
        Expression::ParenthesizedExpression(expression) => {
            unwrap_expression(&expression.expression)
        }
        Expression::TSAsExpression(expression) => unwrap_expression(&expression.expression),
        Expression::TSSatisfiesExpression(expression) => unwrap_expression(&expression.expression),
        Expression::TSTypeAssertion(expression) => unwrap_expression(&expression.expression),
        Expression::TSNonNullExpression(expression) => unwrap_expression(&expression.expression),
        Expression::TSInstantiationExpression(expression) => {
            unwrap_expression(&expression.expression)
        }
        _ => expression,
    }
}
