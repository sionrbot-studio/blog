import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export function evaluateCiGate(env) {
  const {
    JOB_RESULTS,
    CI_SCOPE: scope,
    CI_REASON: reason,
    EVENT_NAME: event,
    PREVIEW_EXPECTED: preview,
    GITHUB_STEP_SUMMARY,
  } = env;
  const jobs = JSON.parse(JOB_RESULTS);
  const failures = [];
  const fast = scope === 'docs-only';
  if (!fast && scope !== 'full') failures.push(`Invalid scope: ${scope}`);
  if (!['pull_request', 'workflow_dispatch'].includes(event) || (fast && event !== 'pull_request'))
    failures.push(`Invalid event for ${scope}: ${event}`);
  if (
    !['true', 'false'].includes(preview) ||
    (preview === 'true' && (fast || event !== 'pull_request'))
  )
    failures.push(`Invalid preview expectation: ${preview}`);

  const verification = fast ? ['skipped', 'success'] : ['success'];
  const expected = {
    stage_preflight: ['success'],
    verify_contracts: verification,
    verify_e2e: verification,
    verify_lighthouse: verification,
    verify_preview: fast ? verification : [preview === 'true' ? 'success' : 'skipped'],
  };

  const summary = [
    '### CI gate',
    '',
    `Scope: ${scope} (${reason || 'unspecified'})`,
    '',
    '| Job | Result | Expected |',
    '| --- | --- | --- |',
  ];
  for (const [name, allowed] of Object.entries(expected)) {
    const result = jobs?.[name]?.result ?? 'missing';
    summary.push(`| ${name} | ${result} | ${allowed.join(' or ')} |`);
    if (!allowed.includes(result))
      failures.push(`${name}: ${result}, expected ${allowed.join(' or ')}`);
  }
  const summaryText = summary.join('\n') + '\n';
  if (GITHUB_STEP_SUMMARY) appendFileSync(GITHUB_STEP_SUMMARY, summaryText);
  return { failures, summary: summaryText };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { failures } = evaluateCiGate(process.env);
  if (failures.length) {
    console.error(failures.join('\n'));
    process.exitCode = 1;
  }
}
