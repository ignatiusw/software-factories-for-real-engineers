/** Text that people type can hold line breaks. A name or title shouldn't. */
export function oneLine(text: string) {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Makes text that people type safe to put in an email's HTML or a bell row's
 * Markdown: it shows as typed, and can't add tags, formatting or links.
 *
 * Done here because Knock doesn't document whether it escapes values, or
 * whether Liquid's `escape` works there. If Knock escapes them too, the text
 * looks odd ("&amp;" for "&") but is still safe.
 */
export function toSafeHtml(text: string) {
  return text.replace(
    /[&<>"\\`*_[\]~:@]|(?<=www)\./gi,
    (character) => `&#${character.charCodeAt(0)};`
  );
}
