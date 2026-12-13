const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
const EMAIL = /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g;
const ADDRESS = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const URL_HOST = /\b(https?|ssh|git):\/\/[^\s/"')]+/g;

/** Takes what a payload or a log must not carry out of it before it goes into a pull request (design S13). */
export class ParitySanitizer {
  /**
   * Home and project paths, user names in paths, conversation and session ids, e-mail addresses, IP addresses and the host of a URL.
   * `home` and `root` are replaced as written, longest first, so a project inside the home folder reads `<project>`.
   */
  static clean(opts: { text: string; home: string; root: string }): string {
    let text = opts.text;

    for (const [from, to] of [
      [opts.root, '<project>'],
      [opts.home, '~'],
    ] as const) {
      if (from !== '') {
        text = text.replaceAll(from, to);
      }
    }

    return text
      .replace(/\/home\/[\w.-]+/g, '~')
      .replace(/\/Users\/[\w.-]+/g, '~')
      .replace(UUID, '<id>')
      .replace(EMAIL, '<email>')
      .replace(URL_HOST, '$1://<host>')
      .replace(ADDRESS, '<address>');
  }
}
