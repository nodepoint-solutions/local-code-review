// src/main/__tests__/integrations.test.ts
//
// refreshInstalledIntegrations writes into the user's own tool configs, so
// these tests run against a throwaway home directory.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import path from 'path'

// Hoisted above the imports, so it cannot use them
const { fakeHome, nodePath } = vi.hoisted(() => ({
  fakeHome: `${process.env['TMPDIR'] ?? '/tmp'}/lcr-integrations-home-${process.pid}`,
  nodePath: { value: '/usr/local/bin/node' as string | null },
}))

vi.mock('electron', () => ({
  app: { isPackaged: false, getAppPath: () => '/opt/local-code-review' },
}))

vi.mock('child_process', () => ({
  execSync: () => {
    if (nodePath.value === null) throw new Error('node not found on PATH')
    return `${nodePath.value}\n`
  },
}))

vi.mock('os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('os')>()
  return { ...actual, default: { ...actual, homedir: () => fakeHome }, homedir: () => fakeHome }
})

const { refreshInstalledIntegrations, installIntegrations, getIntegrations } =
  await import('../integrations')

const claudeConfig = path.join(fakeHome, '.claude.json')
const claudeSkill = path.join(fakeHome, '.claude', 'skills', 'local-code-review', 'SKILL.md')
const createPrSkill = path.join(
  fakeHome,
  '.claude',
  'skills',
  'local-code-review-create-pr',
  'SKILL.md'
)

function readJson(filePath: string): Record<string, never> {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'))
}

describe('refreshInstalledIntegrations', () => {
  beforeEach(() => {
    fs.rmSync(fakeHome, { recursive: true, force: true })
    fs.mkdirSync(fakeHome, { recursive: true })
    nodePath.value = '/usr/local/bin/node'
  })

  afterEach(() => fs.rmSync(fakeHome, { recursive: true, force: true }))

  it('updates an entry the user already connected, keeping the rest of the file', () => {
    fs.writeFileSync(
      claudeConfig,
      JSON.stringify({
        projects: { '/work/thing': { history: ['a'] } },
        mcpServers: {
          'local-code-review': { type: 'stdio', command: 'node', args: ['/old/path.js'] },
          'other-server': { command: 'other' },
        },
      }),
      'utf8'
    )

    refreshInstalledIntegrations()

    const config = readJson(claudeConfig) as never as {
      projects: unknown
      mcpServers: Record<string, { args: string[]; env: Record<string, string> }>
    }
    expect(config.mcpServers['local-code-review'].args).toEqual([
      path.join('/opt/local-code-review', 'dist', 'mcp-server', 'index.js'),
    ])
    expect(config.mcpServers['local-code-review'].env['LOCAL_REVIEW_STATE_DIR']).toBeTruthy()
    // Nothing else in the user's file is disturbed
    expect(config.mcpServers['other-server']).toEqual({ command: 'other' })
    expect(config.projects).toEqual({ '/work/thing': { history: ['a'] } })
  })

  it('leaves a tool the user never connected alone', () => {
    fs.writeFileSync(claudeConfig, JSON.stringify({ mcpServers: { 'other-server': {} } }), 'utf8')

    refreshInstalledIntegrations()

    const config = readJson(claudeConfig) as never as { mcpServers: Record<string, unknown> }
    expect(config.mcpServers['local-code-review']).toBeUndefined()
    expect(getIntegrations().find((i) => i.id === 'claudeCode')!.installed).toBe(false)
  })

  it('writes no config at all when the tool has never been set up', () => {
    refreshInstalledIntegrations()

    expect(fs.existsSync(claudeConfig)).toBe(false)
  })

  it('touches nothing on a launch that changes neither config nor skills', () => {
    fs.writeFileSync(
      claudeConfig,
      JSON.stringify({
        mcpServers: { 'local-code-review': { type: 'stdio', command: 'x', args: [] } },
      }),
      'utf8'
    )
    fs.mkdirSync(path.dirname(claudeSkill), { recursive: true })
    fs.writeFileSync(claudeSkill, 'stale', 'utf8')
    // First launch brings both up to date
    refreshInstalledIntegrations()

    const writes = vi.spyOn(fs, 'writeFileSync')
    refreshInstalledIntegrations()

    expect(writes).not.toHaveBeenCalled()
    writes.mockRestore()
  })

  it('keeps a resolved node path when this launch cannot find node', () => {
    fs.writeFileSync(
      claudeConfig,
      JSON.stringify({
        mcpServers: {
          'local-code-review': { type: 'stdio', command: '/opt/homebrew/bin/node', args: [] },
        },
      }),
      'utf8'
    )
    // A launch from Finder gets a minimal PATH
    nodePath.value = null

    refreshInstalledIntegrations()

    const config = readJson(claudeConfig) as never as {
      mcpServers: Record<string, { command: string }>
    }
    expect(config.mcpServers['local-code-review'].command).toBe('/opt/homebrew/bin/node')
  })

  it('brings an installed skill up to the current text', () => {
    fs.mkdirSync(path.dirname(claudeSkill), { recursive: true })
    fs.writeFileSync(claudeSkill, 'old skill text', 'utf8')

    refreshInstalledIntegrations()

    expect(fs.readFileSync(claudeSkill, 'utf8')).not.toBe('old skill text')
    expect(fs.readFileSync(claudeSkill, 'utf8')).toContain('name: local-code-review')
    // A skill added by a later version arrives with the refresh
    expect(fs.existsSync(createPrSkill)).toBe(true)
    expect(fs.readFileSync(createPrSkill, 'utf8')).toContain('create_pr adds it to the app')
  })

  it('tells agents to find a PR by branch, edit it, and undo a close', () => {
    fs.mkdirSync(path.dirname(claudeSkill), { recursive: true })
    fs.writeFileSync(claudeSkill, 'old skill text', 'utf8')

    refreshInstalledIntegrations()

    const createPrText = fs.readFileSync(createPrSkill, 'utf8')
    expect(createPrText).toContain('list_prs(repo_path, status: "open", compare_branch)')
    expect(createPrText).toContain('update_pr')
    expect(fs.readFileSync(claudeSkill, 'utf8')).toContain('reopen_pr')
  })

  it('installs no skills for an ecosystem the user never connected', () => {
    refreshInstalledIntegrations()

    expect(fs.existsSync(claudeSkill)).toBe(false)
  })
})

describe('installIntegrations', () => {
  beforeEach(() => {
    fs.rmSync(fakeHome, { recursive: true, force: true })
    fs.mkdirSync(fakeHome, { recursive: true })
  })

  afterEach(() => fs.rmSync(fakeHome, { recursive: true, force: true }))

  function statusOf(id: string) {
    return getIntegrations().find((i) => i.id === id)!
  }

  it.each([
    ['comments and trailing commas', '{\n  // mine\n  "theme": "dark",\n}\n'],
    ['a truncated write', '{ "projects": { "/work"'],
    ['a value that is not an object', '["theme"]'],
  ])('leaves a config file with %s exactly as it was', (_label, content) => {
    fs.writeFileSync(claudeConfig, content, 'utf8')

    installIntegrations()

    expect(fs.readFileSync(claudeConfig, 'utf8')).toBe(content)
    expect(statusOf('claudeCode').installed).toBe(false)
    expect(statusOf('claudeCode').configError).toContain(claudeConfig)
  })

  it('still connects the other tools when one config file cannot be read', () => {
    fs.writeFileSync(claudeConfig, '{ // mine\n}', 'utf8')
    fs.mkdirSync(path.join(fakeHome, '.copilot'))

    installIntegrations()

    expect(statusOf('copilotCli')).toMatchObject({ installed: true, configError: null })
  })

  it('fills in a config file that exists but is empty', () => {
    fs.writeFileSync(claudeConfig, '\n', 'utf8')

    installIntegrations()

    expect(statusOf('claudeCode')).toMatchObject({ installed: true, configError: null })
  })

  it.each([
    ['cursor', path.join('.cursor', 'mcp.json')],
    ['windsurf', path.join('.codeium', 'windsurf', 'mcp_config.json')],
  ])('connects %s through the MCP config file that it reads', (id, file) => {
    const configPath = path.join(fakeHome, file)
    fs.mkdirSync(path.dirname(configPath), { recursive: true })
    fs.writeFileSync(configPath, JSON.stringify({ mcpServers: { other: { command: 'x' } } }))

    installIntegrations()

    const { mcpServers } = JSON.parse(fs.readFileSync(configPath, 'utf8'))
    expect(Object.keys(mcpServers)).toEqual(['other', 'local-code-review'])
    expect(statusOf(id).installed).toBe(true)
  })
})
