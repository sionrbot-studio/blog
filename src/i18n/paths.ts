import { withBase, withoutBase } from '../utils/base-path';

/** Extract the unprefixed page identity, never rewriting embedded segments. */
export function pageIdentity(path: string, base?: string): string {
  const pathname = withoutBase(path.split(/[?#]/, 1)[0], base);
  if (!pathname.startsWith('/') || pathname.startsWith('//')) {
    throw new Error(`Expected a site-relative page path: ${path}`);
  }
  return pathname === '/zh' ? '/' : pathname.replace(/^\/zh\//, '/');
}

/** Shared authored content prefers English URLs. */
export function canonicalPath(path: string, base?: string): string {
  return withBase(pageIdentity(path, base), base);
}

export const isErrorPage = (pathname: string, base?: string) =>
  /^\/(?:zh\/)?404(?:\.html)?\/?$/.test(withoutBase(pathname, base));
