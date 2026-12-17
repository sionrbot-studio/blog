import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';

interface PullRequest {
  number: number;
  state: string;
  url: string;
  baseRefName: string;
  headRefName: string;
  headRefOid: string;
  mergeCommit: { oid: string } | null;
}

export function repositoryReady(snapshot: {
  clean: boolean;
  localStable: boolean;
  branch: string;
  base: string;
  localBase: string;
  remoteBefore: string;
  remoteAfter: string;
  pr: PullRequest;
  mergeOnBase: boolean;
  expectedAncestorOnBase?: boolean | null;
}): boolean {
  return (
    snapshot.clean &&
    snapshot.localStable &&
    snapshot.branch === snapshot.base &&
    snapshot.localBase === snapshot.remoteBefore &&
    snapshot.remoteBefore === snapshot.remoteAfter &&
    snapshot.pr.state === 'MERGED' &&
    snapshot.pr.baseRefName === snapshot.base &&
    snapshot.mergeOnBase &&
    snapshot.expectedAncestorOnBase !== false
  );
}

export interface DeployRun {
  id: number;
  run_attempt: number;
  path: string;
  event: string;
  display_title: string;
  head_sha: string;
  head_branch: string;
  status: string;
  conclusion: string | null;
  html_url: string;
}

export interface DeployJob {
  name: string;
  status: string;
  conclusion: string | null;
  html_url: string;
  steps?: { name: string; status: string; conclusion: string | null }[];
}

export function deployRunSnapshot(run: DeployRun, jobs: DeployJob[]) {
  const identity = /^deploy code=([^\s]+) content=([^\s]+)$/.exec(run.display_title);
  if (
    run.path.split('@')[0] !== '.github/workflows/deploy-site.yml' ||
    !identity ||
    !Number.isSafeInteger(run.run_attempt) ||
    run.run_attempt < 1 ||
    !['workflow_dispatch', 'repository_dispatch'].includes(run.event) ||
    run.head_branch !== 'main'
  ) {
    throw new Error('Expected a site deployment workflow run on main');
  }
  const job = (name: string) => {
    const matches = jobs.filter((entry) => entry.name === name);
    if (matches.length > 1) throw new Error(`Ambiguous ${name} job in current attempt`);
    return matches[0] ?? null;
  };
  return {
    run,
    target: {
      codeRef: identity[1]!,
      contentRef: identity[2]!,
      identitySource: 'workflow run-name',
    },
    executionSha: run.head_sha,
    build: job('build_site'),
    workers: job('deploy_workers'),
    jobs,
  };
}

function run(command: string, args: string[]): string {
  return execFileSync(command, args, {
    encoding: 'utf8',
    env: { ...process.env, GIT_OPTIONAL_LOCKS: '0', GH_PROMPT_DISABLED: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
  }).trim();
}

function main(): void {
  const { values } = parseArgs({
    options: {
      pr: { type: 'string' },
      run: { type: 'string' },
      remote: { type: 'string', default: 'origin' },
      base: { type: 'string', default: 'main' },
      'expect-ancestor': { type: 'string' },
    },
  });
  if (
    Boolean(values.pr) === Boolean(values.run) ||
    !/^[1-9]\d*$/.test(values.pr ?? values.run ?? '')
  ) {
    throw new Error(
      'Usage: node scripts/check-closeout.ts <--pr NUMBER | --run ID> [--remote origin] [--base main] [--expect-ancestor SHA]',
    );
  }
  const expectedAncestor = values['expect-ancestor'];
  if (expectedAncestor !== undefined && !/^[a-f0-9]{40}$/.test(expectedAncestor)) {
    throw new Error('--expect-ancestor requires a complete 40-character commit SHA');
  }
  const remote = values.remote;
  const base = values.base;
  if (remote.startsWith('-') || base.startsWith('-')) throw new Error('Invalid remote or base');
  run('git', ['check-ref-format', `refs/heads/${base}`]);
  const remoteUrl = run('git', ['remote', 'get-url', remote]);
  const match =
    /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([^/]+\/[^/]+?)\/?$/.exec(
      remoteUrl,
    );
  if (!match) throw new Error('Expected a github.com remote URL');
  const repository = match[1]!.replace(/\.git$/, '');
  const remoteHead = () => {
    const result = run('git', ['ls-remote', '--exit-code', remote, `refs/heads/${base}`]);
    const sha = result.split(/\s+/)[0];
    if (!sha || !/^[a-f0-9]{40,64}$/.test(sha)) throw new Error('Remote base SHA unavailable');
    return sha;
  };
  const remoteBefore = remoteHead();
  const localBase = run('git', ['rev-parse', '--verify', `refs/heads/${base}`]);
  const branch = run('git', ['branch', '--show-current']);
  const changes = run('git', ['status', '--porcelain=v1', '--untracked-files=all']);
  const pr = values.pr
    ? (JSON.parse(
        run('gh', [
          'pr',
          'view',
          values.pr,
          '--repo',
          repository,
          '--json',
          'number,state,url,baseRefName,headRefName,headRefOid,mergeCommit',
        ]),
      ) as PullRequest)
    : null;
  let mergeOnBase = false;
  if (pr?.mergeCommit) {
    try {
      run('git', ['merge-base', '--is-ancestor', pr.mergeCommit.oid, localBase]);
      mergeOnBase = true;
    } catch (error) {
      if ((error as { status?: number }).status !== 1) throw error;
    }
  }
  const branches = run('git', [
    'for-each-ref',
    '--format=%(refname:short) %(objectname) %(upstream:short)',
    'refs/heads/',
  ]);
  const remoteBranches = run('git', ['ls-remote', '--heads', remote]);
  const runsByCommit = new Map<string, unknown>();
  const workflowRunsFor = (sha: string) => {
    if (!runsByCommit.has(sha)) {
      runsByCommit.set(
        sha,
        JSON.parse(
          run('gh', [
            'run',
            'list',
            '--repo',
            repository,
            '--commit',
            sha,
            '--limit',
            '100',
            '--json',
            'databaseId,workflowName,event,headSha,status,conclusion,url',
          ]),
        ),
      );
    }
    return runsByCommit.get(sha);
  };
  const workflowRuns = workflowRunsFor(remoteBefore);
  const prWorkflowRuns = pr ? workflowRunsFor(pr.headRefOid) : [];
  const mergeWorkflowRuns = pr?.mergeCommit ? workflowRunsFor(pr.mergeCommit.oid) : [];
  let deployRun: ReturnType<typeof deployRunSnapshot> | null = null;
  if (values.run) {
    const readRun = () =>
      JSON.parse(run('gh', ['api', `repos/${repository}/actions/runs/${values.run}`])) as DeployRun;
    const selected = readRun();
    const pages = JSON.parse(
      run('gh', [
        'api',
        '--paginate',
        '--slurp',
        `repos/${repository}/actions/runs/${values.run}/attempts/${selected.run_attempt}/jobs?per_page=100`,
      ]),
    ) as { jobs: DeployJob[] }[];
    deployRun = deployRunSnapshot(
      selected,
      pages.flatMap((page) => page.jobs),
    );
    const after = readRun();
    if (after.run_attempt !== selected.run_attempt)
      throw new Error('Workflow attempt changed while reading jobs; repeat the snapshot');
  }
  let expectedAncestorOnBase: boolean | null = null;
  if (expectedAncestor !== undefined) {
    try {
      run('git', ['merge-base', '--is-ancestor', expectedAncestor, localBase]);
      expectedAncestorOnBase = true;
    } catch (error) {
      if ((error as { status?: number }).status !== 1) throw error;
      expectedAncestorOnBase = false;
    }
  }
  const localBaseAfter = run('git', ['rev-parse', '--verify', `refs/heads/${base}`]);
  const branchAfter = run('git', ['branch', '--show-current']);
  const changesAfter = run('git', ['status', '--porcelain=v1', '--untracked-files=all']);
  const localStable =
    localBase === localBaseAfter && branch === branchAfter && changes === changesAfter;
  const remoteAfter = remoteHead();
  const snapshot = {
    checkedAt: new Date().toISOString(),
    localStable,
    localBaseAfter,
    branchAfter,
    changesAfter,
    repository,
    remote,
    base,
    branch,
    clean: changes === '',
    changes,
    localBase,
    remoteBefore,
    remoteAfter,
    pr,
    mergeOnBase,
    expectedAncestor: expectedAncestor ?? null,
    expectedAncestorOnBase,
    branches,
    remoteBranches,
    workflowRuns,
    prWorkflowRuns,
    mergeWorkflowRuns,
    deployRun,
  };
  const ready = pr
    ? repositoryReady({ ...snapshot, pr })
    : snapshot.clean &&
      localStable &&
      branch === base &&
      localBase === remoteBefore &&
      remoteBefore === remoteAfter &&
      expectedAncestorOnBase !== false;
  console.log(
    JSON.stringify(
      {
        ...snapshot,
        repositoryReady: ready,
        scope:
          'Repository snapshot only; exit 0 does not certify deployment. Review PR checks, build_site, and deploy_workers smoke steps separately.',
      },
      null,
      2,
    ),
  );
  process.exitCode = ready ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main();
  } catch (error) {
    console.error(
      JSON.stringify({ error: error instanceof Error ? error.message : String(error) }),
    );
    process.exitCode = 2;
  }
}
