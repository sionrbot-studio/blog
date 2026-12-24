import { describe, expect, test } from 'vite-plus/test';
import {
  deployRunSnapshot,
  repositoryReady,
  type DeployJob,
  type DeployRun,
} from '../../scripts/check-closeout';

const ready = {
  clean: true,
  localStable: true,
  branch: 'main',
  base: 'main',
  localBase: 'main-sha',
  remoteBefore: 'main-sha',
  remoteAfter: 'main-sha',
  mergeOnBase: true,
  pr: {
    number: 39,
    state: 'MERGED',
    url: '',
    baseRefName: 'main',
    headRefName: 'feature',
    headRefOid: 'squashed-sha',
    mergeCommit: { oid: 'feature-merge' },
  },
};

describe('closeout repository snapshot', () => {
  test('accepts a synchronized main branch with a merged PR', () => {
    expect(repositoryReady(ready)).toBe(true);
  });
  test.each([
    { localBase: 'feature-merge' },
    { remoteAfter: 'concurrent-merge' },
    { clean: false },
    { localStable: false },
    { branch: 'feature' },
    { mergeOnBase: false },
    { expectedAncestorOnBase: false },
    { pr: { ...ready.pr, state: 'CLOSED' } },
    { pr: { ...ready.pr, baseRefName: 'other' } },
  ])('rejects incomplete state %j', (change) => {
    expect(repositoryReady({ ...ready, ...change })).toBe(false);
  });
  test('accepts an explicit ancestor check when satisfied', () => {
    expect(repositoryReady({ ...ready, expectedAncestorOnBase: true })).toBe(true);
    expect(repositoryReady({ ...ready, expectedAncestorOnBase: null })).toBe(true);
  });
});

const executionSha = 'b'.repeat(40);
const deployRun: DeployRun = {
  id: 123,
  run_attempt: 2,
  path: '.github/workflows/deploy-site.yml',
  event: 'workflow_dispatch',
  display_title: 'deploy code=v1.13.0 content=main',
  head_sha: executionSha,
  head_branch: 'main',
  status: 'completed',
  conclusion: 'failure',
  html_url: 'https://github.com/owner/repo/actions/runs/123',
};
const targetJob = (name: string, conclusion: string): DeployJob => ({
  name,
  status: 'completed',
  conclusion,
  html_url: `https://github.com/owner/repo/actions/jobs/${name}`,
  steps: [
    { name: 'Deploy', status: 'completed', conclusion: 'success' },
    { name: 'Smoke', status: 'completed', conclusion },
  ],
});

describe('site deployment run snapshot', () => {
  test('extracts code and content refs from deploy-site.yml run-name and preserves job evidence', () => {
    const jobs = [targetJob('build_site', 'success'), targetJob('deploy_workers', 'failure')];
    const snapshot = deployRunSnapshot(deployRun, jobs);
    expect(snapshot.target).toEqual({
      codeRef: 'v1.13.0',
      contentRef: 'main',
      identitySource: 'workflow run-name',
    });
    expect(snapshot.executionSha).toBe(executionSha);
    expect(snapshot.build?.conclusion).toBe('success');
    expect(snapshot.workers?.steps?.[1]?.conclusion).toBe('failure');
    expect(snapshot.run.run_attempt).toBe(2);
  });

  test('accepts repository_dispatch deployments on main', () => {
    const snapshot = deployRunSnapshot({ ...deployRun, event: 'repository_dispatch' }, []);
    expect(snapshot.target.codeRef).toBe('v1.13.0');
    expect(snapshot.build).toBeNull();
    expect(snapshot.workers).toBeNull();
  });

  test.each([
    { path: '.github/workflows/ci.yml' },
    { display_title: 'invalid title' },
    { head_branch: 'release' },
    { event: 'push' },
    { run_attempt: 0 },
  ])('rejects an unrecognized or mismatched deploy run %j', (change) => {
    expect(() => deployRunSnapshot({ ...deployRun, ...change }, [])).toThrow();
  });

  test('rejects ambiguous jobs rather than selecting a successful duplicate', () => {
    expect(() =>
      deployRunSnapshot(deployRun, [
        targetJob('deploy_workers', 'success'),
        targetJob('deploy_workers', 'failure'),
      ]),
    ).toThrow('Ambiguous');
  });
});
