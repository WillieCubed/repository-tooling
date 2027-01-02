import { spawnSync } from 'node:child_process';
import { CliError } from '../arguments.mjs';
import { standard } from '../standard.mjs';
import { RULESET_NAME, ruleFindings, rulesetFor, settingsDrift } from './policy.mjs';

/** One GitHub API call through the signed-in gh. Returns parsed JSON, or null for an empty body. */
function callGitHub(cwd) {
  return (method, endpoint, body, { paginate = false } = {}) => {
    const result = spawnSync(
      'gh',
      [
        'api',
        '--method',
        method,
        endpoint,
        ...(paginate ? ['--paginate', '--slurp'] : []),
        ...(body ? ['--input', '-'] : []),
      ],
      {
        cwd,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        ...(body ? { input: JSON.stringify(body) } : {}),
      },
    );
    if (result.error) throw new CliError(`gh could not run: ${result.error.message}`);
    if (result.status !== 0)
      throw new CliError(result.stderr.trim() || `gh api ${endpoint} failed.`);
    const text = result.stdout.trim();
    return text === '' ? null : JSON.parse(text);
  };
}

function ownedByStandard(repository) {
  return repository.owner.login.toLowerCase() === standard.owner.toLowerCase();
}

/** Everything about one repository that differs from the standard, with the write that fixes it. */
function inspect(call, name, options) {
  const repository = call('GET', `repos/${name}`);
  if (!ownedByStandard(repository))
    throw new CliError(`github: ${repository.full_name} is not owned by ${standard.owner}.`, 2);
  if (repository.archived) throw new CliError(`github: ${repository.full_name} is archived.`, 2);
  const base = `repos/${repository.full_name}`;
  const problems = [];
  const settings = settingsDrift(repository);
  if (settings.reasons.length > 0)
    problems.push({
      reasons: settings.reasons,
      fix: () => call('PATCH', base, settings.body),
    });
  const workflow = call('GET', `${base}/actions/permissions/workflow`);
  if (workflow?.can_approve_pull_request_reviews !== true)
    problems.push({
      reasons: ['GitHub Actions cannot open pull requests'],
      fix: () =>
        call('PUT', `${base}/actions/permissions/workflow`, {
          default_workflow_permissions: workflow?.default_workflow_permissions ?? 'read',
          can_approve_pull_request_reviews: true,
        }),
    });
  if (repository.private) return { repository, problems };

  if (call('GET', `${base}/private-vulnerability-reporting`)?.enabled !== true)
    problems.push({
      reasons: ['private vulnerability reporting is off'],
      fix: () => call('PUT', `${base}/private-vulnerability-reporting`),
    });

  const branch = encodeURIComponent(repository.default_branch);
  const effective = call('GET', `${base}/rules/branches/${branch}`);
  const summary = call('GET', `${base}/rulesets`).find(
    (ruleset) => ruleset.name === RULESET_NAME && ruleset.source_type === 'Repository',
  );
  const existing = summary && call('GET', `${base}/rulesets/${summary.id}`);
  const reasons = ruleFindings(effective, { owned: existing?.enforcement === 'active' });
  const requested = options.checks !== undefined || options.directPush !== undefined;
  if (requested && reasons.length === 0) reasons.push('the requested branch rules are not applied');
  if (reasons.length > 0)
    problems.push({
      reasons,
      fix: () => {
        if (!existing && options.checks === undefined)
          throw new CliError(
            `github: name the check ${repository.full_name} must pass with --required-check, or use --required-check none.`,
            2,
          );
        call(
          existing ? 'PUT' : 'POST',
          existing ? `${base}/rulesets/${existing.id}` : `${base}/rulesets`,
          rulesetFor({ existing, ...options }),
        );
      },
    });
  return { repository, problems };
}

function one(call, name, { apply, rules, write }) {
  const { repository, problems } = inspect(call, name, rules);
  const reasons = problems.flatMap((problem) => problem.reasons);
  if (apply) for (const { fix } of problems) fix();
  const left = apply
    ? inspect(call, repository.full_name, {}).problems.flatMap((problem) => problem.reasons)
    : reasons;
  write(`${repository.full_name}\n`);
  for (const reason of reasons)
    write(`  ${apply && !left.includes(reason) ? 'fixed' : 'wrong'}: ${reason}\n`);
  for (const reason of left.filter((entry) => !reasons.includes(entry)))
    write(`  wrong: ${reason}\n`);
  if (reasons.length === 0) write('  matches the standard\n');
  if (repository.private)
    write('  note: branch rules are not managed here, because GitHub Free has none for private\n');
  return left.length;
}

/** One more try for a read, so a dropped connection is not reported as a wrong setting. */
function readAgain(call, endpoint) {
  try {
    return call('GET', endpoint);
  } catch (error) {
    if (!(error instanceof CliError)) throw error;
    return call('GET', endpoint);
  }
}

/** Merge methods on every repository the owner has, except forks and archived ones. */
function all(call, apply, write) {
  const repositories = call('GET', 'user/repos?affiliation=owner&per_page=100', undefined, {
    paginate: true,
  })
    .flat()
    .filter((repository) => ownedByStandard(repository) && !repository.fork && !repository.archived)
    .sort((left, right) => left.full_name.localeCompare(right.full_name));
  let wrong = 0;
  let failed = 0;
  for (const { full_name: name } of repositories) {
    try {
      const { body, reasons } = settingsDrift(readAgain(call, `repos/${name}`), {
        mergeOnly: true,
      });
      if (reasons.length === 0) continue;
      if (!apply) {
        wrong += 1;
        write(`${name}: ${reasons.join(', ')}\n`);
        continue;
      }
      call('PATCH', `repos/${name}`, body);
      const left = settingsDrift(readAgain(call, `repos/${name}`), { mergeOnly: true }).reasons;
      if (left.length > 0) wrong += 1;
      write(`${name}: ${left.length > 0 ? `still wrong: ${left.join(', ')}` : 'fixed'}\n`);
    } catch (error) {
      if (!(error instanceof CliError)) throw error;
      failed += 1;
      write(`${name}: could not finish: ${error.message}\n`);
    }
  }
  const checked = repositories.length - failed;
  write(`${checked} repositories checked, ${wrong} wrong, ${failed} could not finish.\n`);
  return wrong + failed;
}

export async function github({
  cwd,
  options,
  call = callGitHub(cwd),
  write = (text) => process.stdout.write(text),
}) {
  const single = ['repo', 'required-check'].some((name) => options[name] !== undefined);
  if (options.all && (single || options.directPush))
    throw new CliError(
      'github: --all cannot be combined with --repo, --required-check or --direct-push.',
      2,
    );
  const named = options['required-check'];
  const rules = {
    ...(named === undefined
      ? {}
      : { checks: named === 'none' ? [] : named.split(',').map((name) => name.trim()) }),
    ...(options.directPush ? { directPush: true } : {}),
  };
  if (rules.checks?.includes('')) throw new CliError('github: a required check has no name.', 2);
  // gh fills in {owner}/{repo} from the checkout's own remote.
  const wrong = options.all
    ? all(call, options.apply, write)
    : one(call, options.repo ?? '{owner}/{repo}', { apply: options.apply, rules, write });
  if (wrong > 0) throw new CliError('');
}
