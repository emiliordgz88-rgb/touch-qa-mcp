// Adds touch-qa-mcp to every coding agent on this computer:
//
//   npx -y github:emiliordgz88-rgb/touch-qa-mcp setup      (again to update; "remove" to take it out)
//
// The tool is copied to ~/.touch-qa-mcp, so an agent starts it without the network. Each agent's own settings file gets
// one entry called "touch-qa", and everything else in that file stays. A file that can't be read is left alone.
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { findChrome } from './drivers.mjs'

const HERE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const NAME = 'touch-qa'

const onPath = (cmd) => (process.env.PATH ?? '').split(path.delimiter).filter(Boolean)
  .some((dir) => ['', '.exe', '.cmd'].some((ext) => existsSync(path.join(dir, cmd + ext))))

/** The settings text with our entry put in, or taken out when there is no entry. */
export function editJson(text, entry) {
  const all = text.trim() ? JSON.parse(text) : {}
  if (!all || typeof all !== 'object' || Array.isArray(all)) throw new Error('not a settings object')
  const { [NAME]: _, ...rest } = all.mcpServers ?? {}
  all.mcpServers = entry ? { ...rest, [NAME]: entry } : rest
  return JSON.stringify(all, null, 2) + '\n'
}
export function editToml(text, entry) {
  if (/^\s*mcp_servers\s*[.=]/m.test(text)) throw new Error('its servers are written on one line, which this can\'t edit safely')
  // Drop our table and its subtables, up to the next table. The name may be quoted.
  let ours = false
  const kept = text.split(/\r?\n/).filter((line) => {
    const table = /^\s*\[+\s*([^\]]+?)\s*\]+/.exec(line)?.[1].replace(/["'\s]/g, '')
    if (table) ours = table === `mcp_servers.${NAME}` || table.startsWith(`mcp_servers.${NAME}.`)
    return !ours
  }).join('\n').trimEnd()
  const mine = entry ? `[mcp_servers.${NAME}]\ncommand = ${JSON.stringify(entry.command)}\nargs = ${JSON.stringify(entry.args)}\n` : ''
  return [kept, mine].filter(Boolean).join(kept && mine ? '\n\n' : '') + (mine || !kept ? '' : '\n')
}

function agents() {
  const home = homedir(), at = (...p) => path.join(home, ...p)
  const claude = process.env.CLAUDE_CONFIG_DIR, codex = process.env.CODEX_HOME ?? at('.codex')
  return [
    { name: 'Claude Code', here: claude || existsSync(at('.claude')) || existsSync(at('.claude.json')) || onPath('claude'), file: claude ? path.join(claude, '.claude.json') : at('.claude.json'), edit: editJson, type: true },
    { name: 'Codex', here: existsSync(codex) || onPath('codex'), file: path.join(codex, 'config.toml'), edit: editToml },
    { name: 'Gemini CLI', here: existsSync(at('.gemini', 'settings.json')) || onPath('gemini'), file: at('.gemini', 'settings.json'), edit: editJson },
    { name: 'Antigravity', here: existsSync(at('.gemini', 'config')) || existsSync(at('.gemini', 'antigravity')) || onPath('agy'), file: at('.gemini', 'config', 'mcp_config.json'), edit: editJson },
    { name: 'Grok Build', here: existsSync(at('.grok')) || onPath('grok'), file: at('.grok', 'config.toml'), edit: editToml },
    { name: 'Grok Build app (Cursor)', here: existsSync(at('.cursor')), file: at('.cursor', 'mcp.json'), edit: editJson, type: true },
  ]
}

export function setup({ remove = false } = {}) {
  const to = path.join(homedir(), '.touch-qa-mcp')
  const entry = { command: process.execPath, args: [path.join(to, 'src', 'mcp.mjs')] }
  const say = [], done = []
  if (!remove && !(existsSync(to) && realpathSync(to) === realpathSync(HERE))) {
    mkdirSync(to, { recursive: true })
    rmSync(path.join(to, 'src'), { recursive: true, force: true })
    for (const f of ['src', 'package.json', 'LICENSE']) cpSync(path.join(HERE, f), path.join(to, f), { recursive: true })
  }
  let failed = false
  for (const a of agents().filter((a) => a.here)) {
    try {
      // Follow a linked settings file to the real one, so the link survives.
      const file = existsSync(a.file) ? realpathSync(a.file) : a.file
      const text = existsSync(file) ? readFileSync(file, 'utf8').replace(/^\uFEFF/, '') : ''
      if (remove && !text.includes(NAME)) continue
      const next = a.edit(text, remove ? null : a.type ? { type: 'stdio', ...entry } : entry)
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(`${file}.touch-qa-tmp`, next, { mode: existsSync(file) ? statSync(file).mode : 0o600 })
      renameSync(`${file}.touch-qa-tmp`, file)
      done.push(a.name)
      say.push(`${remove ? 'Removed from' : 'Added to'} ${a.name} (${a.file})`)
    } catch (e) {
      failed = true
      say.push(`Could not change ${a.name} (${a.file}): ${e.message}. The file was left as it was.${remove ? '' : ` Add this to it yourself:\n${a.edit('', entry)}`}`)
    }
  }
  if (remove) {
    say.push(done.length ? `Restart ${done.join(', ')}. You can now delete ${to}.` : 'It was not set up in any agent.')
    return { text: say.join('\n'), ok: !failed }
  }
  if (!done.length && !failed) {
    say.push(`No coding agent found on this computer. For any MCP client, add:\n${editJson('', entry)}`)
    failed = true
  }
  if (done.length) say.push(`Restart ${done.join(', ')}, start your app, then ask: "Check my app at all three iPhone sizes."`)
  try { findChrome() } catch { say.push('You still need Chrome or Edge: https://www.google.com/chrome'); failed = true }
  return { text: say.join('\n'), ok: !failed }
}
