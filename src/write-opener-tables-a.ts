// Generated from data/conformance/writer-escape-tables.json
// by scripts/generate-writer-tables.ts. Do not edit.

export const OPENER_KINDS_A = [
  {
    "name": "bare_delimiter",
    "unit": "opening_mark",
    "candidate": "each_mark_that_can_open",
    "parser_file": "inline-delimiters.json",
    "parser_field": "can_open",
    "predicates": [
      {
        "parser_row": "emphasis_bare",
        "opener": "/",
        "value": {
          "before": "not_word_character",
          "after": "not_whitespace"
        },
        "escape_target": "/",
        "escape_offset": 0
      },
      {
        "parser_row": "strong_bare",
        "opener": "*",
        "value": {
          "before": "not_word_character",
          "after": "not_whitespace"
        },
        "escape_target": "*",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-I-047",
      "C2-I-049"
    ]
  },
  {
    "name": "brace_dispatch",
    "unit": "first_character",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "inline-braces.json",
    "parser_field": "opener",
    "predicates": [
      {
        "parser_row": "attribute_block",
        "opener": "{",
        "value": "{",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "raw_inline",
        "opener": "{=",
        "value": "{=",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_comment",
        "opener": "{%",
        "value": "{%",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "editorial_comment",
        "opener": "{#",
        "value": "{#",
        "escape_target": "{",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-096",
      "C2-I-043"
    ]
  },
  {
    "name": "braced_opener",
    "unit": "opening_brace_and_mark",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "inline-braces.json",
    "parser_field": "marks",
    "predicates": [
      {
        "parser_row": "braced_opener",
        "opener": "{*",
        "value": "*",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_opener",
        "opener": "{+",
        "value": "+",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_opener",
        "opener": "{,",
        "value": ",",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_opener",
        "opener": "{-",
        "value": "-",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_opener",
        "opener": "{/",
        "value": "/",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_opener",
        "opener": "{=",
        "value": "=",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_opener",
        "opener": "{^",
        "value": "^",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_opener",
        "opener": "{_",
        "value": "_",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_opener",
        "opener": "{~",
        "value": "~",
        "escape_target": "{",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-I-043"
    ]
  },
  {
    "name": "bracket_opener",
    "unit": "opening_bracket",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "inline-brackets.json",
    "parser_field": "opener",
    "predicates": [
      {
        "parser_row": "collapsed_reference",
        "opener": "[",
        "value": "[",
        "escape_target": "[",
        "escape_offset": 0
      },
      {
        "parser_row": "footnote_reference",
        "opener": "[^",
        "value": "[^",
        "escape_target": "[",
        "escape_offset": 0
      },
      {
        "parser_row": "full_reference",
        "opener": "[",
        "value": "[",
        "escape_target": "[",
        "escape_offset": 0
      },
      {
        "parser_row": "image",
        "opener": "![",
        "prefix": "!",
        "value": "[",
        "escape_target": "[",
        "escape_offset": 1,
        "when_glued_target_is_tree_node": {
          "escape_target": "!",
          "escape_offset": 0
        }
      },
      {
        "parser_row": "inline_footnote",
        "opener": "^[",
        "value": "^[",
        "escape_target": "[",
        "escape_offset": 1,
        "when_glued_target_is_tree_node": {
          "escape_target": "^",
          "escape_offset": 0
        }
      },
      {
        "parser_row": "inline_link",
        "opener": "[",
        "value": "[",
        "escape_target": "[",
        "escape_offset": 0
      },
      {
        "parser_row": "plain_pair",
        "opener": "[",
        "value": "[",
        "escape_target": "[",
        "escape_offset": 0
      },
      {
        "parser_row": "shortcut_reference",
        "opener": "[",
        "value": "[",
        "escape_target": "[",
        "escape_offset": 0
      },
      {
        "parser_row": "span",
        "opener": "[",
        "value": "[",
        "escape_target": "[",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-W-094",
      "C2-I-072"
    ]
  },
  {
    "name": "hyphen_run",
    "unit": "second_hyphen",
    "candidate": "each_run_at_least_parser_min",
    "parser_file": "smart-punctuation.json",
    "parser_field": "min",
    "predicates": [
      {
        "parser_row": "hyphen_run",
        "opener": "--",
        "value": 2,
        "escape_target": "-",
        "escape_offset": 1
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-I-111"
    ]
  },
  {
    "name": "inline_atom_prefix",
    "unit": "following_backtick",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "inline-atoms.json",
    "parser_field": "prefix",
    "predicates": [
      {
        "parser_row": "literal_text_span",
        "opener": "!`",
        "prefix": "!",
        "value": "!",
        "escape_target": "`",
        "escape_offset": 1,
        "when_glued_target_is_tree_node": {
          "escape_target": "!",
          "escape_offset": 0
        }
      },
      {
        "parser_row": "math_display",
        "opener": "$$`",
        "prefix": "$$",
        "value": "$$",
        "escape_target": "`",
        "escape_offset": 2,
        "when_glued_target_is_tree_node": {
          "escape_target": "$",
          "escape_offset": 1
        }
      },
      {
        "parser_row": "math_inline",
        "opener": "$`",
        "prefix": "$",
        "value": "$",
        "escape_target": "`",
        "escape_offset": 1,
        "when_glued_target_is_tree_node": {
          "escape_target": "$",
          "escape_offset": 0
        }
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-W-095",
      "C2-I-005"
    ]
  },
  {
    "name": "inline_atom_suffix",
    "unit": "first_character",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "inline-atoms.json",
    "parser_field": "suffix_opener",
    "predicates": [
      {
        "parser_row": "raw_inline",
        "opener": "{=",
        "value": "{=",
        "escape_target": "{",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-I-021"
    ]
  },
  {
    "name": "inline_run",
    "unit": "first_character",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "inline-atoms.json",
    "parser_field": "opener",
    "predicates": [
      {
        "parser_row": "attribute_block",
        "opener": "{",
        "value": "{",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "autolink",
        "opener": "<",
        "value": "<",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "backslash_escape",
        "opener": "\\",
        "value": "\\",
        "escape_target": "\\",
        "escape_offset": 0
      },
      {
        "parser_row": "braced_comment",
        "opener": "{%",
        "value": "{%",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "cross_reference",
        "opener": "</#",
        "value": "</#",
        "escape_target": "<",
        "escape_offset": 0
      },
      {
        "parser_row": "editorial_comment",
        "opener": "{#",
        "value": "{#",
        "escape_target": "{",
        "escape_offset": 0
      },
      {
        "parser_row": "hard_break",
        "opener": "\\",
        "value": "\\",
        "escape_target": "\\",
        "escape_offset": 0
      },
      {
        "parser_row": "line_comment",
        "opener": "%%",
        "value": "%%",
        "escape_target": "%",
        "escape_offset": 0
      },
      {
        "parser_row": "link_tail",
        "opener": "(",
        "value": "(",
        "escape_target": "(",
        "escape_offset": 0
      },
      {
        "parser_row": "literal_backslash",
        "opener": "\\",
        "value": "\\",
        "escape_target": "\\",
        "escape_offset": 0
      },
      {
        "parser_row": "no_break_space",
        "opener": "\\",
        "value": "\\",
        "escape_target": "\\",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-I-005"
    ]
  },
  {
    "name": "inline_run_with_count",
    "unit": "first_character",
    "candidate": "first_character_of_each_unescaped_run",
    "parser_file": "inline-atoms.json",
    "parser_field": "opener_run",
    "predicates": [
      {
        "parser_row": "code_span",
        "opener": "`",
        "value": "`",
        "escape_target": "`",
        "escape_offset": 0
      }
    ],
    "clauses": [
      "C2-W-088",
      "C2-W-090",
      "C2-I-005"
    ]
  }
]
