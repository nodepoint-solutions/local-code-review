import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router-dom'
import Setup from '../screens/Setup'
import { installMockApi } from './helpers/mock-api'

describe('Setup integrations step', () => {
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
    render(
      <MemoryRouter>
        <Setup onComplete={vi.fn()} />
      </MemoryRouter>
    )
    await userEvent.click(screen.getByRole('button', { name: /get started/i }))

    expect(await screen.findByText('Cannot read /home/me/.cursor/mcp.json')).toBeInTheDocument()
  })
})
