import { LanguageSupport, StreamLanguage, StringStream } from "@codemirror/language";

interface JvmStreamState {
  commentDepth: number;
  tripleQuote: boolean;
  doubleQuote: boolean;
  afterDefKeyword: boolean;
}

const JAVA_KEYWORDS = new Set([
  "abstract",
  "assert",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "default",
  "do",
  "else",
  "enum",
  "exports",
  "extends",
  "final",
  "finally",
  "for",
  "goto",
  "if",
  "implements",
  "import",
  "instanceof",
  "interface",
  "module",
  "native",
  "new",
  "non-sealed",
  "open",
  "opens",
  "package",
  "permits",
  "private",
  "protected",
  "provides",
  "public",
  "record",
  "requires",
  "return",
  "sealed",
  "static",
  "strictfp",
  "super",
  "switch",
  "synchronized",
  "this",
  "throw",
  "throws",
  "to",
  "transient",
  "transitive",
  "try",
  "uses",
  "var",
  "void",
  "volatile",
  "when",
  "while",
  "with",
  "yield",
]);

const JAVA_TYPES = new Set([
  "boolean",
  "byte",
  "char",
  "double",
  "float",
  "int",
  "long",
  "short",
  "String",
  "Object",
  "Integer",
  "Long",
  "Double",
  "Float",
  "Boolean",
  "Character",
  "Byte",
  "Short",
  "Void",
  "List",
  "ArrayList",
  "Map",
  "HashMap",
  "Set",
  "HashSet",
  "Optional",
  "Stream",
  "Collection",
  "Iterable",
  "Exception",
  "RuntimeException",
  "Throwable",
  "System",
  "Math",
  "Thread",
  "Runnable",
  "Override",
]);

const KOTLIN_KEYWORDS = new Set([
  "abstract",
  "actual",
  "annotation",
  "as",
  "break",
  "by",
  "catch",
  "class",
  "companion",
  "const",
  "constructor",
  "continue",
  "crossinline",
  "data",
  "delegate",
  "do",
  "dynamic",
  "else",
  "enum",
  "expect",
  "external",
  "field",
  "file",
  "final",
  "finally",
  "for",
  "fun",
  "get",
  "if",
  "import",
  "in",
  "infix",
  "init",
  "inline",
  "inner",
  "interface",
  "internal",
  "is",
  "it",
  "lateinit",
  "noinline",
  "object",
  "open",
  "operator",
  "out",
  "override",
  "package",
  "param",
  "private",
  "property",
  "protected",
  "public",
  "receiver",
  "reified",
  "return",
  "sealed",
  "set",
  "setparam",
  "super",
  "suspend",
  "tailrec",
  "this",
  "throw",
  "try",
  "typealias",
  "typeof",
  "val",
  "value",
  "var",
  "vararg",
  "when",
  "where",
  "while",
]);

const KOTLIN_TYPES = new Set([
  "Any",
  "Boolean",
  "Byte",
  "Char",
  "Double",
  "Float",
  "Int",
  "Long",
  "Nothing",
  "Number",
  "Short",
  "String",
  "Unit",
  "UByte",
  "UInt",
  "ULong",
  "UShort",
  "List",
  "MutableList",
  "Map",
  "MutableMap",
  "Set",
  "MutableSet",
  "Pair",
  "Triple",
  "Sequence",
  "Result",
  "Exception",
  "Throwable",
  "Array",
  "IntArray",
  "ByteArray",
  "CharSequence",
  "Comparable",
  "Iterable",
  "println",
  "print",
  "listOf",
  "mutableListOf",
  "mapOf",
  "mutableMapOf",
  "setOf",
  "arrayOf",
  "TODO",
  "error",
  "require",
  "check",
  "run",
  "let",
  "also",
  "apply",
  "with",
]);

const ATOMS = new Set(["true", "false", "null"]);

function createJvmStreamLanguage(isKotlin: boolean) {
  const keywords = isKotlin ? KOTLIN_KEYWORDS : JAVA_KEYWORDS;
  const types = isKotlin ? KOTLIN_TYPES : JAVA_TYPES;
  const defKeywords = isKotlin
    ? new Set(["fun", "class", "interface", "object", "typealias"])
    : new Set(["class", "interface", "enum", "record", "void"]);

  return StreamLanguage.define<JvmStreamState>({
    name: isKotlin ? "kotlin" : "java",
    startState: () => ({
      commentDepth: 0,
      tripleQuote: false,
      doubleQuote: false,
      afterDefKeyword: false,
    }),
    languageData: {
      commentTokens: {
        line: "//",
        block: { open: "/*", close: "*/" },
      },
      closeBrackets: {
        brackets: ["(", "[", "{", '"', "'"],
      },
    },
    token(stream: StreamParserInput, state: JvmStreamState): string | null {
      // Multi-line block comment (supports nested block comments for Kotlin)
      if (state.commentDepth > 0) {
        while (!stream.eol()) {
          if (isKotlin && stream.match("/*")) {
            state.commentDepth += 1;
          } else if (stream.match("*/")) {
            state.commentDepth -= 1;
            if (state.commentDepth === 0) break;
          } else {
            stream.next();
          }
        }
        return "comment";
      }

      // Multi-line triple-quoted string / Java text block
      if (state.tripleQuote) {
        while (!stream.eol()) {
          if (stream.match('"""')) {
            state.tripleQuote = false;
            break;
          }
          stream.next();
        }
        return "string";
      }

      if (state.doubleQuote) {
        let escaped = false;
        while (!stream.eol()) {
          const ch = stream.next();
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === '"') {
            state.doubleQuote = false;
            break;
          }
        }
        return "string";
      }

      if (stream.eatSpace()) return null;

      // Single-line comment
      if (stream.match("//")) {
        stream.skipToEnd();
        return "comment";
      }

      // Block comment start
      if (stream.match("/*")) {
        state.commentDepth = 1;
        while (!stream.eol()) {
          if (isKotlin && stream.match("/*")) {
            state.commentDepth += 1;
          } else if (stream.match("*/")) {
            state.commentDepth -= 1;
            if (state.commentDepth === 0) break;
          } else {
            stream.next();
          }
        }
        return "comment";
      }

      // Annotations (@Override, @JvmStatic, etc.)
      if (stream.match(/@[A-Za-z_][\w.]*/)) {
        state.afterDefKeyword = false;
        return "meta";
      }

      // Triple-quoted strings / text blocks
      if (stream.match('"""')) {
        state.tripleQuote = true;
        while (!stream.eol()) {
          if (stream.match('"""')) {
            state.tripleQuote = false;
            break;
          }
          stream.next();
        }
        return "string";
      }

      // Regular string literal
      if (stream.peek() === '"') {
        stream.next();
        let escaped = false;
        while (!stream.eol()) {
          const ch = stream.next();
          if (escaped) {
            escaped = false;
          } else if (ch === "\\") {
            escaped = true;
          } else if (ch === '"') {
            break;
          }
        }
        return "string";
      }

      // Char literal
      if (stream.match(/'(?:\\.|[^'\\])'/)) {
        return "string";
      }

      // Numeric literal
      if (
        stream.match(/0[xX][0-9a-fA-F_]+[lLuU]*/) ||
        stream.match(/0[bB][01_]+[lLuU]*/) ||
        stream.match(/\d[\d_]*(?:\.[\d_]+)?(?:[eE][+-]?[\d_]+)?[fFdDlLuU]*/)
      ) {
        state.afterDefKeyword = false;
        return "number";
      }

      // Identifiers, keywords, types, and function calls
      if (stream.match(/[A-Za-z_][A-Za-z0-9_]*/)) {
        const word = stream.current();
        if (ATOMS.has(word)) {
          state.afterDefKeyword = false;
          return "atom";
        }
        if (keywords.has(word)) {
          state.afterDefKeyword = defKeywords.has(word);
          return "keyword";
        }
        if (state.afterDefKeyword) {
          state.afterDefKeyword = false;
          return "def";
        }
        if (types.has(word) || /^[A-Z][A-Za-z0-9_]*$/.test(word)) {
          return "typeName";
        }
        // Look ahead for function call parentheses
        if (/^\s*\(/.test(stream.string.slice(stream.pos))) {
          return "function";
        }
        return "variableName";
      }

      // Operators
      if (stream.match(/(?:===|!==|==|!=|<=|>=|&&|\|\||->|::|\?\:|\?\.|!!|\.\.|[+\-*/%=<>!&|^~?:])/)) {
        state.afterDefKeyword = false;
        return "operator";
      }

      stream.next();
      return null;
    },
  });
}

type StreamParserInput = StringStream;

const javaStreamLanguage = createJvmStreamLanguage(false);
const kotlinStreamLanguage = createJvmStreamLanguage(true);

export function java(): LanguageSupport {
  return new LanguageSupport(javaStreamLanguage);
}

export function kotlin(): LanguageSupport {
  return new LanguageSupport(kotlinStreamLanguage);
}
