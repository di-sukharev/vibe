// Blocks or requires confirmation for destructive commands that AGENTS.md forbids for agents.
// Mirrors .claude/settings.json and .codex/rules/safety.rules for Antigravity.

const gitOptionsWithValue = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace'])

const input = await readStdinJson()
const commandLine = input?.toolCall?.args?.CommandLine

if (typeof commandLine !== 'string' || commandLine.trim() === '') {
  allow()
}

const verdict = evaluateCommandLine(commandLine)
if (verdict) {
  console.log(JSON.stringify(verdict))
  process.exit(0)
}

allow()

function allow() {
  console.log('{}')
  process.exit(0)
}

async function readStdinJson() {
  const raw = await new Response(Bun.stdin.stream()).text()
  if (!raw.trim()) return null

  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

function evaluateCommandLine(commandLine) {
  let pendingAsk = null

  for (const tokens of splitCommandSegments(commandLine)) {
    const command = stripCommandPrefixes(tokens)
    if (command.length === 0) continue

    const verdict = checkCommand(command)
    if (!verdict) continue
    if (verdict.decision === 'deny') return verdict
    pendingAsk ??= verdict
  }

  return pendingAsk
}

function checkCommand(tokens) {
  const executable = basename(tokens[0])
  if (executable === 'git') return checkGitCommand(tokens.slice(1))
  if (executable === 'terraform') return checkTerraformCommand(tokens.slice(1))
  return null
}

function checkGitCommand(args) {
  const [subcommand, ...rest] = skipGitGlobalOptions(args)
  if (!subcommand) return null

  if (subcommand === 'stash') {
    return deny('AGENTS.md forbids git stash. Leave changes in the working tree or ask the user to run it.')
  }

  if (subcommand === 'reset' && rest.includes('--hard')) {
    return deny('A hard reset discards uncommitted work. Ask the user to run it.')
  }

  if (subcommand === 'clean') {
    return deny('git clean deletes untracked files, including other people’s work. Ask the user to run it.')
  }

  if (subcommand === 'checkout' && (rest.includes('--') || rest.includes('.'))) {
    return deny('This discards uncommitted changes. Ask the user to run it.')
  }

  if (subcommand === 'restore') {
    const stagedOnly =
      (rest.includes('--staged') || rest.includes('-S')) &&
      !rest.includes('--worktree') &&
      !rest.includes('-W')
    if (stagedOnly) return null

    if (rest.includes('.')) {
      return deny('git restore . discards all uncommitted changes. Ask the user to run it.')
    }

    return forceAsk('git restore discards uncommitted changes in the working tree. Confirm to proceed.')
  }

  if (
    subcommand === 'push' &&
    rest.some(
      (arg) =>
        arg === '-f' ||
        arg === '--force' ||
        arg === '--force-with-lease' ||
        arg.startsWith('--force-with-lease='),
    )
  ) {
    return deny('A force push rewrites shared history. Ask the user to run it.')
  }

  return null
}

function checkTerraformCommand(args) {
  const [subcommand] = skipTerraformGlobalOptions(args)
  if (!subcommand) return null

  if (subcommand === 'apply') {
    return forceAsk('terraform apply changes real infrastructure. Confirm to proceed.')
  }

  if (['destroy', 'state', 'import'].includes(subcommand)) {
    return deny('This changes or destroys real infrastructure state. Ask the user to run it.')
  }

  return null
}

function deny(reason) {
  return { decision: 'deny', reason }
}

function forceAsk(reason) {
  return { decision: 'force_ask', reason }
}

function skipGitGlobalOptions(args) {
  let index = 0
  while (index < args.length) {
    const token = args[index]
    if (!token.startsWith('-')) break
    index += gitOptionsWithValue.has(token) ? 2 : 1
  }
  return args.slice(index)
}

function skipTerraformGlobalOptions(args) {
  let index = 0
  while (index < args.length) {
    const token = args[index]
    if (!token.startsWith('-')) break
    index += token === '-chdir' ? 2 : 1
  }
  return args.slice(index)
}

function stripCommandPrefixes(tokens) {
  let index = 0
  while (index < tokens.length) {
    const token = tokens[index]
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(token)) {
      index += 1
      continue
    }
    if (token === 'env' || token === 'command') {
      index += 1
      continue
    }
    break
  }
  return tokens.slice(index)
}

function basename(value) {
  const slashIndex = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'))
  return slashIndex === -1 ? value : value.slice(slashIndex + 1)
}

/**
 * Splits a shell command line into token lists separated by `;`, `|`, `||`, `&&`, `&`, `(`, `)`,
 * or newlines while respecting single quotes, double quotes, and backslash escapes.
 */
function splitCommandSegments(commandLine) {
  const segments = []
  let currentSegment = []
  let currentToken = ''
  let quote = null

  const pushToken = () => {
    if (currentToken !== '') {
      currentSegment.push(currentToken)
      currentToken = ''
    }
  }

  const pushSegment = () => {
    pushToken()
    if (currentSegment.length > 0) {
      segments.push(currentSegment)
      currentSegment = []
    }
  }

  for (let i = 0; i < commandLine.length; i += 1) {
    const ch = commandLine[i]

    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < commandLine.length) {
        currentToken += commandLine[i + 1]
        i += 1
      } else if (ch === quote) {
        quote = null
      } else {
        currentToken += ch
      }
      continue
    }

    if (ch === '\\' && i + 1 < commandLine.length) {
      currentToken += commandLine[i + 1]
      i += 1
      continue
    }

    if (ch === "'" || ch === '"') {
      quote = ch
      continue
    }

    if (ch === ';' || ch === '\n' || ch === '(' || ch === ')') {
      pushSegment()
      continue
    }

    if (ch === '&' || ch === '|') {
      if (commandLine[i + 1] === ch) i += 1
      pushSegment()
      continue
    }

    if (/\s/.test(ch)) {
      pushToken()
      continue
    }

    currentToken += ch
  }

  pushSegment()
  return segments
}
