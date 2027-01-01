/** What the standard asks of a GitHub repository's settings. Pure: nothing here reaches GitHub. */

export const RULESET_NAME = 'personal-standard';

/** The GitHub Actions app. Binding a check to it stops another app from reporting the same name. */
const ACTIONS_APP = 15368;

const mergeSettings = {
  allow_rebase_merge: [true, 'rebase merges are off'],
  allow_squash_merge: [false, 'squash merges are on'],
  allow_merge_commit: [false, 'merge commits are on'],
};

const repositorySettings = {
  ...mergeSettings,
  delete_branch_on_merge: [true, 'merged branches are kept'],
  has_issues: [true, 'issues are off'],
  has_wiki: [false, 'the wiki is on'],
};

/** The PATCH body that corrects a repository's settings, and a plain reason for each part. */
export function settingsDrift(repository, { mergeOnly = false } = {}) {
  const body = {};
  const reasons = [];
  for (const [key, [wanted, reason]] of Object.entries(
    mergeOnly ? mergeSettings : repositorySettings,
  )) {
    if (repository[key] === wanted) continue;
    body[key] = wanted;
    reasons.push(repository[key] === undefined ? `${key} could not be read` : reason);
  }
  if (!mergeOnly && !repository.private) {
    const off = ['secret_scanning', 'secret_scanning_push_protection'].filter(
      (key) => repository.security_and_analysis?.[key]?.status !== 'enabled',
    );
    if (off.length > 0) {
      body.security_and_analysis = Object.fromEntries(
        off.map((key) => [key, { status: 'enabled' }]),
      );
      reasons.push(
        repository.security_and_analysis
          ? 'secret scanning or its push protection is off'
          : 'secret scanning could not be read; this gh sign-in is not an admin of the repository',
      );
    }
  }
  return { body, reasons };
}

const findRule = (rules, type) => rules.find((rule) => rule.type === type);

/** What is wrong with the rules in effect on the default branch. */
export function ruleFindings(rules, { owned }) {
  const reasons = [];
  if (!findRule(rules, 'deletion')) reasons.push('the main branch can be deleted');
  if (!findRule(rules, 'non_fast_forward')) reasons.push('the main branch can be force-pushed');
  if (!findRule(rules, 'required_linear_history'))
    reasons.push('the main branch accepts merge commits');
  const pulls = rules.filter(({ type }) => type === 'pull_request');
  const rebaseOnly = pulls.some(
    ({ parameters }) =>
      parameters?.allowed_merge_methods?.length === 1 &&
      parameters.allowed_merge_methods[0] === 'rebase',
  );
  if (pulls.length > 0 && !rebaseOnly)
    reasons.push('the main branch rules allow more than rebase merges');
  // The standard's own ruleset records a deliberate exception by leaving either rule out.
  if (!owned && pulls.length === 0) reasons.push('the main branch does not require a pull request');
  if (!owned && !findRule(rules, 'required_status_checks'))
    reasons.push('the main branch does not require a check');
  return reasons;
}

/**
 * The ruleset for a public repository. `checks` and `directPush` left undefined keep what the
 * repository's own copy of the ruleset already says.
 */
export function rulesetFor({ existing, checks, directPush }) {
  const before = existing?.rules ?? [];
  const keptPull = findRule(before, 'pull_request');
  const keptChecks = findRule(before, 'required_status_checks');
  const requirePull = directPush === undefined ? !existing || Boolean(keptPull) : !directPush;
  const required =
    checks?.map((context) => ({ context, integration_id: ACTIONS_APP })) ??
    keptChecks?.parameters?.required_status_checks ??
    [];
  const rules = [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    { type: 'required_linear_history' },
  ];
  if (requirePull)
    rules.push({
      type: 'pull_request',
      parameters: {
        allowed_merge_methods: ['rebase'],
        dismiss_stale_reviews_on_push: false,
        require_code_owner_review: false,
        require_last_push_approval: false,
        required_approving_review_count: 0,
        required_review_thread_resolution: false,
      },
    });
  if (required.length > 0)
    rules.push({
      type: 'required_status_checks',
      parameters: {
        strict_required_status_checks_policy: true,
        do_not_enforce_on_create: false,
        required_status_checks: required,
      },
    });
  return {
    name: RULESET_NAME,
    target: 'branch',
    enforcement: 'active',
    bypass_actors: [],
    conditions: { ref_name: { include: ['~DEFAULT_BRANCH'], exclude: [] } },
    rules,
  };
}
