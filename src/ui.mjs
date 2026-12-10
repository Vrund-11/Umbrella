import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const UI_HTML_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'ui.html');
export function renderObservatoryHtml() { return fs.readFileSync(UI_HTML_PATH, 'utf8'); }
