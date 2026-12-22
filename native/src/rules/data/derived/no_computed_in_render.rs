//! H38: a computed created while a component renders.
//!
//! `computed(...)` and `keyedComputed(...)` memoize inside the value they return. One created in
//! render is a new value on every render: it evaluates from scratch, and the component drops its
//! subscription to the previous one and files a new one. The output is right, so nothing shows the
//! cost. A callback that runs later, `useMemo` among them, is not render code and is left alone.
//! See docs/hazards.md, H38.

use oxc_ast::ast::{CallExpression, Program};
use oxc_semantic::Semantic;

use crate::rules::report;
use crate::rules::support::bases::Bases;
use crate::rules::support::closures::build_semantic;
use crate::rules::support::names::computed_factory;
use crate::rules::support::names::origins::Origins;
use crate::rules::support::walk::{walk_rule, Context, Rule};
use crate::{Diagnostic, Source};

/// The id this rule reports under; the registry keys its severity by it.
pub const RULE: &str = "carburetor/no-computed-in-render";

struct Check<'a, 's> {
    source: &'s Source<'s>,
    semantic: &'s Semantic<'a>,
    origins: &'s Origins<'a>,
    diagnostics: Vec<Diagnostic>,
}

impl<'a> Rule<'a> for Check<'a, '_> {
    fn finish(&mut self) -> Vec<Diagnostic> {
        std::mem::take(&mut self.diagnostics)
    }

    fn call(&mut self, call: &CallExpression<'a>, context: &Context) {
        if !context.in_render {
            return;
        }

        let Some(factory) = computed_factory(call, self.origins, self.semantic) else {
            return;
        };

        let message = format!(
            "{factory}() in render creates a new value on every render, so nothing is memoized and \
             the component subscribes again each time. Create it once: at module level, as a field \
             of the store, or as a class field. For a value per id, create keyedComputed((read, id) \
             => ...) at module level and read this.useComputed(value(id))."
        );

        self.diagnostics
            .push(report(self.source, call.span.start, RULE, message));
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

    #[test]
    fn both_factories_in_a_class_render_are_reported() {
        let source = "class Row extends AntiHookComponent {
    render() {
        const a = computed((read) => read(store).a);
        const b = keyedComputed((read, id) => read(store).items[id]);
        return <b>{this.useComputed(a)}{this.useComputed(b(1))}</b>;
    }
}
";

        assert_eq!(lines(&diagnose(source, check)), [3, 4]);
    }

    #[test]
    fn a_computed_built_in_a_synchronous_callback_of_render_is_reported() {
        let source = "class List extends AntiHookComponent {
    render() {
        return ids.map((id) => <Row value={computed((read) => read(store)[id])}/>);
    }
}
";

        assert_eq!(lines(&diagnose(source, check)), [3]);
    }

    #[test]
    fn a_function_component_is_render_code() {
        let source = "function Row() {
    const a = computed((read) => read(store).a);
    return <b>{useComputedValue(a)}</b>;
}
";

        assert_eq!(lines(&diagnose(source, check)), [2]);
    }

    #[test]
    fn a_memoized_or_deferred_creation_is_left_alone() {
        let source = "function Row() {
    const a = useMemo(() => computed((read) => read(store).a), []);
    return <b onClick={() => open(computed((read) => read(store).b))}>{useComputedValue(a)}</b>;
}
";

        assert_eq!(lines(&diagnose(source, check)), CLEAN);
    }

    #[test]
    fn module_level_class_fields_and_other_members_are_fine() {
        let source = "const a = computed((read) => read(store).a);
class Row extends AntiHookComponent {
    b = computed((read) => read(store).b);
    build() { return computed((read) => read(store).c); }
    render() { return <b>{this.useComputed(a)}</b>; }
}
";

        assert_eq!(lines(&diagnose(source, check)), CLEAN);
    }

    #[test]
    fn a_renamed_or_namespaced_factory_is_still_a_factory() {
        let source = "import {computed as derive} from '@react-carburetor/core';
import * as Engine from '@react-carburetor/core/engine';
import {keyedComputed as byId} from '../engine';
const {computed: taken} = Engine;
const local = derive;
class Row extends AntiHookComponent {
    render() {
        derive((read) => read(store).a);
        Engine.computed((read) => read(store).a);
        Engine['keyedComputed']((read, id) => id);
        byId((read, id) => id);
        taken((read) => read(store).a);
        return local((read) => read(store).a);
    }
}
";

        assert_eq!(lines(&diagnose(source, check)), [8, 9, 10, 11, 12, 13]);
    }

    #[test]
    fn a_renamed_function_of_another_package_is_left_alone() {
        let source = "import {computed as observed} from 'mobx';
import * as vue from 'vue';
import {computed as derive} from '@react-carburetor/core';
class Row extends AntiHookComponent {
    render() {
        const inner = (derive) => derive(() => 1);
        return <b>{observed(() => 1)}{vue.computed(() => 1)}{inner(run)}</b>;
    }
}
";

        assert_eq!(lines(&diagnose(source, check)), CLEAN);
    }

    #[test]
    fn a_long_chain_of_aliases_is_followed_and_a_cycle_ends() {
        let mut aliases = String::from("import {computed as c0} from '@react-carburetor/core';\n");

        for index in 1..=1000 {
            aliases.push_str(&format!("const c{index} = c{};\n", index - 1));
        }

        aliases.push_str("const a = b;\nconst b = a;\n");

        // Whichever is asked first, the links it walked answer for the next.
        for calls in [["a", "c1000", "c1", "c500"], ["c1", "c500", "c1000", "a"]] {
            let mut source = aliases.clone();

            source.push_str("class Row extends AntiHookComponent {\n    render() {\n");

            for call in calls {
                source.push_str(&format!("        {call}(run);\n"));
            }

            source.push_str("        return null;\n    }\n}\n");

            let reported: Vec<usize> = calls
                .iter()
                .enumerate()
                .filter(|(_, call)| **call != "a")
                .map(|(index, _)| 1006 + index)
                .collect();

            assert_eq!(lines(&diagnose(&source, check)), reported, "{calls:?}");
        }
    }

    #[test]
    fn a_method_named_computed_is_somebody_elses() {
        let source = "class Row extends AntiHookComponent {
    render() { return <b>{style.computed((x) => x)}</b>; }
}
";

        assert_eq!(lines(&diagnose(source, check)), CLEAN);
    }
}
