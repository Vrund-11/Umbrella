import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const UI_HTML_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui.html');
export function renderObservatoryHtml(adminSecret = '') {
  return fs.readFileSync(UI_HTML_PATH, 'utf8').replace('__UMBRELLA_ADMIN_TOKEN__', String(adminSecret));
}
