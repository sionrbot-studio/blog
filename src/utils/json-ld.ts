const jsonLdEscapes: Readonly<Record<string, string>> = {
  '<': '\\u003c',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

export function serializeJsonLd(value: unknown): string {
  const json = JSON.stringify(value);
  if (json === undefined) {
    throw new TypeError('Value cannot be serialized as JSON-LD');
  }
  return json.replace(/[<\u2028\u2029]/g, (char) => jsonLdEscapes[char]!);
}
