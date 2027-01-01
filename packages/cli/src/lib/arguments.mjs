export class CliError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.exitCode = exitCode;
  }
}

const flags = new Map([
  ['--dry-run', 'dryRun'],
  ['--staged', 'staged'],
  ['--production', 'production'],
  ['--all', 'all'],
  ['--apply', 'apply'],
  ['--direct-push', 'directPush'],
]);
const valued = new Set(['--filter', '--rotate', '--repo', '--required-check']);

/** `<command> [positional...] [--flag] [--option value]`. Unknown options are an error. */
export function parseArguments(argv) {
  const [first, ...rest] = argv;
  const command = first === '--help' ? 'help' : first;
  const options = {
    dryRun: false,
    staged: false,
    production: false,
    all: false,
    apply: false,
    directPush: false,
    positional: [],
  };

  for (let index = 0; index < rest.length; index += 1) {
    const argument = rest[index];
    if (flags.has(argument)) options[flags.get(argument)] = true;
    else if (argument === '--help') return { command: 'help', options };
    else if (valued.has(argument)) {
      const value = rest[index + 1];
      if (value === undefined || value.startsWith('--')) {
        throw new CliError(`Missing value for ${argument}.`, 2);
      }
      options[argument.slice(2)] = value;
      index += 1;
    } else if (argument.startsWith('--')) {
      throw new CliError(`Unexpected option: ${argument}`, 2);
    } else options.positional.push(argument);
  }

  return { command, options };
}
