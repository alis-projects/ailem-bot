// HTML for windows filled with document.write(). Every value put into html`…` is escaped;
// only the output of html`…` itself (and arrays of it) is inserted as markup.
// Never build such HTML with plain template strings: order texts are typed by customers.

class SafeHtml {
  constructor(markup) {
    this.markup = markup;
  }

  toString() {
    return this.markup;
  }
}

const ENTITIES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

function toMarkup(value) {
  if (value instanceof SafeHtml) return value.markup;
  if (Array.isArray(value)) return value.map(toMarkup).join('');
  return String(value).replace(/[&<>"']/g, (char) => ENTITIES[char]);
}

export function html(strings, ...values) {
  return new SafeHtml(strings.reduce((out, part, i) => out + toMarkup(values[i - 1]) + part));
}

// Second layer: the print window runs no scripts and loads nothing, even if markup gets in.
// Must come before any order data in <head>.
export const PRINT_CSP = html`<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">`;
