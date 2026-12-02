use super::*;
use crate::config::{Config, Severity};
use crate::fix;
use crate::rules::support::testing::{diagnose, lines};

/// The source after applying whatever fixes the rule suggested, when all of them apply.
fn fixed(text: &str) -> String {
    let diagnostics = diagnose(text, check);
    let fixes = diagnostics
        .iter()
        .filter_map(|diagnostic| diagnostic.fix.as_ref());

    fix::apply(text, fixes.collect()).expect("every case here expects its fixes to apply")
}

/// Every kind of declaration the rule covers, with the name its message gives.
const DECLARATIONS: [(&str, &str); 18] = [
    ("function add() {}", "add"),
    ("class Box {}", "Box"),
    ("type Id = string;", "Id"),
    ("interface Shape { size: number }", "Shape"),
    ("enum Color { Red }", "Color"),
    ("const limit = 3;", "limit"),
    ("let counter = 0;", "counter"),
    ("const config = { retries: 3 };", "config"),
    ("const double = (n: number) => n * 2;", "double"),
    ("export function add() {}", "add"),
    ("export class Box {}", "Box"),
    ("export type Id = string;", "Id"),
    ("export interface Shape { size: number }", "Shape"),
    ("export enum Color { Red }", "Color"),
    ("export const limit = 3;", "limit"),
    ("export default function () {}", "function"),
    ("export default class {}", "class"),
    ("export default { retries: 3 };", "default export"),
];

#[test]
fn the_rule_id_is_prefixed_and_the_rule_is_off_by_default() {
    assert_eq!(RULE, "carburetor/require-blank-line-before-tsdoc");
    assert_eq!(
        Config::from_json("{}").unwrap().severity(RULE),
        Severity::Off
    );
}

#[test]
fn a_doc_right_under_code_is_reported_for_every_kind_of_declaration() {
    for (declaration, name) in DECLARATIONS {
        let source = format!("const before = 1;\n/** Doc. */\n{declaration}");
        let found = diagnose(&source, check);

        assert_eq!(lines(&found), [2], "{declaration}");
        assert_eq!(found[0].column, 1, "{declaration}");
        assert_eq!(
            found[0].message,
            format!("Put a blank line before the TSDoc comment of '{name}'."),
            "{declaration}"
        );
    }
}

#[test]
fn a_blank_line_above_the_doc_passes_for_every_kind_of_declaration() {
    for (declaration, _) in DECLARATIONS {
        let source = format!("const before = 1;\n\n/** Doc. */\n{declaration}");

        assert_eq!(
            lines(&diagnose(&source, check)),
            [] as [usize; 0],
            "{declaration}"
        );
    }
}

#[test]
fn the_fix_adds_the_blank_line_for_every_kind_and_leaves_nothing_to_report() {
    for (declaration, _) in DECLARATIONS {
        let source = format!("const before = 1;\n/** Doc. */\n{declaration}");
        let expected = format!("const before = 1;\n\n/** Doc. */\n{declaration}");
        let repaired = fixed(&source);

        assert_eq!(repaired, expected, "{declaration}");
        assert_eq!(
            lines(&diagnose(&repaired, check)),
            [] as [usize; 0],
            "{declaration}"
        );
    }
}

#[test]
fn a_doc_at_the_top_of_the_file_needs_nothing_above_it() {
    for source in [
        "/** Doc. */\nfunction f() {}",
        "\n\n/** Doc. */\nfunction f() {}",
        "  /** Doc. */\n  function f() {}",
    ] {
        assert_eq!(
            lines(&diagnose(source, check)),
            [] as [usize; 0],
            "{source:?}"
        );
    }
}

#[test]
fn a_doc_that_opens_a_block_needs_nothing_above_it() {
    let function_body = "function outer() {\n    /** Inner. */\n    const x = 1;\n    return x;\n}";
    let namespace = "namespace Shapes {\n    /** A. */\n    export const a = 1;\n}";
    let case_label =
        "switch (value) {\n    case 1:\n        /** Doc. */\n        const a = 1;\n        break;\n}";

    for source in [function_body, namespace, case_label] {
        assert_eq!(
            lines(&diagnose(source, check)),
            [] as [usize; 0],
            "{source}"
        );
    }
}

#[test]
fn a_doc_after_a_sibling_statement_in_a_block_is_reported_where_it_sits() {
    let source =
        "function outer() {\n    const a = 1;\n    /** Inner. */\n    const x = 2;\n    return a + x;\n}";

    let found = diagnose(source, check);

    assert_eq!(lines(&found), [3]);
    assert_eq!(found[0].column, 5);
    assert_eq!(
        fixed(source),
        "function outer() {\n    const a = 1;\n\n    /** Inner. */\n    const x = 2;\n    return a + x;\n}"
    );
}

#[test]
fn a_doc_in_a_namespace_after_a_sibling_is_reported_and_fixed_without_indenting_the_blank_line() {
    let source =
        "namespace N {\n    export const a = 1;\n    /** Doc. */\n    export const b = 2;\n}";

    assert_eq!(lines(&diagnose(source, check)), [3]);
    assert_eq!(
        fixed(source),
        "namespace N {\n    export const a = 1;\n\n    /** Doc. */\n    export const b = 2;\n}"
    );
}

#[test]
fn code_of_any_kind_directly_above_the_doc_is_reported() {
    for above in [
        "import a from 'a';",
        "function a() {}",
        "class A {}",
        "foo();",
        "// A line comment.",
        "/* A block comment. */",
    ] {
        let source = format!("{above}\n/** Doc. */\nexport const b = 1;");

        assert_eq!(lines(&diagnose(&source, check)), [2], "{above}");
    }
}

#[test]
fn any_amount_of_blank_space_counts_as_a_blank_line() {
    for gap in ["\n\n", "\n   \t\n", "\n\n\n\n", "\n \n \n"] {
        let source = format!("const a = 1;{gap}/** Doc. */\nfunction f() {{}}");

        assert_eq!(
            lines(&diagnose(&source, check)),
            [] as [usize; 0],
            "{gap:?}"
        );
    }
}

#[test]
fn windows_line_endings_are_read_and_fixed_in_kind() {
    let blank = "const a = 1;\r\n\r\n/** Doc. */\r\nfunction f() {}";
    let touching = "const a = 1;\r\n/** Doc. */\r\nfunction f() {}";

    assert_eq!(lines(&diagnose(blank, check)), [] as [usize; 0]);
    assert_eq!(lines(&diagnose(touching, check)), [2]);
    assert_eq!(fixed(touching), blank);
}

#[test]
fn a_doc_on_the_line_of_the_code_before_it_is_not_a_block_of_its_own() {
    let source = "const a = 1; /** Doc. */ const b = 2;";

    assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
}

#[test]
fn only_tsdoc_blocks_are_checked() {
    for comment in ["/* Plain. */", "// Line.", "/**/", "/*! Banner. */"] {
        let source = format!("const a = 1;\n{comment}\nfunction f() {{}}");

        assert_eq!(
            lines(&diagnose(&source, check)),
            [] as [usize; 0],
            "{comment}"
        );
    }
}

#[test]
fn a_declaration_without_a_doc_is_left_alone() {
    let source = "const a = 1;\nfunction f() {}\nclass C {}\ntype T = string;";

    assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
}

#[test]
fn class_members_are_not_declarations_of_this_rule() {
    let source = "class Box {\n    size = 1;\n    /** Grows. */\n    grow(): void {}\n}";

    assert_eq!(lines(&diagnose(source, check)), [] as [usize; 0]);
}

#[test]
fn statements_that_declare_nothing_are_not_covered() {
    for source in [
        "const a = 1;\n/** Doc. */\nexport { a };",
        "foo();\n/** Doc. */\nbar(() => {});",
    ] {
        assert_eq!(
            lines(&diagnose(source, check)),
            [] as [usize; 0],
            "{source}"
        );
    }
}

#[test]
fn a_doc_split_from_its_declaration_by_a_blank_line_is_still_checked() {
    let source = "const a = 1;\n/** Doc. */\n\nfunction f() {}";

    assert_eq!(lines(&diagnose(source, check)), [2]);
}

#[test]
fn a_variable_is_named_by_its_first_plain_identifier() {
    let multiple = diagnose(
        "const a = 1;\n/** Doc. */\nconst first = 1, second = 2;",
        check,
    );
    let pattern = diagnose("const a = 1;\n/** Doc. */\nconst { x, y } = source;", check);

    assert_eq!(
        multiple[0].message,
        "Put a blank line before the TSDoc comment of 'first'."
    );
    assert_eq!(
        pattern[0].message,
        "Put a blank line before the TSDoc comment of 'variable'."
    );
}

#[test]
fn several_violations_in_one_file_are_all_reported_and_fixed_together() {
    let source = "const a = 1;\n/** A. */\nconst b = 2;\n/** B. */\nconst c = 3;";

    assert_eq!(lines(&diagnose(source, check)), [2, 4]);
    assert_eq!(
        fixed(source),
        "const a = 1;\n\n/** A. */\nconst b = 2;\n\n/** B. */\nconst c = 3;"
    );
}

#[test]
fn every_report_carries_a_fix_that_only_inserts() {
    let source = "const a = 1;\n/** A. */\nconst b = 2;";
    let found = diagnose(source, check);
    let fix = found[0].fix.as_ref().expect("the rule can always fix it");

    assert_eq!(fix.start, fix.end);
    assert_eq!(fix.text, "\n");
}

#[test]
fn a_comment_above_is_code_above_even_when_it_ends_in_a_brace_or_a_colon() {
    for above in ["// Note:", "// Open {", "/* Open { */"] {
        let source = format!(
            "const a = 1;
{above}
/** Doc. */
function f() {{}}"
        );

        assert_eq!(lines(&diagnose(&source, check)), [3], "{above}");
    }
}
