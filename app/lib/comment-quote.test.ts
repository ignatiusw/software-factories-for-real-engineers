import { expect, it } from "vitest";
import { quoteComment } from "./comment-quote.server";

it.each([
  [
    "bold, italic and struck text",
    "**Why** _does_ ~~this~~ work?",
    "Why does this work?",
  ],
  [
    "headings and paragraphs",
    "# Help\n\nIt broke.\nWhy?",
    "Help It broke. Why?",
  ],
  ["lists", "Tried:\n\n- one\n- two\n  1. three", "Tried: one two three"],
  ["loose lists and task lists", "- [x] one\n\n- [ ] two", "one two"],
  ["block quotes", "> You said so\n\nReally?", "You said so Really?"],
  ["inline code", "Use `a && b` here", "Use a && b here"],
  [
    "code blocks",
    "See:\n\n```ts\nconst a = b < 1;\n```\n\nWhy?",
    "See: const a = b < 1; Why?",
  ],
  [
    "links",
    "Read [the docs](https://example.com/a) first",
    "Read the docs first",
  ],
  [
    "bare addresses",
    "Read https://example.com/a first",
    "Read https://example.com/a first",
  ],
  [
    "images",
    "Look: ![a screenshot](https://example.com/a.png)",
    "Look: a screenshot",
  ],
  ["tables", "| a | b |\n| - | - |\n| 1 | 2 |", "a b 1 2"],
  ["escapes and entities", "2 \\* 3 &lt; 7 &amp; so on", "2 * 3 < 7 & so on"],
  ["entities inside code", "Type `&amp;` here", "Type &amp; here"],
  // The lesson page shows tags as typed too.
  ["HTML", "Why is <b>this</b> bold?", "Why is <b>this</b> bold?"],
])("removes the Markdown from %s", (_name, body, quote) => {
  expect(quoteComment(body)).toBe(quote);
});

it("stops after 200 characters, not counting the Markdown", () => {
  expect(quoteComment(`**${"a".repeat(150)}**${"b".repeat(100)}`)).toBe(
    "a".repeat(150) + "b".repeat(50)
  );
});

it("doesn't cut an emoji in half", () => {
  expect(quoteComment(`${"a".repeat(199)}🎉🎉`)).toBe(`${"a".repeat(199)}🎉`);
});

it("shows a comment as typed if it is nothing but Markdown", () => {
  expect(quoteComment("![](https://example.com/a.png)")).toBe(
    "![](https://example.com/a.png)"
  );
});
