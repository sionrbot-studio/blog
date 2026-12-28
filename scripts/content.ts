import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { parseDeploymentUrl } from './check-production-output.ts';
import {
  buildBatchCommitMessage,
  createArticle,
  deleteArticle,
  getContentGitStatus,
  initContentDir,
  parseGitHubRepoFromRemoteUrl,
  setArticleDraft,
  validateContentDir,
} from './content-lib.ts';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));
const defaultContentDir = resolve(projectRoot, '../sionrbot-content');

function usage(): string {
  return [
    'Usage: vp run content <command> [options]',
    '',
    'Commands:',
    '  init [--dir <path>] [--empty]             Bootstrap standalone content repository',
    '  list [--dir <path>]                       List blog posts and pages',
    '  status [--dir <path>]                     Show pending local content changes',
    '  new <slug> [--title ...] [--description ...] [--lang en] [--tags a,b] [--date YYYY-MM-DD] [--draft] [--bundle]',
    '  check [--dir <path>] [--build]            Validate schema, assets, and links (optionally run Astro build)',
    '  unpublish <slug> [--dir <path>]           Mark an article draft: true (takes offline on next publish)',
    '  republish <slug> [--dir <path>]           Mark an article draft: false (restores on next publish)',
    '  delete <slug> [--force] [--publish]       Delete an article (and optionally publish immediately to take offline)',
    '  publish [--code-ref latest] [--message ...] [--build] [--no-deploy] [--dry-run]',
    '                                            Validate, batch-commit/push content, and trigger deploy-site.yml',
    '',
    'Environment:',
    '  CONTENT_DIR     Default content repository path (fallback: ../sionrbot-content)',
  ].join('\n');
}

function resolveTargetDir(flagDir: string | undefined): string {
  if (flagDir?.trim()) return resolve(flagDir.trim());
  if (process.env.CONTENT_DIR?.trim()) return resolve(process.env.CONTENT_DIR.trim());
  return defaultContentDir;
}

function runCommand(
  command: string,
  args: readonly string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; inherit?: boolean } = {},
): string {
  const result = execFileSync(command, [...args], {
    cwd: options.cwd,
    env: options.env ?? process.env,
    encoding: 'utf8',
    stdio: options.inherit ? 'inherit' : ['ignore', 'pipe', 'pipe'],
    timeout: 180_000,
    maxBuffer: 16 * 1024 * 1024,
  });
  return typeof result === 'string' ? result.trim() : '';
}

function gitIn(dir: string, args: readonly string[]): string {
  return runCommand('git', ['-c', `safe.directory=${realpathSync(dir)}`, ...args], { cwd: dir });
}

function inferRepoSlug(dir: string): string | null {
  try {
    const url = gitIn(dir, ['remote', 'get-url', 'origin']);
    return parseGitHubRepoFromRemoteUrl(url);
  } catch {
    return null;
  }
}

function runLocalBuildCheck(contentDir: string): void {
  const site = parseDeploymentUrl(process.env.SITE_URL ?? 'https://sionrbot.xyz/');
  console.log(`Running production build verification with CONTENT_DIR=${contentDir}...`);
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    CONTENT_DIR: contentDir,
    SITE_URL: site.href,
  };
  const vpBin = existsSync(join(projectRoot, 'node_modules/.bin/vp'))
    ? join(projectRoot, 'node_modules/.bin/vp')
    : 'vp';
  runCommand(vpBin, ['run', '--no-cache', 'build'], { cwd: projectRoot, env, inherit: true });
  runCommand(process.execPath, ['scripts/check-production-output.ts', 'dist', site.href], {
    cwd: projectRoot,
    env,
    inherit: true,
  });
}

function printValidation(contentDir: string): boolean {
  const result = validateContentDir(contentDir);
  if (result.ok) {
    const publishedCount = result.posts.filter((post) => !post.draft).length;
    const draftCount = result.posts.length - publishedCount;
    console.log(
      `Content schema check passed (${publishedCount} published, ${draftCount} draft, ${result.pages.length} page(s)) in ${result.contentDir}`,
    );
    return true;
  }
  console.error(`Content schema check failed with ${result.errors.length} error(s):`);
  for (const err of result.errors) {
    const location = err.field ? `${err.file} [${err.field}]` : err.file;
    console.error(`  - ${location}: ${err.message}`);
  }
  return false;
}

function publishContent(options: {
  contentDir: string;
  codeRef: string;
  codeRepo?: string;
  message?: string;
  build: boolean;
  dryRun: boolean;
  noDeploy: boolean;
}): void {
  const { contentDir, codeRef, build, dryRun, noDeploy } = options;
  if (!printValidation(contentDir)) {
    throw new Error('Aborting publish because content validation failed.');
  }
  if (build) {
    runLocalBuildCheck(contentDir);
  }

  const changes = getContentGitStatus(contentDir);
  const branch = gitIn(contentDir, ['branch', '--show-current']);
  if (!branch) throw new Error('Cannot publish from a detached HEAD. Switch to a branch first.');
  const commitMessage = options.message?.trim() || buildBatchCommitMessage(changes);
  const codeRepo = options.codeRepo?.trim() || inferRepoSlug(projectRoot) || 'sionrbot-studio/blog';

  if (dryRun) {
    console.log('[dry-run] Content publish plan:');
    console.log(`  Content dir : ${contentDir}`);
    console.log(`  Pending diff: ${changes.length} file(s)`);
    for (const change of changes) {
      console.log(`    ${change.code.padEnd(2)} ${change.path}`);
    }
    if (changes.length > 0) {
      console.log(`  Commit msg  : ${commitMessage}`);
    }
    if (!noDeploy) {
      console.log(
        `  Deploy cmd  : gh workflow run deploy-site.yml --repo ${codeRepo} -f code_ref=${codeRef} -f content_ref=<pushed-sha>`,
      );
    }
    return;
  }

  if (changes.length > 0) {
    gitIn(contentDir, ['add', '-A']);
    gitIn(contentDir, ['commit', '-m', commitMessage]);
    console.log(`Committed ${changes.length} content change(s): ${commitMessage}`);
  } else {
    console.log('No uncommitted content changes; publishing current content HEAD.');
  }

  const contentSha = gitIn(contentDir, ['rev-parse', 'HEAD']);
  let hasOrigin = false;
  try {
    gitIn(contentDir, ['remote', 'get-url', 'origin']);
    hasOrigin = true;
  } catch {
    hasOrigin = false;
  }

  if (!hasOrigin) {
    throw new Error(
      `Content repository "${contentDir}" has no "origin" remote configured. Add origin (e.g. git -C ${contentDir} remote add origin git@github.com:sionrbot-studio/content.git) before publishing.`,
    );
  }

  console.log(`Pushing ${branch} (${contentSha.slice(0, 7)}) to origin...`);
  gitIn(contentDir, ['push', '-u', 'origin', branch]);

  if (noDeploy) {
    console.log(`Pushed content ${contentSha.slice(0, 7)} without triggering site deployment.`);
    return;
  }

  console.log(
    `Triggering deploy-site.yml on ${codeRepo} (code_ref=${codeRef}, content_ref=${contentSha.slice(0, 7)})...`,
  );
  const dispatchArgs = [
    'workflow',
    'run',
    'deploy-site.yml',
    '--repo',
    codeRepo,
    '-f',
    `code_ref=${codeRef}`,
    '-f',
    `content_ref=${contentSha}`,
    '-f',
    `reason=${commitMessage}`,
  ];
  runCommand('gh', dispatchArgs, { cwd: projectRoot, inherit: true });
  console.log('Site deployment workflow dispatched.');
}

function main(): void {
  const { values, positionals } = parseArgs({
    args: process.argv.slice(2),
    allowPositionals: true,
    options: {
      dir: { type: 'string' },
      title: { type: 'string' },
      description: { type: 'string' },
      lang: { type: 'string' },
      tags: { type: 'string' },
      date: { type: 'string' },
      draft: { type: 'boolean', default: false },
      bundle: { type: 'boolean', default: false },
      empty: { type: 'boolean', default: false },
      force: { type: 'boolean', default: false },
      publish: { type: 'boolean', default: false },
      build: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      'no-deploy': { type: 'boolean', default: false },
      'code-ref': { type: 'string', default: 'latest' },
      'code-repo': { type: 'string' },
      message: { type: 'string', short: 'm' },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });

  const [command, arg] = positionals;
  if (values.help || !command) {
    console.log(usage());
    return;
  }

  const contentDir = resolveTargetDir(values.dir);

  switch (command) {
    case 'init': {
      const result = initContentDir({
        targetDir: contentDir,
        sourceContentDir: join(projectRoot, 'src/content'),
        empty: values.empty,
      });
      console.log(
        `Initialized content repository at ${result.targetDir} (copied ${result.copiedBlogFiles} blog item(s), ${result.copiedPages} page(s)).`,
      );
      if (!printValidation(result.targetDir)) {
        process.exitCode = 1;
      }
      return;
    }

    case 'list': {
      const result = validateContentDir(contentDir);
      console.log(`Content collection: ${result.contentDir}`);
      console.log(`\nBlog posts (${result.posts.length}):`);
      for (const post of result.posts) {
        const status = post.draft ? 'draft    ' : 'published';
        const date = post.pubDate.toISOString().slice(0, 10);
        console.log(`  [${status}] ${date}  ${post.lang.padEnd(7)} ${post.slug}  — ${post.title}`);
      }
      console.log(`\nPages (${result.pages.length}):`);
      for (const page of result.pages) {
        console.log(`  [page     ] ${page.lang.padEnd(7)} ${page.id}  — ${page.title}`);
      }
      if (!result.ok) {
        console.error(
          `\nWarning: ${result.errors.length} validation error(s) found. Run "vp run content check".`,
        );
        process.exitCode = 1;
      }
      return;
    }

    case 'status': {
      const changes = getContentGitStatus(contentDir);
      console.log(`Content directory: ${contentDir}`);
      if (changes.length === 0) {
        console.log('Clean (no pending uncommitted content changes).');
      } else {
        console.log(`Pending changes (${changes.length}):`);
        for (const change of changes) {
          console.log(`  ${change.code.padEnd(2)} ${change.path}`);
        }
      }
      return;
    }

    case 'new': {
      if (!arg) throw new Error('Usage: vp run content new <slug> [options]');
      const tags = values.tags
        ? values.tags
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean)
        : [];
      const createdPath = createArticle(contentDir, {
        slug: arg,
        title: values.title,
        description: values.description,
        lang: values.lang,
        tags,
        pubDate: values.date,
        draft: values.draft,
        bundle: values.bundle,
      });
      console.log(`Created article: ${createdPath}`);
      return;
    }

    case 'check': {
      if (!printValidation(contentDir)) {
        process.exitCode = 1;
        return;
      }
      if (values.build) {
        runLocalBuildCheck(contentDir);
      }
      return;
    }

    case 'unpublish': {
      if (!arg) throw new Error('Usage: vp run content unpublish <slug>');
      const { filePath, incomingRefs } = setArticleDraft(contentDir, arg, true);
      console.log(`Marked "${arg}" as draft in ${filePath}.`);
      if (incomingRefs.length > 0) {
        console.warn(
          `Warning: published content still links to /articles/${arg}/: ${incomingRefs.join(', ')}`,
        );
      }
      if (values.publish) {
        publishContent({
          contentDir,
          codeRef: values['code-ref'],
          codeRepo: values['code-repo'],
          message: values.message ?? `content: unpublish ${arg}`,
          build: values.build,
          dryRun: values['dry-run'],
          noDeploy: values['no-deploy'],
        });
      }
      return;
    }

    case 'republish': {
      if (!arg) throw new Error('Usage: vp run content republish <slug>');
      const { filePath } = setArticleDraft(contentDir, arg, false);
      console.log(`Marked "${arg}" as published (draft: false) in ${filePath}.`);
      if (values.publish) {
        publishContent({
          contentDir,
          codeRef: values['code-ref'],
          codeRepo: values['code-repo'],
          message: values.message ?? `content: republish ${arg}`,
          build: values.build,
          dryRun: values['dry-run'],
          noDeploy: values['no-deploy'],
        });
      }
      return;
    }

    case 'delete': {
      if (!arg) throw new Error('Usage: vp run content delete <slug> [--force] [--publish]');
      const { removedPath } = deleteArticle(contentDir, arg, { force: values.force });
      console.log(`Deleted article "${arg}": ${removedPath}`);
      if (values.publish) {
        publishContent({
          contentDir,
          codeRef: values['code-ref'],
          codeRepo: values['code-repo'],
          message: values.message ?? `content: remove ${arg}`,
          build: values.build,
          dryRun: values['dry-run'],
          noDeploy: values['no-deploy'],
        });
      }
      return;
    }

    case 'publish': {
      publishContent({
        contentDir,
        codeRef: values['code-ref'],
        codeRepo: values['code-repo'],
        message: values.message,
        build: values.build,
        dryRun: values['dry-run'],
        noDeploy: values['no-deploy'],
      });
      return;
    }

    default:
      throw new Error(`Unknown command "${command}".\n\n${usage()}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error: unknown) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
