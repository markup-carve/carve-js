// Generated from data/conformance/writer-escape-tables.json
// by scripts/generate-writer-tables.ts. Do not edit.

/** C2-W-093 to C2-W-098: 1 where an ASCII code can start an inline construct, the reader rules of C2-I behind it. */
export const INLINE_TRIGGERS: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1, 1, 0, 1, 1, 1, 1,
  1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 1, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  1, 1, 1, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 0,
]

/** C2-W-092: 1 where an ASCII code can start a block opener at the start of a content line. */
export const LINE_TRIGGERS: readonly number[] = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1,
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1,
  0, 0, 1, 0, 1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 0, 0,
]

/** C2-W-095: the sources of smart punctuation that the reader replaces (C2-I-104 to C2-I-117). */
export const SMART_SOURCES: readonly string[] = ["!=","\"","'","(tm)","+-","--","---","-->","...","<--","<-->","<=","<==","<=>","==>",">="]

export const BRACED_CLOSER_MARKS = "*+,-/=^_~"
export const ORDERED_DELIMITERS = ")."

/** Parser-linked opener predicates, with escape placement, from the pinned specification. */
export const OPENER_KINDS = [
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
  },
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
        "parser_row": "left_right_arrow",
        "opener": "<-->",
        "value": "<-->",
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
        "parser_row": "left_right_double_arrow",
        "opener": "<=>",
        "value": "<=>",
        "escape_target": "<",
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

/** C2-W-125 repair cases in their normative order. */
export const REPAIR_PROCEDURE = {
  "bare": "parse_tree_text_bare_in_document_context",
  "report": "all_extra_constructs_in_bare_parse_including_nested_not_on_tree",
  "kinds": "all_reported_kinds_per_leaf_block",
  "bulk": "escape_every_potential_opener_of_reported_kinds",
  "repair": "apply_first_matching_row_per_missing_node_overlap_or_bulk_escape_effect",
  "verify": "parse_complete_candidate_once",
  "on_failure": "rebuild_from_bare_with_reported_openers_then_verify_once_then_authored_fallback_or_refuse",
  "remove": "no_backslash_removed_after_verification"
}

export const REPAIR_CASES = [
  {
    "rank": 1,
    "name": "bare_brace_before_node",
    "when": "bare_brace_runs_into_tree_node",
    "escape_at": "glued_brace_else_last_inside_before_attribute_else_nearest_before_node",
    "clause": "C2-W-125",
    "action": "escape_brace_glued_to_or_nearest_before_node",
    "clauses": [
      "C2-W-088",
      "C2-W-089",
      "C2-W-090",
      "C2-W-091",
      "C2-W-125"
    ]
  },
  {
    "rank": 2,
    "name": "smart_quote_right_neighbor",
    "when": "right_neighbor_changes_tree_quote_direction",
    "escape_at": "right_neighbor",
    "clause": "C2-W-125",
    "action": "escape_neighbor_that_sets_quote_direction",
    "clauses": [
      "C2-W-088",
      "C2-W-089",
      "C2-W-090",
      "C2-W-091",
      "C2-W-125"
    ]
  },
  {
    "rank": 3,
    "name": "sigil_before_footnote_reference",
    "when": "sigil_precedes_tree_footnote_bracket",
    "escape_at": "sigil_before_bracket",
    "clause": "C2-W-125",
    "action": "escape_sigil",
    "clauses": [
      "C2-W-088",
      "C2-W-089",
      "C2-W-090",
      "C2-W-091",
      "C2-W-125"
    ]
  },
  {
    "rank": 4,
    "name": "dash_followed_by_text_hyphen",
    "when": "tree_dash_followed_by_text_hyphen",
    "escape_at": "first_hyphen_after_tree_dash",
    "clause": "C2-W-125",
    "action": "escape_first_hyphen_behind_dash",
    "clauses": [
      "C2-W-088",
      "C2-W-089",
      "C2-W-090",
      "C2-W-091",
      "C2-W-125"
    ]
  },
  {
    "rank": 5,
    "name": "closer_or_bracket_in_node",
    "when": "closer_bracket_or_sigil_interrupts_tree_node",
    "escape_at": "first_interrupting_character",
    "clause": "C2-W-125",
    "action": "escape_first_character_that_ends_node_early",
    "clauses": [
      "C2-W-088",
      "C2-W-089",
      "C2-W-090",
      "C2-W-091",
      "C2-W-125"
    ]
  },
  {
    "rank": 6,
    "name": "text_lengthens_node",
    "when": "text_after_tree_node_extends_or_invalidates_it",
    "escape_at": "first_text_character_after_node",
    "clause": "C2-W-125",
    "action": "escape_text_character_behind_node",
    "clauses": [
      "C2-W-088",
      "C2-W-089",
      "C2-W-090",
      "C2-W-091",
      "C2-W-125"
    ]
  },
  {
    "rank": 7,
    "name": "smart_quote_before_sigil",
    "when": "escaping_sigil_changes_previous_tree_quote",
    "escape_at": "bracket_else_second_character_of_run",
    "clause": "C2-W-125",
    "action": "escape_bracket_or_second_character_instead_of_sigil",
    "clauses": [
      "C2-W-088",
      "C2-W-089",
      "C2-W-090",
      "C2-W-091",
      "C2-W-125"
    ]
  },
  {
    "rank": 8,
    "name": "early_footnote_closer",
    "when": "text_footnote_opener_swallows_tree_caret_pair",
    "escape_at": "early_closing_bracket",
    "clause": "C2-W-125",
    "action": "escape_closing_bracket_instead_of_opener",
    "clauses": [
      "C2-W-088",
      "C2-W-089",
      "C2-W-090",
      "C2-W-091",
      "C2-W-125"
    ]
  },
  {
    "rank": 9,
    "name": "attribute_key_in_braced_node",
    "when": "braced_tree_node_opener_becomes_attribute_key",
    "escape_at": "first_character_making_attribute_valid",
    "clause": "C2-W-125",
    "action": "escape_first_character_that_makes_attribute_valid",
    "clauses": [
      "C2-W-088",
      "C2-W-089",
      "C2-W-090",
      "C2-W-091",
      "C2-W-125"
    ]
  }
] as const

/** The outcome when no ordered C2-W-125 repair applies. */
export const REPAIR_FALLBACK = {
  "choice": "reported_openers_from_bare_and_failed_verify_parses",
  "verify": "parse_complete_candidate_once",
  "if_none": "authored_block_fallback_or_report_loss_or_refuse",
  "clauses": [
    "C2-W-088",
    "C2-W-091",
    "C2-W-125"
  ]
}
