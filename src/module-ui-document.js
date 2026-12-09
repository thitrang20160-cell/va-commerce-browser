import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { pathToFileURL } from 'node:url';

// srcdoc inherits its parent's policy. A per-document nonce permits bundle scripts
// inside an opaque sandbox without enabling arbitrary inline code in the shell.
export function prepareModuleUiDocument(source, dataDir) {
  const nonce = randomBytes(24).toString('base64');
  const directory = path.join(dataDir, 'ui-shell', randomBytes(16).toString('hex'));
  const html = fs.readFileSync(source, 'utf8')
    .replace("script-src 'self'", `script-src 'self' 'nonce-${nonce}'`)
    .replace("style-src 'self'", `style-src 'self' 'nonce-${nonce}'`)
    .replace(/\b(src|href)="([^"#:]+)"/g, (all, attr, value) => {
      if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return all;
      return `${attr}="${pathToFileURL(path.resolve(path.dirname(source), value)).href}"`;
    });
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, path.basename(source)); fs.writeFileSync(file, html, { flag: 'wx', mode: 0o600 });
  return file;
}
