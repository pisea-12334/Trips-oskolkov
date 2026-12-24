// Запускается при сборке на Cloudflare: берёт секрет ADMIN_KEY из настроек сборки и кладёт в сервер только его отпечаток.
// Сам пароль никуда не пишется, файл key.js в репозиторий не попадает.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
const k = (process.env.ADMIN_KEY || '').trim();
const h = k ? createHash('sha256').update(encodeURIComponent(k)).digest('hex') : '';
writeFileSync(new URL('./key.js', import.meta.url), `export const KEY_HASH = '${h}';\n`);
console.log(h ? 'Пароль модератора найден' : 'Пароль модератора не задан');
