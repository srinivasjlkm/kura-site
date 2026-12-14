import data from './site.json';
import { SIZE_NAMES } from '../../scripts/parse.mjs';
export const site = data;
export const projects = data.projects;
export const sizeName = (s) => SIZE_NAMES[s] || '';
export const SIZE_ORDER = ['S', 'M', 'L', 'XL'];
const base = import.meta.env.BASE_URL.replace(/\/?$/, '/');
export const url = (p = '') => base + String(p).replace(/^\//, '');

// How a web address is shown as link text: an Instagram profile as its @handle, anything else as the bare site name.
export function linkText(href) {
  try {
    const u = new URL(/^https?:\/\//.test(href) ? href : `https://${href}`);
    const host = u.hostname.replace(/^www\./, '');
    if (host === 'instagram.com') { const h = u.pathname.split('/').filter(Boolean)[0]; if (h) return `@${h}`; }
    return host;
  } catch { return href; }
}
export const fullUrl = (v) => (/^https?:\/\//.test(v) ? v : `https://${v}`);
