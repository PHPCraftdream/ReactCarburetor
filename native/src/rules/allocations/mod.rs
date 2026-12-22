//! Rules about allocation hygiene: a closure rebuilt on every call that the class could own as a
//! method instead, code that needs no class at all and belongs at module level, and values built
//! from constants on every call.

mod components;
mod hoisting;
pub use components::{no_react_hooks_in_components, prefer_function_component};
pub use hoisting::{no_closure_in_update, require_hoisted_constant};
pub mod require_method_for_closure;
pub mod require_module_function;
