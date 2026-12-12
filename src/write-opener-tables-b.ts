// Generated from data/conformance/writer-escape-tables.json
// by scripts/generate-writer-tables.ts. Do not edit.

export const OPENER_KINDS_B = [
  {
    "name": "line_first",
    "unit": "line_first_character",
    "candidate": "first_character_of_each_line_of_leaf_block",
    "parser_file": "line-shapes.json",
    "parser_field": "first",
    "predicates": [
      {
        "parser_row": "block_image",
        "opener": "!",
        "value": "!",
        "escape_target": "!",
        "escape_offset": 0
      },
      {
        "parser_row": "heading",
        "opener": "#",
        "value": "#",
        "escape_target": "#",
        "escape_offset": 0
      },
      {
        "parser_row": "heading",
        "opener": "=",
        "value": "=",
        "escape_target": "=",
        "escape_offset": 0
      },
      {
        "parser_row": "display_math",
        "opener": "$",
        "value": "$",
        "escape_target": "$",
        "escape_offset": 0
      },
      {
        "parser_row": "comment_block_closer",
        "opener": "%",
        "value": "%",
        "escape_target": "%",
        "escape_offset": 0
      },
      {
        "parser_row": "comment_block_opener",
        "opener": "%",
        "value": "%",
        "escape_target": "%",
        "escape_offset": 0
      },
      {
        "parser_row": "comment_only",
        "opener": "%",
        "value": "%",
        "escape_target": "%",
        "escape_offset": 0
      },
      {
        "parser_row": "region_marker",
        "opener": "%",
        "value": "%",
        "escape_target": "%",
        "escape_offset": 0
      },
      {
        "parser_row": "abbreviation_definition",
        "opener": "*",
        "value": "*",
        "escape_target": "*",
        "escape_offset": 0
      },
      {
        "parser_row": "bullet",
        "opener": "*",
        "value": "*",
        "escape_target": "*",
        "escape_offset": 0
      },
      {
        "parser_row": "bullet",
        "opener": "-",
        "value": "-",
        "escape_target": "-",
        "escape_offset": 0
      },
      {
        "parser_row": "thematic_break",
        "opener": "*",
        "value": "*",
        "escape_target": "*",
        "escape_offset": 0
      },
      {
        "parser_row": "continuation_row",
        "opener": "+",
        "value": "+",
        "escape_target": "+",
        "escape_offset": 0
      },
      {
        "parser_row": "frontmatter_closer",
        "opener": "-",
        "value": "-",
        "escape_target": "-",
        "escape_offset": 0
      },
      {
        "parser_row": "frontmatter_opener",
        "opener": "-",
        "value": "-",
        "escape_target": "-",
        "escape_offset": 0
      },
      {
        "parser_row": "typed_metadata_opener",
        "opener": "-",
        "value": "-",
        "escape_target": "-",
        "escape_offset": 0
      },
      {
        "parser_row": "description",
        "opener": ":",
        "value": ":",
        "escape_target": ":",
        "escape_offset": 0
      },
      {
        "parser_row": "div_bare_run",
        "opener": ":",
        "value": ":",
        "escape_target": ":",
        "escape_offset": 0
      },
      {
        "parser_row": "div_opener",
        "opener": ":",
        "value": ":",
        "escape_target": ":",
        "escape_offset": 0
      },
      {
        "parser_row": "leaf_extension",
        "opener": ":",
        "value": ":",
        "escape_target": ":",
        "escape_offset": 0
      },
      {
        "parser_row": "term",
        "opener": ":",
        "value": ":",
        "escape_target": ":",
        "escape_offset": 0
      },
      {
        "parser_row": "quote",
        "opener": ">",
        "value": ">",
        "escape_target": ">",
        "escape_offset": 0
      },
      {
        "parser_row": "footnote_definition",
        "opener": "[",
        "value": "[",
        "escape_target": "[",
        "escape_offset": 0
      },
      {
        "parser_row": "link_definition",
        "opener": "[",
        "value": "[",
        "escape_target": "[",
        "escape_offset": 0
      },
      {
        "parser_row": "caption",
        "opener": "^",
        "value": "^",
        "escape_target": "^",
        "escape_offset": 0
      },
      {
        "parser_row": "code_fence_closer",
        "opener": "`",
        "value": "`",
        "escape_target": "`",
        "escape_offset": 0
      },
      {
        "parser_row": "code_fence_opener",
        "opener": "`",
        "value": "`",
        "escape_target": "`",
        "escape_offset": 0
      },
      {
        "parser_row": "attribute_line",
        "opener": "{",
        "value": "{",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "include",
        "opener": "{",
        "value": "{",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "table_row",
        "opener": "|",
        "value": "|",
        "escape_target": "|",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-092",
      "C2-B-012"
    ]
  },
  {
    "name": "ordered_delimiter",
    "unit": "delimiter_after_marker",
    "candidate": "delimiter_after_each_ordered_marker_of_leaf_block",
    "parser_file": "ordered-styles.json",
    "parser_field": "char",
    "predicates": [
      {
        "parser_row": "paren",
        "opener": ")",
        "value": ")",
        "escape_target": ")",
        "escape_offset": 0
      },
      {
        "parser_row": "dot",
        "opener": ".",
        "value": ".",
        "escape_target": ".",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-092",
      "C2-B-036"
    ]
  },
  {
    "name": "sigil_opener",
    "unit": "first_character",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "inline-sigils.json",
    "parser_field": "sigil",
    "predicates": [
      {
        "parser_row": "inline_extension",
        "opener": ":",
        "value": ":",
        "escape_target": ":",
        "escape_offset": 0
      },
      {
        "parser_row": "mention",
        "opener": "@",
        "value": "@",
        "escape_target": "@",
        "escape_offset": 0
      },
      {
        "parser_row": "symbol",
        "opener": ":",
        "value": ":",
        "escape_target": ":",
        "escape_offset": 0
      },
      {
        "parser_row": "tag",
        "opener": "#",
        "value": "#",
        "escape_target": "#",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-W-095",
      "C2-I-090"
    ]
  },
  {
    "name": "smart_dash",
    "unit": "second_hyphen",
    "candidate": "each_run_at_least_parser_min",
    "parser_file": "smart-punctuation.json",
    "parser_field": "source",
    "predicates": [
      {
        "parser_row": "em_dash",
        "opener": "---",
        "value": "---",
        "escape_target": "-",
        "escape_offset": 1
      },
      {
        "parser_row": "en_dash",
        "opener": "--",
        "value": "--",
        "escape_target": "-",
        "escape_offset": 1
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-W-095",
      "C2-I-111"
    ]
  },
  {
    "name": "smart_punctuation_run",
    "unit": "first_character_with_hyphen_exception",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "smart-punctuation.json",
    "parser_field": "source",
    "predicates": [
      {
        "parser_row": "not_equal",
        "opener": "!=",
        "value": "!=",
        "escape_target": "!",
        "escape_offset": 0
      },
      {
        "parser_row": "trademark",
        "opener": "(tm)",
        "value": "(tm)",
        "escape_target": "(",
        "escape_offset": 0
      },
      {
        "parser_row": "plus_minus",
        "opener": "+-",
        "value": "+-",
        "escape_target": "+",
        "escape_offset": 0
      },
      {
        "parser_row": "long_rightwards_arrow",
        "opener": "--->",
        "value": "--->",
        "escape_target": "-",
        "escape_offset": 1
      },
      {
        "parser_row": "rightwards_arrow",
        "opener": "-->",
        "value": "-->",
        "escape_target": "-",
        "escape_offset": 1
      },
      {
        "parser_row": "ellipsis",
        "opener": "...",
        "value": "...",
        "escape_target": ".",
        "escape_offset": 0
      },
      {
        "parser_row": "leftwards_arrow",
        "opener": "<--",
        "value": "<--",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "long_leftwards_arrow",
        "opener": "<---",
        "value": "<---",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "long_left_right_arrow",
        "opener": "<--->",
        "value": "<--->",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "left_right_arrow",
        "opener": "<-->",
        "value": "<-->",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "left_right_arrow",
        "opener": "<->",
        "value": "<->",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "less_than_or_equal",
        "opener": "<=",
        "value": "<=",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "leftwards_double_arrow",
        "opener": "<==",
        "value": "<==",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "long_leftwards_double_arrow",
        "opener": "<===",
        "value": "<===",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "long_left_right_double_arrow",
        "opener": "<===>",
        "value": "<===>",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "left_right_double_arrow",
        "opener": "<==>",
        "value": "<==>",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "left_right_double_arrow",
        "opener": "<=>",
        "value": "<=>",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "long_rightwards_double_arrow",
        "opener": "===>",
        "value": "===>",
        "escape_target": "=",
        "escape_offset": 0
      },
      {
        "parser_row": "rightwards_double_arrow",
        "opener": "==>",
        "value": "==>",
        "escape_target": "=",
        "escape_offset": 0
      },
      {
        "parser_row": "greater_than_or_equal",
        "opener": ">=",
        "value": ">=",
        "escape_target": ">",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-W-095",
      "C2-I-117"
    ]
  },
  {
    "name": "smart_quote",
    "unit": "first_character",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "smart-punctuation.json",
    "parser_field": "source",
    "predicates": [
      {
        "parser_row": "apostrophe",
        "opener": "'",
        "value": "'",
        "escape_target": "'",
        "escape_offset": 0
      },
      {
        "parser_row": "left_double_quote",
        "opener": "\"",
        "value": "\"",
        "escape_target": "\"",
        "escape_offset": 0
      },
      {
        "parser_row": "left_single_quote",
        "opener": "'",
        "value": "'",
        "escape_target": "'",
        "escape_offset": 0
      },
      {
        "parser_row": "right_double_quote",
        "opener": "\"",
        "value": "\"",
        "escape_target": "\"",
        "escape_offset": 0
      },
      {
        "parser_row": "right_single_quote",
        "opener": "'",
        "value": "'",
        "escape_target": "'",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-095",
      "C2-I-104"
    ]
  }
]
