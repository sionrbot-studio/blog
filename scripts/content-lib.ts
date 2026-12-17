import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, extname, isAbsolute, join, relative, resolve } from 'node:path';
import {
  ALLOWED_CONTENT_IMAGE_EXTENSIONS,
  SLUG_PATTERN,
  blogFrontmatterSchema,
  pageFrontmatterSchema,
} from '../src/content-schema.ts';

export interface ParsedFrontmatter {
  readonly data: Record<string, unknown>;
  readonly body: string;
  readonly rawFrontmatter: string;
}

export interface ValidatedPost {
  readonly slug: string;
  readonly filePath: string;
  readonly relativePath: string;
  readonly isBundle: boolean;
  readonly title: string;
  readonly description: string;
  readonly lang: string;
  readonly pubDate: Date;
  readonly updatedDate?: Date;
  readonly heroImage?: string;
  readonly heroAlt?: string;
  readonly tags: string[];
  readonly draft: boolean;
}

export interface ValidatedPage {
  readonly id: string;
  readonly filePath: string;
  readonly relativePath: string;
  readonly title: string;
  readonly description?: string;
  readonly lang: string;
}

export interface ContentValidationIssue {
  readonly file: string;
  readonly field?: string;
  readonly message: string;
}

export interface ContentValidationResult {
  readonly ok: boolean;
  readonly contentDir: string;
  readonly posts: readonly ValidatedPost[];
  readonly pages: readonly ValidatedPage[];
  readonly errors: readonly ContentValidationIssue[];
  readonly warnings: readonly ContentValidationIssue[];
}

const IMAGE_EXT_SET = new Set<string>(ALLOWED_CONTENT_IMAGE_EXTENSIONS);
const MARKDOWN_EXT_PATTERN = /\.mdx?$/i;

function unquoteYamlString(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return JSON.parse(trimmed) as string;
  }
  return trimmed;
}

function parseYamlScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed === '') return '';
  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return unquoteYamlString(trimmed);
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === '~') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
    return parseInlineYamlArray(trimmed);
  }
  return trimmed;
}

function parseInlineYamlArray(raw: string): unknown[] {
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = '';
  let quote: "'" | '"' | null = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) {
        current += ch + inner[i + 1]!;
        i += 1;
        continue;
      }
      if (quote === "'" && ch === "'" && inner[i + 1] === "'") {
        current += "''";
        i += 1;
        continue;
      }
      if (ch === quote) quote = null;
      current += ch;
    } else {
      if (ch === "'" || ch === '"') {
        quote = ch;
        current += ch;
      } else if (ch === ',') {
        items.push(current.trim());
        current = '';
      } else {
        current += ch;
      }
    }
  }
  if (quote) throw new Error(`Unterminated string in YAML array: ${raw}`);
  const tail = current.trim();
  if (tail) items.push(tail);
  return items.map(parseYamlScalar);
}

export function parseFrontmatter(source: string): ParsedFrontmatter {
  const normalized = source.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    throw new Error('Missing opening YAML frontmatter delimiter "---"');
  }
  const endMarker = normalized.indexOf('\n---', 4);
  if (endMarker === -1) {
    throw new Error('Missing closing YAML frontmatter delimiter "---"');
  }
  const afterClose = normalized.slice(endMarker + 4);
  if (afterClose !== '' && !afterClose.startsWith('\n')) {
    throw new Error('Closing YAML frontmatter delimiter must appear on its own line');
  }
  const rawFrontmatter = normalized.slice(4, endMarker);
  const body = afterClose.startsWith('\n') ? afterClose.slice(1) : afterClose;
  const lines = rawFrontmatter.split('\n');
  const data: Record<string, unknown> = {};

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]!;
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/.exec(line);
    if (!match) {
      throw new Error(`Unsupported YAML frontmatter line: ${line}`);
    }
    const key = match[1]!;
    const valuePart = match[2]!.trim();
    if (valuePart !== '') {
      data[key] = parseYamlScalar(valuePart);
      continue;
    }
    // Check for indented YAML block sequence (- item)
    const list: unknown[] = [];
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j]!;
      if (!next.trim() || next.trim().startsWith('#')) {
        j += 1;
        continue;
      }
      const itemMatch = /^\s+-\s+(.*)$/.exec(next);
      if (!itemMatch) break;
      list.push(parseYamlScalar(itemMatch[1]!));
      j += 1;
    }
    if (list.length > 0) {
      data[key] = list;
      i = j - 1;
    } else {
      data[key] = '';
    }
  }

  return { data, body, rawFrontmatter };
}

export function setFrontmatterBoolean(source: string, key: string, value: boolean): string {
  const normalized = source.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) {
    throw new Error('Missing opening YAML frontmatter delimiter "---"');
  }
  const endMarker = normalized.indexOf('\n---', 4);
  if (endMarker === -1) {
    throw new Error('Missing closing YAML frontmatter delimiter "---"');
  }
  const frontmatter = normalized.slice(4, endMarker);
  const rest = normalized.slice(endMarker);
  const keyPattern = new RegExp(`^(${key}:)[ \\t]*.*$`, 'm');
  const updated = keyPattern.test(frontmatter)
    ? frontmatter.replace(keyPattern, `$1 ${value}`)
    : `${frontmatter}\n${key}: ${value}`;
  return `---\n${updated}${rest}`;
}

function stripCodeFromMarkdown(markdown: string): string {
  return markdown
    .replace(/^(`{3,}|~{3,})[^\n]*\n[\s\S]*?^\1[ \t]*$/gmu, '')
    .replace(/`[^`\n]+`/g, '');
}

function extractMarkdownTargets(markdown: string): { target: string; isImage: boolean }[] {
  const clean = stripCodeFromMarkdown(markdown);
  const results: { target: string; isImage: boolean }[] = [];
  for (const match of clean.matchAll(
    /(!?)\[[^\]]*\]\(\s*(<[^>\n]+>|[^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/gu,
  )) {
    const raw = match[2]!;
    const unwrapped = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw;
    const target = unwrapped.split('#')[0]!.split('?')[0]!;
    if (target) results.push({ target, isImage: match[1] === '!' });
  }
  for (const match of clean.matchAll(/^\[[^\]]+\]:\s*(<[^>\n]+>|\S+)/gmu)) {
    const raw = match[1]!;
    const unwrapped = raw.startsWith('<') && raw.endsWith('>') ? raw.slice(1, -1) : raw;
    const target = unwrapped.split('#')[0]!.split('?')[0]!;
    if (target) results.push({ target, isImage: false });
  }
  return results;
}

function extractInternalArticleSlugs(markdown: string): string[] {
  const slugs: string[] = [];
  for (const { target, isImage } of extractMarkdownTargets(markdown)) {
    if (isImage) continue;
    const match = /^(?:\/zh)?\/articles\/([a-z0-9]+(?:-[a-z0-9]+)*)\/?$/u.exec(target);
    if (match) slugs.push(match[1]!);
  }
  return slugs;
}

function validateRelativeContentImage(
  contentRootReal: string,
  articleFilePath: string,
  imageTarget: string,
  field: string,
  relativeArticlePath: string,
  errors: ContentValidationIssue[],
): void {
  if (/^(?:https?:|\/\/|data:)/iu.test(imageTarget)) {
    errors.push({
      file: relativeArticlePath,
      field,
      message: `Image "${imageTarget}" must be a local relative file inside the content collection, not an external URL.`,
    });
    return;
  }
  if (isAbsolute(imageTarget)) {
    errors.push({
      file: relativeArticlePath,
      field,
      message: `Image "${imageTarget}" must be a relative path, not an absolute path.`,
    });
    return;
  }
  const resolved = resolve(dirname(articleFilePath), decodeURIComponent(imageTarget));
  if (!existsSync(resolved)) {
    errors.push({
      file: relativeArticlePath,
      field,
      message: `Referenced image does not exist: ${imageTarget}`,
    });
    return;
  }
  const stat = lstatSync(resolved);
  if (!stat.isFile()) {
    errors.push({
      file: relativeArticlePath,
      field,
      message: `Referenced image must be a regular file (not symlink or directory): ${imageTarget}`,
    });
    return;
  }
  const realResolved = realpathSync(resolved);
  const rootPrefix = `${contentRootReal}/`;
  if (!realResolved.startsWith(rootPrefix)) {
    errors.push({
      file: relativeArticlePath,
      field,
      message: `Image "${imageTarget}" escapes the content directory boundary.`,
    });
    return;
  }
  const ext = extname(realResolved).toLowerCase();
  if (!IMAGE_EXT_SET.has(ext)) {
    errors.push({
      file: relativeArticlePath,
      field,
      message: `Unsupported image extension "${ext}" for "${imageTarget}". Allowed: ${ALLOWED_CONTENT_IMAGE_EXTENSIONS.join(', ')}`,
    });
  }
}

interface DiscoveredBlogFile {
  slug: string;
  filePath: string;
  relativePath: string;
  isBundle: boolean;
}

function discoverBlogFiles(
  blogDir: string,
  contentRoot: string,
  errors: ContentValidationIssue[],
): DiscoveredBlogFile[] {
  const discovered: DiscoveredBlogFile[] = [];
  if (!existsSync(blogDir)) {
    errors.push({ file: 'blog/', message: 'Missing required "blog/" directory.' });
    return discovered;
  }
  const entries = readdirSync(blogDir, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  );
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const fullPath = join(blogDir, entry.name);
    const rel = relative(contentRoot, fullPath).replaceAll('\\', '/');
    if (entry.isSymbolicLink()) {
      errors.push({ file: rel, message: 'Symlinks are not allowed inside the content directory.' });
      continue;
    }
    if (entry.isFile()) {
      if (!MARKDOWN_EXT_PATTERN.test(entry.name)) continue;
      const slug = entry.name.replace(MARKDOWN_EXT_PATTERN, '');
      discovered.push({ slug, filePath: fullPath, relativePath: rel, isBundle: false });
      continue;
    }
    if (entry.isDirectory()) {
      const slug = entry.name;
      const bundleEntries = readdirSync(fullPath, { withFileTypes: true });
      const indexFiles = bundleEntries.filter(
        (child) => child.isFile() && /^index\.mdx?$/i.test(child.name),
      );
      const otherMarkdown = bundleEntries.filter(
        (child) =>
          child.isFile() &&
          MARKDOWN_EXT_PATTERN.test(child.name) &&
          !/^index\.mdx?$/i.test(child.name),
      );
      const nestedDirs = bundleEntries.filter(
        (child) => child.isDirectory() && !child.name.startsWith('.'),
      );
      if (indexFiles.length === 0) {
        errors.push({
          file: rel,
          message: `Article bundle directory "${slug}/" must contain index.mdx or index.md.`,
        });
      } else if (indexFiles.length > 1) {
        errors.push({
          file: rel,
          message: `Article bundle directory "${slug}/" contains both index.md and index.mdx.`,
        });
      } else {
        const indexPath = join(fullPath, indexFiles[0]!.name);
        discovered.push({
          slug,
          filePath: indexPath,
          relativePath: relative(contentRoot, indexPath).replaceAll('\\', '/'),
          isBundle: true,
        });
      }
      for (const extra of otherMarkdown) {
        errors.push({
          file: `${rel}/${extra.name}`,
          message:
            'Nested markdown files are unsupported; use blog/<slug>.mdx or blog/<slug>/index.mdx.',
        });
      }
      for (const nested of nestedDirs) {
        errors.push({
          file: `${rel}/${nested.name}`,
          message: 'Nested subdirectories inside an article bundle are unsupported.',
        });
      }
    }
  }
  return discovered;
}

export function validateContentDir(contentDir: string): ContentValidationResult {
  const root = resolve(contentDir);
  const errors: ContentValidationIssue[] = [];
  const warnings: ContentValidationIssue[] = [];
  const posts: ValidatedPost[] = [];
  const pages: ValidatedPage[] = [];

  if (!existsSync(root)) {
    return {
      ok: false,
      contentDir: root,
      posts,
      pages,
      errors: [{ file: root, message: `Content directory does not exist: ${root}` }],
      warnings,
    };
  }

  const rootReal = realpathSync(root);
  const blogDir = join(root, 'blog');
  const pagesDir = join(root, 'pages');

  const discoveredBlogs = discoverBlogFiles(blogDir, root, errors);
  const seenSlugs = new Map<string, string>();
  const postBodies = new Map<string, { file: string; draft: boolean; body: string }>();

  for (const item of discoveredBlogs) {
    if (!SLUG_PATTERN.test(item.slug)) {
      errors.push({
        file: item.relativePath,
        field: 'slug',
        message: `Invalid slug "${item.slug}"; use lowercase ASCII letters, digits, and single hyphens.`,
      });
    }
    const existing = seenSlugs.get(item.slug);
    if (existing) {
      errors.push({
        file: item.relativePath,
        field: 'slug',
        message: `Duplicate article slug "${item.slug}" (conflicts with ${existing}).`,
      });
    } else {
      seenSlugs.set(item.slug, item.relativePath);
    }

    let parsed: ParsedFrontmatter;
    try {
      parsed = parseFrontmatter(readFileSync(item.filePath, 'utf8'));
    } catch (error) {
      errors.push({
        file: item.relativePath,
        message: error instanceof Error ? error.message : String(error),
      });
      continue;
    }

    const result = blogFrontmatterSchema.safeParse(parsed.data);
    if (!result.success) {
      for (const issue of result.error.issues) {
        errors.push({
          file: item.relativePath,
          field: issue.path.join('.') || undefined,
          message: issue.message,
        });
      }
      continue;
    }

    const data = result.data;
    if (data.heroImage) {
      validateRelativeContentImage(
        rootReal,
        item.filePath,
        data.heroImage,
        'heroImage',
        item.relativePath,
        errors,
      );
    }

    for (const { target, isImage } of extractMarkdownTargets(parsed.body)) {
      if (!isImage) continue;
      if (/^(?:https?:|\/\/|data:)/iu.test(target)) continue;
      validateRelativeContentImage(
        rootReal,
        item.filePath,
        target,
        'body',
        item.relativePath,
        errors,
      );
    }

    posts.push({
      slug: item.slug,
      filePath: item.filePath,
      relativePath: item.relativePath,
      isBundle: item.isBundle,
      title: data.title,
      description: data.description,
      lang: data.lang,
      pubDate: data.pubDate,
      updatedDate: data.updatedDate,
      heroImage: data.heroImage,
      heroAlt: data.heroAlt,
      tags: data.tags,
      draft: data.draft,
    });
    postBodies.set(item.slug, { file: item.relativePath, draft: data.draft, body: parsed.body });
  }

  // Validate pages/about.{md,mdx}
  let aboutBody: { file: string; body: string } | null = null;
  if (!existsSync(pagesDir)) {
    errors.push({ file: 'pages/', message: 'Missing required "pages/" directory.' });
  } else {
    const aboutCandidates = ['about.mdx', 'about.md']
      .map((name) => join(pagesDir, name))
      .filter((path) => existsSync(path));
    if (aboutCandidates.length === 0) {
      errors.push({
        file: 'pages/about.mdx',
        message: 'Missing required "pages/about.mdx" (or "pages/about.md") page.',
      });
    } else if (aboutCandidates.length > 1) {
      errors.push({
        file: 'pages/',
        message: 'Both pages/about.md and pages/about.mdx exist; keep only one.',
      });
    } else {
      const aboutPath = aboutCandidates[0]!;
      const rel = relative(root, aboutPath).replaceAll('\\', '/');
      try {
        const parsed = parseFrontmatter(readFileSync(aboutPath, 'utf8'));
        const result = pageFrontmatterSchema.safeParse(parsed.data);
        if (!result.success) {
          for (const issue of result.error.issues) {
            errors.push({
              file: rel,
              field: issue.path.join('.') || undefined,
              message: issue.message,
            });
          }
        } else {
          pages.push({
            id: 'about',
            filePath: aboutPath,
            relativePath: rel,
            title: result.data.title,
            description: result.data.description,
            lang: result.data.lang,
          });
          aboutBody = { file: rel, body: parsed.body };
        }
      } catch (error) {
        errors.push({
          file: rel,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  // Verify cross-article internal links from published articles and pages/about
  const publishedSlugs = new Set(posts.filter((post) => !post.draft).map((post) => post.slug));
  const draftSlugs = new Set(posts.filter((post) => post.draft).map((post) => post.slug));

  const checkBodyLinks = (sourceFile: string, body: string) => {
    for (const targetSlug of extractInternalArticleSlugs(body)) {
      if (publishedSlugs.has(targetSlug)) continue;
      if (draftSlugs.has(targetSlug)) {
        errors.push({
          file: sourceFile,
          field: 'links',
          message: `Links to draft article "/articles/${targetSlug}/" which is not published in production.`,
        });
      } else {
        errors.push({
          file: sourceFile,
          field: 'links',
          message: `Broken internal article link "/articles/${targetSlug}/" (article not found).`,
        });
      }
    }
  };

  for (const [, entry] of postBodies) {
    if (!entry.draft) checkBodyLinks(entry.file, entry.body);
  }
  if (aboutBody) checkBodyLinks(aboutBody.file, aboutBody.body);

  posts.sort((a, b) => b.pubDate.valueOf() - a.pubDate.valueOf() || a.slug.localeCompare(b.slug));

  return {
    ok: errors.length === 0,
    contentDir: root,
    posts,
    pages,
    errors,
    warnings,
  };
}

export function findArticleLocation(
  contentDir: string,
  slug: string,
): { filePath: string; removePath: string; isBundle: boolean } | null {
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(
      `Invalid slug "${slug}"; use lowercase ASCII letters, digits, and single hyphens.`,
    );
  }
  const blogDir = join(resolve(contentDir), 'blog');
  for (const ext of ['.mdx', '.md']) {
    const file = join(blogDir, `${slug}${ext}`);
    if (existsSync(file)) return { filePath: file, removePath: file, isBundle: false };
  }
  for (const ext of ['.mdx', '.md']) {
    const file = join(blogDir, slug, `index${ext}`);
    if (existsSync(file)) {
      return { filePath: file, removePath: join(blogDir, slug), isBundle: true };
    }
  }
  return null;
}

export function findIncomingArticleReferences(contentDir: string, targetSlug: string): string[] {
  const root = resolve(contentDir);
  const refs: string[] = [];
  const checkFile = (filePath: string) => {
    try {
      const parsed = parseFrontmatter(readFileSync(filePath, 'utf8'));
      if (parsed.data.draft === true) return;
      if (extractInternalArticleSlugs(parsed.body).includes(targetSlug)) {
        refs.push(relative(root, filePath).replaceAll('\\', '/'));
      }
    } catch {
      // Ignore unparseable files during reference scan; `check` reports syntax errors.
    }
  };

  const blogDir = join(root, 'blog');
  if (existsSync(blogDir)) {
    for (const entry of readdirSync(blogDir, { withFileTypes: true })) {
      if (entry.isFile() && MARKDOWN_EXT_PATTERN.test(entry.name)) {
        const slug = entry.name.replace(MARKDOWN_EXT_PATTERN, '');
        if (slug !== targetSlug) checkFile(join(blogDir, entry.name));
      } else if (entry.isDirectory() && entry.name !== targetSlug) {
        for (const indexName of ['index.mdx', 'index.md']) {
          const candidate = join(blogDir, entry.name, indexName);
          if (existsSync(candidate)) checkFile(candidate);
        }
      }
    }
  }
  for (const aboutName of ['about.mdx', 'about.md']) {
    const candidate = join(root, 'pages', aboutName);
    if (existsSync(candidate)) checkFile(candidate);
  }
  return refs.sort();
}

export interface CreateArticleOptions {
  readonly slug: string;
  readonly title?: string;
  readonly description?: string;
  readonly lang?: string;
  readonly tags?: readonly string[];
  readonly pubDate?: string;
  readonly draft?: boolean;
  readonly bundle?: boolean;
}

function formatYamlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export function createArticle(contentDir: string, options: CreateArticleOptions): string {
  const { slug } = options;
  if (!SLUG_PATTERN.test(slug)) {
    throw new Error(
      `Invalid slug "${slug}"; use lowercase ASCII letters, digits, and single hyphens.`,
    );
  }
  if (findArticleLocation(contentDir, slug)) {
    throw new Error(`Article "${slug}" already exists in ${contentDir}`);
  }
  const title =
    options.title?.trim() ||
    slug
      .split('-')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ');
  const description = options.description?.trim() || `Notes on ${title}.`;
  const lang = options.lang?.trim() || 'en';
  const pubDate = options.pubDate?.trim() || new Date().toISOString().slice(0, 10);
  const tags = (options.tags ?? []).map((tag) => tag.trim()).filter(Boolean);
  const draft = options.draft ?? false;

  const parsed = blogFrontmatterSchema.safeParse({
    title,
    description,
    lang,
    pubDate,
    tags,
    draft,
  });
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'frontmatter'}: ${issue.message}`)
      .join('; ');
    throw new Error(`Invalid article metadata: ${detail}`);
  }

  const blogDir = join(resolve(contentDir), 'blog');
  const filePath = options.bundle ? join(blogDir, slug, 'index.mdx') : join(blogDir, `${slug}.mdx`);
  mkdirSync(dirname(filePath), { recursive: true });

  const lines = [
    '---',
    `lang: ${lang}`,
    `title: ${formatYamlString(title)}`,
    `description: ${formatYamlString(description)}`,
    `pubDate: ${pubDate}`,
    `tags: [${tags.map(formatYamlString).join(', ')}]`,
    ...(draft ? ['draft: true'] : []),
    '---',
    '',
    'Write here.',
    '',
  ];
  writeFileSync(filePath, lines.join('\n'), 'utf8');
  return filePath;
}

export function setArticleDraft(
  contentDir: string,
  slug: string,
  draft: boolean,
): { filePath: string; incomingRefs: string[] } {
  const location = findArticleLocation(contentDir, slug);
  if (!location) throw new Error(`Article "${slug}" not found in ${contentDir}`);
  const incomingRefs = draft ? findIncomingArticleReferences(contentDir, slug) : [];
  const current = readFileSync(location.filePath, 'utf8');
  const updated = setFrontmatterBoolean(current, 'draft', draft);
  writeFileSync(location.filePath, updated, 'utf8');
  return { filePath: location.filePath, incomingRefs };
}

export function deleteArticle(
  contentDir: string,
  slug: string,
  options: { force?: boolean } = {},
): { removedPath: string; isBundle: boolean } {
  const location = findArticleLocation(contentDir, slug);
  if (!location) throw new Error(`Article "${slug}" not found in ${contentDir}`);
  const incomingRefs = findIncomingArticleReferences(contentDir, slug);
  if (incomingRefs.length > 0 && !options.force) {
    throw new Error(
      `Cannot delete "${slug}": referenced by ${incomingRefs.join(', ')}. Update those links or pass --force.`,
    );
  }
  rmSync(location.removePath, { recursive: location.isBundle, force: false });
  return { removedPath: location.removePath, isBundle: location.isBundle };
}

export function initContentDir(options: {
  readonly targetDir: string;
  readonly sourceContentDir: string;
  readonly empty?: boolean;
  readonly initGit?: boolean;
}): { targetDir: string; copiedBlogFiles: number; copiedPages: number } {
  const targetDir = resolve(options.targetDir);
  const blogDir = join(targetDir, 'blog');
  const pagesDir = join(targetDir, 'pages');
  mkdirSync(blogDir, { recursive: true });
  mkdirSync(pagesDir, { recursive: true });

  let copiedBlogFiles = 0;
  let copiedPages = 0;

  if (!options.empty) {
    const srcBlog = join(options.sourceContentDir, 'blog');
    if (existsSync(srcBlog)) {
      for (const entry of readdirSync(srcBlog, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const dest = join(blogDir, entry.name);
        if (!existsSync(dest)) {
          cpSync(join(srcBlog, entry.name), dest, { recursive: true });
          copiedBlogFiles += 1;
        }
      }
    }
    const srcPages = join(options.sourceContentDir, 'pages');
    if (existsSync(srcPages)) {
      for (const entry of readdirSync(srcPages, { withFileTypes: true })) {
        if (entry.name.startsWith('.')) continue;
        const dest = join(pagesDir, entry.name);
        if (!existsSync(dest)) {
          cpSync(join(srcPages, entry.name), dest, { recursive: true });
          copiedPages += 1;
        }
      }
    }
  } else if (!existsSync(join(pagesDir, 'about.mdx'))) {
    writeFileSync(
      join(pagesDir, 'about.mdx'),
      '---\ntitle: About\ndescription: About this blog\n---\n\nWrite about yourself here.\n',
      'utf8',
    );
    copiedPages = 1;
  }

  const gitignorePath = join(targetDir, '.gitignore');
  if (!existsSync(gitignorePath)) {
    writeFileSync(gitignorePath, '.DS_Store\n', 'utf8');
  }
  const readmePath = join(targetDir, 'README.md');
  if (!existsSync(readmePath)) {
    writeFileSync(
      readmePath,
      [
        '# Sionrbot Blog Content',
        '',
        'Standalone content collection for `sionrbot-blog`.',
        '',
        '- `blog/<slug>.mdx` or `blog/<slug>/index.mdx` (+ co-located images): blog posts',
        '- `pages/about.mdx`: About page content',
        '',
        'Managed via `vp run content <list|status|new|check|unpublish|delete|publish>` in `sionrbot-blog`.',
        '',
      ].join('\n'),
      'utf8',
    );
  }

  if (options.initGit !== false && !existsSync(join(targetDir, '.git'))) {
    execFileSync('git', ['init', '-b', 'main'], {
      cwd: targetDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  }

  return { targetDir, copiedBlogFiles, copiedPages };
}

export interface ContentGitChange {
  readonly code: string;
  readonly path: string;
}

export function getContentGitStatus(contentDir: string): ContentGitChange[] {
  const root = resolve(contentDir);
  if (!existsSync(join(root, '.git'))) return [];
  const raw = execFileSync(
    'git',
    ['-c', `safe.directory=${realpathSync(root)}`, 'status', '--porcelain=v1', '-uall'],
    {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 30_000,
    },
  );
  return raw
    .split('\n')
    .filter(Boolean)
    .map((line) => ({
      code: line.slice(0, 2).trim(),
      path: line.slice(3).trim(),
    }));
}

export function buildBatchCommitMessage(changes: readonly ContentGitChange[]): string {
  let added = 0;
  let modified = 0;
  let deleted = 0;
  for (const change of changes) {
    if (change.code.includes('D')) deleted += 1;
    else if (change.code.includes('A') || change.code === '??') added += 1;
    else modified += 1;
  }
  const parts: string[] = [];
  if (added > 0) parts.push(`+${added}`);
  if (modified > 0) parts.push(`~${modified}`);
  if (deleted > 0) parts.push(`-${deleted}`);
  return parts.length > 0 ? `content: publish batch (${parts.join(' ')})` : 'content: update';
}

export function parseGitHubRepoFromRemoteUrl(remoteUrl: string): string | null {
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)(?:\.git)?\/?$/.exec(
      remoteUrl.trim(),
    );
  return match ? match[1]! : null;
}
