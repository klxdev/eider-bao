// node:url
import { resolve } from 'node:path';
export const URL = globalThis.URL, URLSearchParams = globalThis.URLSearchParams;
export const fileURLToPath = (url) => {
  url = new URL(url);
  if (url.protocol !== 'file:') throw Object.assign(new TypeError('The URL must be of scheme file'), { code: 'ERR_INVALID_URL_SCHEME' });
  if (/%2f/i.test(url.pathname)) throw Object.assign(new TypeError('File URL path must not include encoded / characters'), { code: 'ERR_INVALID_FILE_URL_PATH' });
  return decodeURIComponent(url.pathname);
};
export const pathToFileURL = (path) => {
  const full = resolve(path) + (path.endsWith('/') && path !== '/' ? '/' : '');
  return new URL(`file://${full.replace(/[%\\\n\r\t?#]/g, encodeURIComponent)}`);
};
export default { URL, URLSearchParams, fileURLToPath, pathToFileURL };
