import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest'
import { render, screen, waitFor, act } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import Settings from '../screens/Settings'
import { installMockApi } from './helpers/mock-api'
import { useStore } from '../store'

function renderSettings() {
  return render(
    <MemoryRouter>
      <Settings />
    </MemoryRouter>
  )
}

describe('Settings terminal picker', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('lists installed terminals and saves the choice', async () => {
    const api = installMockApi({
      listTerminals: vi.fn().mockResolvedValue(['Terminal', 'Ghostty']),
      getSetting: vi.fn().mockResolvedValue(null),
    })
    renderSettings()

    // Options render only once `listTerminals` resolves, so waiting on one of
    // them (rather than the combobox itself, which exists from first paint)
    // ensures the async update is settled before we interact with the field.
    await screen.findByRole('option', { name: 'Ghostty' })
    const picker = screen.getByRole('combobox', { name: /terminal/i })
    expect(picker).toHaveValue('Terminal')
    expect(screen.getByRole('option', { name: 'Terminal.app' })).toBeInTheDocument()

    // The change handler awaits `setSetting` before settling, so the
    // selection is wrapped in one act() scope to let that commit land inside
    // it rather than after the test moves on.
    await act(async () => {
      await userEvent.selectOptions(picker, 'Ghostty')
    })

    await waitFor(() => expect(api.setSetting).toHaveBeenCalledWith('terminal_app', 'Ghostty'))
  })

  it('preselects the saved terminal when one is stored', async () => {
    installMockApi({
      listTerminals: vi.fn().mockResolvedValue(['Terminal', 'iTerm', 'Ghostty']),
      getSetting: vi
        .fn()
        .mockImplementation((key: string) =>
          Promise.resolve(key === 'terminal_app' ? 'iTerm' : null)
        ),
    })
    renderSettings()

    await screen.findByRole('option', { name: 'iTerm2' })
    const picker = screen.getByRole('combobox', { name: /terminal/i })
    await waitFor(() => expect(picker).toHaveValue('iTerm'))
  })
})

describe('Settings MCP integrations', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('tells the user which config file the app could not read', async () => {
    installMockApi({
      getIntegrations: vi.fn().mockResolvedValue([
        {
          id: 'cursor',
          name: 'Cursor',
          detected: true,
          installed: false,
          skillInstalled: true,
          configError: 'Cannot read /home/me/.cursor/mcp.json',
        },
      ]),
    })
    renderSettings()

    const row = await screen.findByRole('row', { name: /Cursor/ })
    expect(row).toHaveTextContent('Cannot read /home/me/.cursor/mcp.json')
    expect(row).not.toHaveTextContent('MCP not installed')
  })
})

describe('Settings manual update check', () => {
  beforeEach(() => {
    useStore.setState({ update: null, dismissedUpdateVersion: null })
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  const release = {
    version: '99.0.0',
    url: 'https://example.com/releases',
    dmgUrl: 'https://example.com/update.dmg',
  }

  it('says the app is up to date when no newer release exists', async () => {
    installMockApi({ checkUpdate: vi.fn().mockResolvedValue(null) })
    renderSettings()

    await userEvent.click(screen.getByRole('button', { name: 'Check for updates' }))

    expect(await screen.findByText('You are on the latest version')).toBeInTheDocument()
  })

  it('names the newer version and raises the update banner, even after a dismissal', async () => {
    useStore.setState({ dismissedUpdateVersion: '99.0.0' })
    installMockApi({ checkUpdate: vi.fn().mockResolvedValue(release) })
    renderSettings()

    await userEvent.click(screen.getByRole('button', { name: 'Check for updates' }))

    expect(await screen.findByText('Version 99.0.0 is available')).toBeInTheDocument()
    expect(useStore.getState().update).toEqual(release)
  })

  it('reports a failed check rather than claiming the app is current', async () => {
    installMockApi({ checkUpdate: vi.fn().mockRejectedValue(new Error('timeout')) })
    renderSettings()

    await userEvent.click(screen.getByRole('button', { name: 'Check for updates' }))

    expect(await screen.findByText('Could not check for updates')).toBeInTheDocument()
    expect(screen.queryByText('You are on the latest version')).not.toBeInTheDocument()
  })

  it('disables the button while a check is running', async () => {
    let finish: (value: null) => void = () => {}
    installMockApi({
      checkUpdate: vi.fn().mockReturnValue(new Promise<null>((resolve) => (finish = resolve))),
    })
    renderSettings()

    await userEvent.click(screen.getByRole('button', { name: 'Check for updates' }))

    expect(screen.getByRole('button', { name: 'Checking…' })).toBeDisabled()
    await act(async () => finish(null))
    expect(screen.getByRole('button', { name: 'Check for updates' })).toBeEnabled()
  })
})
