import assert from 'node:assert/strict';
import test from 'node:test';

import { CliError } from '../packages/cli/src/lib/arguments.mjs';
import { github } from '../packages/cli/src/lib/github/index.mjs';
import { standard } from '../standard.config.ts';

const RIGHT = {
  allow_rebase_merge: true,
  allow_squash_merge: false,
  allow_merge_commit: false,
  delete_branch_on_merge: true,
  has_issues: true,
  has_wiki: false,
};
/** What GitHub gives a new repository. */
const NEW = {
  allow_rebase_merge: true,
  allow_squash_merge: true,
  allow_merge_commit: true,
  delete_branch_on_merge: false,
  has_issues: true,
  has_wiki: true,
};
const SCANNING = {
  secret_scanning: { status: 'enabled' },
  secret_scanning_push_protection: { status: 'enabled' },
};

/** A GitHub that remembers settings and rulesets, and logs every write. */
function fakeGitHub(entries) {
  const repositories = new Map(
    entries.map(
      ({
        name,
        owner = standard.owner,
        rulesets = [],
        reporting = false,
        workflowPermissions = {
          default_workflow_permissions: 'read',
          can_approve_pull_request_reviews: true,
        },
        ...rest
      }) => [
        `${owner}/${name}`,
        {
          rulesets,
          reporting,
          workflowPermissions,
          data: {
            full_name: `${owner}/${name}`,
            owner: { login: owner },
            private: true,
            fork: false,
            archived: false,
            default_branch: 'main',
            ...rest,
          },
        },
      ],
    ),
  );
  const writes = [];
  function updateRepositoryData(repository, method, body) {
    if (method === 'PATCH') {
      const { security_and_analysis: security, ...settings } = body;
      Object.assign(repository.data, settings);
      if (security)
        repository.data.security_and_analysis = {
          ...repository.data.security_and_analysis,
          ...security,
        };
    }
    return structuredClone(repository.data);
  }
  const call = (method, endpoint, body) => {
    if (method !== 'GET') writes.push(`${method} ${endpoint}`);
    if (endpoint.startsWith('user/repos')) return [[...repositories.values()].map((r) => r.data)];
    const [, owner, name, ...rest] = endpoint.split('/');
    const repository = repositories.get(`${owner}/${name}`);
    const resource = rest.join('/');
    if (resource === '') return updateRepositoryData(repository, method, body);
    if (resource === 'actions/permissions/workflow') {
      if (method === 'PUT') repository.workflowPermissions = { ...body };
      return structuredClone(repository.workflowPermissions);
    }
    if (resource === 'private-vulnerability-reporting') {
      if (method === 'PUT') repository.reporting = true;
      return { enabled: repository.reporting };
    }
    if (resource.startsWith('rules/branches/'))
      return repository.rulesets
        .filter(({ enforcement }) => enforcement === 'active')
        .flatMap(({ rules }) => rules);
    if (method === 'POST') {
      repository.rulesets.push({ id: 1, source_type: 'Repository', ...body });
      return null;
    }
    if (resource === 'rulesets') return repository.rulesets;
    const ruleset = repository.rulesets.find(({ id }) => String(id) === rest[1]);
    if (method === 'PUT') Object.assign(ruleset, body);
    return ruleset;
  };
  return { call, writes, repositories };
}

async function run(world, options) {
  let output = '';
  let failed = null;
  await github({
    cwd: '/',
    options: { all: false, apply: false, directPush: false, ...options },
    call: world.call,
    write: (text) => (output += text),
  }).catch((error) => (failed = error));
  return { output, failed };
}

const repo = (name) => `${standard.owner}/${name}`;

test('a check reports a new private repository and changes nothing', async () => {
  const world = fakeGitHub([{ name: 'new', ...NEW }]);
  const { output, failed } = await run(world, { repo: repo('new') });
  assert.equal(failed?.exitCode, 1);
  assert.match(output, /wrong: squash merges are on/);
  assert.match(output, /wrong: merge commits are on/);
  assert.deepEqual(world.writes, []);
});

test('applying turns squash merges off and a second run changes nothing', async () => {
  const world = fakeGitHub([{ name: 'new', ...NEW }]);
  const first = await run(world, { repo: repo('new'), apply: true });
  assert.equal(first.failed, null);
  assert.match(first.output, /fixed: squash merges are on/);
  assert.deepEqual(world.writes, [`PATCH repos/${repo('new')}`]);
  const second = await run(world, { repo: repo('new'), apply: true });
  assert.match(second.output, /matches the standard/);
  assert.equal(world.writes.length, 1);
});

test('a public repository gets rebase-only branch rules and its own check', async () => {
  const world = fakeGitHub([{ name: 'open', ...NEW, private: false }]);
  const { failed } = await run(world, {
    repo: repo('open'),
    apply: true,
    'required-check': 'test, lint',
  });
  assert.equal(failed, null);
  const { rulesets, reporting, data } = world.repositories.get(repo('open'));
  assert.equal(reporting, true);
  assert.deepEqual(data.security_and_analysis, SCANNING);
  const rule = (type) => rulesets[0].rules.find((entry) => entry.type === type);
  assert.deepEqual(rule('pull_request').parameters.allowed_merge_methods, ['rebase']);
  assert.deepEqual(
    rule('required_status_checks').parameters.required_status_checks.map(({ context }) => context),
    ['test', 'lint'],
  );
  assert.deepEqual(rulesets[0].bypass_actors, []);
});

test('public branch rules are not guessed when no check is named', async () => {
  const world = fakeGitHub([
    { name: 'open', ...RIGHT, private: false, reporting: true, security_and_analysis: SCANNING },
  ]);
  const { failed } = await run(world, { repo: repo('open'), apply: true });
  assert.match(failed.message, /--required-check/);
  assert.deepEqual(world.writes, []);
});

test('a direct-push exception is remembered by the ruleset itself', async () => {
  const world = fakeGitHub([{ name: 'tap', ...NEW, private: false }]);
  const options = { repo: repo('tap'), apply: true };
  await run(world, { ...options, 'required-check': 'none', directPush: true });
  const { rulesets } = world.repositories.get(repo('tap'));
  assert.deepEqual(
    rulesets[0].rules.map(({ type }) => type),
    ['deletion', 'non_fast_forward', 'required_linear_history'],
  );
  assert.equal((await run(world, { repo: repo('tap') })).failed, null);
  rulesets[0].rules.pop();
  assert.equal((await run(world, options)).failed, null);
  assert.equal(rulesets[0].rules.length, 3);
});

test('a ruleset with another name counts when its rules match', async () => {
  const rules = [
    { type: 'deletion' },
    { type: 'non_fast_forward' },
    { type: 'required_linear_history' },
    { type: 'pull_request', parameters: { allowed_merge_methods: ['rebase'] } },
    { type: 'required_status_checks', parameters: {} },
  ];
  const entry = {
    name: 'site',
    ...RIGHT,
    private: false,
    reporting: true,
    security_and_analysis: SCANNING,
    rulesets: [{ id: 9, name: 'Mine', source_type: 'Repository', enforcement: 'active', rules }],
  };
  assert.equal((await run(fakeGitHub([entry]), { repo: repo('site') })).failed, null);
  rules[3].parameters.allowed_merge_methods.push('squash');
  const { output } = await run(fakeGitHub([entry]), { repo: repo('site') });
  assert.match(output, /allow more than rebase merges/);
});

test('--all fixes only merge methods, and skips forks and archived repositories', async () => {
  const world = fakeGitHub([
    { name: 'old', ...NEW },
    { name: 'fork', ...NEW, fork: true },
    { name: 'shelved', ...NEW, archived: true },
    { name: 'right', ...RIGHT },
    { name: 'theirs', owner: 'SomeoneElse', ...NEW },
  ]);
  const { output, failed } = await run(world, { all: true, apply: true });
  assert.equal(failed, null);
  assert.deepEqual(world.writes, [`PATCH repos/${repo('old')}`]);
  assert.equal(world.repositories.get(repo('old')).data.allow_squash_merge, false);
  assert.equal(world.repositories.get(repo('old')).data.has_wiki, true);
  assert.match(output, /2 repositories checked, 0 wrong, 0 could not finish/);
});

test('--all tries a dropped read again and never calls it a wrong setting', async () => {
  const world = fakeGitHub([
    { name: 'once', ...RIGHT },
    { name: 'down', ...RIGHT },
  ]);
  const drops = { [`repos/${repo('once')}`]: 1, [`repos/${repo('down')}`]: 2 };
  const call = (method, endpoint, body) => {
    if (drops[endpoint] > 0) {
      drops[endpoint] -= 1;
      throw new CliError('timeout');
    }
    return world.call(method, endpoint, body);
  };
  const { output, failed } = await run({ call }, { all: true });
  assert.equal(failed?.exitCode, 1);
  assert.doesNotMatch(output, /once/);
  assert.match(output, /down: could not finish: timeout/);
  assert.match(output, /1 repositories checked, 0 wrong, 1 could not finish/);
});

test('a repository of another owner is refused', async () => {
  const world = fakeGitHub([{ name: 'theirs', owner: 'SomeoneElse', ...NEW }]);
  const { failed } = await run(world, { repo: 'SomeoneElse/theirs', apply: true });
  assert.equal(failed.exitCode, 2);
  assert.deepEqual(world.writes, []);
});

test('GitHub Actions pull request permission is checked and enabled without changing default permissions', async () => {
  const world = fakeGitHub([
    {
      name: 'private-app',
      ...RIGHT,
      workflowPermissions: {
        default_workflow_permissions: 'read',
        can_approve_pull_request_reviews: false,
      },
    },
  ]);
  const check = await run(world, { repo: repo('private-app') });
  assert.equal(check.failed?.exitCode, 1);
  assert.match(check.output, /wrong: GitHub Actions cannot open pull requests/);
  assert.deepEqual(world.writes, []);

  const first = await run(world, { repo: repo('private-app'), apply: true });
  assert.equal(first.failed, null);
  assert.match(first.output, /fixed: GitHub Actions cannot open pull requests/);
  assert.deepEqual(world.writes, [`PUT repos/${repo('private-app')}/actions/permissions/workflow`]);
  assert.deepEqual(world.repositories.get(repo('private-app')).workflowPermissions, {
    default_workflow_permissions: 'read',
    can_approve_pull_request_reviews: true,
  });

  const second = await run(world, { repo: repo('private-app'), apply: true });
  assert.equal(second.failed, null);
  assert.match(second.output, /matches the standard/);
  assert.equal(world.writes.length, 1);
});
