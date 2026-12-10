export interface ParsedArgs {
  positionals: string[];
  flags: Record<string, string | boolean>;
}

export function parseCliArgs(argv: string[]): ParsedArgs {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = Object.create(null) as Record<
    string,
    string | boolean
  >;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i]!;
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }

    if (token.startsWith('--')) {
      const body = token.slice(2);
      const eqIdx = body.indexOf('=');
      if (eqIdx >= 0) {
        const key = body.slice(0, eqIdx);
        const value = body.slice(eqIdx + 1);
        flags[key] = value;
      } else {
        const next = argv[i + 1];
        const boolean = [
          'json',
          'help',
          'version',
          'force-new',
          'bom',
          'require-trial-approval',
        ].includes(body);
        if (
          next !== undefined &&
          !next.startsWith('-') &&
          (!boolean || /^(true|false|yes|no|0|1)$/i.test(next))
        ) {
          flags[body] = next;
          i += 1;
        } else {
          flags[body] = true;
        }
      }
      continue;
    }

    if (token === '-h') {
      flags['help'] = true;
      continue;
    }
    if (token === '-v') {
      flags['version'] = true;
      continue;
    }

    positionals.push(token);
  }

  return { positionals, flags };
}

export function getStringFlag(
  flags: Record<string, string | boolean>,
  key: string,
): string | undefined {
  const value = flags[key];
  if (typeof value === 'string' && value.trim().length > 0) {
    return value.trim();
  }
  return undefined;
}

export function getBooleanFlag(
  flags: Record<string, string | boolean>,
  key: string,
): boolean | undefined {
  const value = flags[key];
  if (value === undefined) return undefined;
  if (typeof value === 'boolean') return value;
  const lower = value.toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no') return false;
  throw new Error(`Invalid boolean value for --${key}: "${value}"`);
}

export function getNumberFlag(
  flags: Record<string, string | boolean>,
  key: string,
): number | undefined {
  const raw = getStringFlag(flags, key);
  if (raw === undefined) return undefined;
  const parsed = Number(raw);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid numeric value for --${key}: "${raw}"`);
  }
  return parsed;
}
