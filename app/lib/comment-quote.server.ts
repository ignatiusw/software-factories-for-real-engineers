import { Marked } from "marked";
import { oneLine } from "~/lib/knock-text";

const MAX_QUOTE_LENGTH = 200;

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/** Marked leaves entities for the browser to turn into characters. */
function decodeEntities(text: string) {
  return text.replace(
    /&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]+));/gi,
    (entity: string, decimal?: string, hex?: string, name?: string) => {
      if (name) return NAMED_ENTITIES[name] ?? entity;
      const code = decimal ? parseInt(decimal, 10) : parseInt(hex ?? "", 16);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    }
  );
}

// Every kind of Markdown, written out as its text alone. Blocks have a space
// around them, to keep their words apart.
const plainText = new Marked({
  renderer: {
    space: () => "",
    code: ({ text }) => `${text} `,
    blockquote({ tokens }) {
      return this.parser.parse(tokens);
    },
    // Tags are shown as typed, as renderComment does.
    html: ({ text }) => text,
    def: () => "",
    heading({ tokens }) {
      return `${this.parser.parseInline(tokens)} `;
    },
    hr: () => " ",
    list({ items }) {
      return ` ${items.map((item) => this.listitem(item)).join("")}`;
    },
    listitem({ tokens }) {
      return `${this.parser.parse(tokens)} `;
    },
    checkbox: () => "",
    paragraph({ tokens }) {
      return `${this.parser.parseInline(tokens)} `;
    },
    table({ header, rows }) {
      return [header, ...rows]
        .flat()
        .map((cell) => this.tablecell(cell))
        .join("");
    },
    tablecell({ tokens }) {
      return `${this.parser.parseInline(tokens)} `;
    },
    strong({ tokens }) {
      return this.parser.parseInline(tokens);
    },
    em({ tokens }) {
      return this.parser.parseInline(tokens);
    },
    del({ tokens }) {
      return this.parser.parseInline(tokens);
    },
    codespan: ({ text }) => text,
    br: () => " ",
    link({ tokens }) {
      return this.parser.parseInline(tokens);
    },
    image: ({ text }) => text,
    text(token) {
      return "tokens" in token && token.tokens
        ? this.parser.parseInline(token.tokens)
        : decodeEntities(token.text);
    },
  },
});

/**
 * The start of a comment, for an email: one line of plain text. It is still
 * what someone typed, so HTML needs toSafeHtml.
 */
export function quoteComment(markdown: string) {
  const text = oneLine(plainText.parse(markdown, { async: false }));
  // By character, so that an emoji isn't cut in half.
  return [...(text || oneLine(markdown))].slice(0, MAX_QUOTE_LENGTH).join("");
}
