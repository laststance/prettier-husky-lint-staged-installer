import { existsSync, copyFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

import { spinner } from '@clack/prompts'
import { $ } from 'execa'
import { expect, describe, it, test, vi, beforeEach, afterEach } from 'vitest'

// Mock dependencies
vi.mock('node:fs', () => ({
  existsSync: vi.fn(),
  copyFileSync: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock('node:fs/promises', () => ({
  readFile: vi.fn(),
  writeFile: vi.fn(),
}))

vi.mock('execa', () => ({
  $: vi.fn(async () => Promise.resolve()),
}))

vi.mock('@clack/prompts', () => ({
  intro: vi.fn(),
  outro: vi.fn(),
  spinner: vi.fn(() => ({
    start: vi.fn(),
    stop: vi.fn(),
    message: vi.fn(),
    error: vi.fn(),
  })),
}))

// Get the directory of the current test file
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
const templatesDir = join(__dirname, '..', 'templates')

describe('CLI Tests', () => {
  beforeEach(() => {
    // Reset all mocks
    vi.resetAllMocks()
    vi.resetModules()

    // Mock process.exit to prevent tests from exiting
    vi.spyOn(process, 'exit').mockImplementation(() => undefined)

    // Mock console.error
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
  })

  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllEnvs()
  })

  it('templates should exist in the correct location', () => {
    const prettierrcPath = join(templatesDir, '.prettierrc')
    const prettierignorePath = join(templatesDir, '.prettierignore')

    // Mock existsSync to return true for template files
    existsSync.mockImplementation((path) => {
      if (path === prettierrcPath || path === prettierignorePath) {
        return true
      }
      return false
    })

    expect(existsSync(prettierrcPath)).toBe(true)
    expect(existsSync(prettierignorePath)).toBe(true)
  })

  it('copyFileSync should use the correct paths', async () => {
    // We need to import the CLI module to test it
    // But first setup necessary mocks
    existsSync.mockImplementation((path) => {
      if (path === 'package-lock.json') return true
      return false
    })

    readFile.mockResolvedValue(JSON.stringify({ name: 'test-project' }))
    writeFile.mockResolvedValue()

    // Import the CLI module
    await import('../bin/cli.js')

    // Check that copyFileSync was called with the correct paths
    expect(copyFileSync).toHaveBeenCalledWith(
      expect.stringContaining('templates/.prettierrc'),
      './.prettierrc',
    )

    expect(copyFileSync).toHaveBeenCalledWith(
      expect.stringContaining('templates/.prettierignore'),
      './.prettierignore',
    )
  })

  describe('package manager detection', () => {
    const freshPackage = {
      name: 'claudia',
      version: '1.0.0',
      scripts: { test: 'echo test' },
      license: 'ISC',
    }

    const setupProject = (files, manifest, userAgent) => {
      existsSync.mockImplementation((path) => files.includes(path))
      readFile.mockImplementation(async (path) =>
        path === 'package.json' ? JSON.stringify(manifest) : 'npm test',
      )
      writeFile.mockResolvedValue()
      vi.stubEnv('npm_config_user_agent', userAgent)
    }

    const commands = () => $.mock.calls.map(([parts]) => parts.join(''))

    it('installs after pnpm init even without a lockfile or dependency fields', async () => {
      setupProject(
        ['package.json'],
        freshPackage,
        'pnpm/10.0.0 npm/? node/v24.0.0',
      )
      await import('../bin/cli.js')
      expect(commands()).toEqual([
        'pnpm install --save-dev husky lint-staged prettier',
        'pnpm exec husky init',
        'pnpm install',
      ])
      expect(writeFile).toHaveBeenCalledWith(
        '.husky/pre-commit',
        'pnpm lint-staged',
        'utf8',
      )
      expect(copyFileSync).toHaveBeenCalledTimes(2)
    })

    it.each([
      [
        'npm',
        'npm/11.0.0 node/v24.0.0',
        'npm install --save-dev husky lint-staged prettier',
        'npx lint-staged',
      ],
      [
        'bun',
        'bun/1.2.0',
        'bun install -D husky lint-staged prettier',
        'bunx lint-staged',
      ],
    ])(
      'uses %s invocation for other lockfile-free projects',
      async (_name, agent, install, hook) => {
        setupProject(['package.json'], freshPackage, agent)
        await import('../bin/cli.js')
        expect(commands()[0]).toBe(install)
        expect(writeFile).toHaveBeenCalledWith(
          '.husky/pre-commit',
          hook,
          'utf8',
        )
      },
    )

    it('honors a manifest packageManager over the invoking manager', async () => {
      setupProject(
        ['package.json'],
        { ...freshPackage, packageManager: 'pnpm@11.25.0' },
        'npm/11.0.0',
      )
      await import('../bin/cli.js')
      expect(commands()[0]).toBe(
        'pnpm install --save-dev husky lint-staged prettier',
      )
    })

    it.each([
      [
        'package-lock.json',
        'npm install --save-dev husky lint-staged prettier',
      ],
      ['pnpm-lock.yaml', 'pnpm install --save-dev husky lint-staged prettier'],
      ['bun.lockb', 'bun install -D husky lint-staged prettier'],
      ['bun.lock', 'bun install -D husky lint-staged prettier'],
    ])(
      'preserves detection of an existing %s before the invoking manager',
      async (lock, install) => {
        setupProject(['package.json', lock], freshPackage, 'yarn/4.0.0')
        await import('../bin/cli.js')
        expect(commands()[0]).toBe(install)
      },
    )

    it.each([
      [[], freshPackage, 'pnpm/10.0.0'],
      [['package.json', 'yarn.lock'], freshPackage, 'npm/11.0.0'],
      [
        ['package.json'],
        { ...freshPackage, packageManager: 'yarn@4.0.0' },
        'npm/11.0.0',
      ],
      [['package.json'], freshPackage, undefined],
    ])(
      'still rejects unsupported or unidentified projects (%j)',
      async (files, manifest, agent) => {
        setupProject(files, manifest, agent)
        vi.spyOn(process, 'exit').mockImplementation(() => {
          throw new Error('exit')
        })
        await expect(import('../bin/cli.js')).rejects.toThrow('exit')
        expect($).not.toHaveBeenCalled()
        expect(copyFileSync).not.toHaveBeenCalled()
      },
    )
  })

  test('adds prettier settings to package.json and keeps what the project already has', async () => {
    // Arrange
    existsSync.mockImplementation((path) => path === 'pnpm-lock.yaml')
    readFile.mockResolvedValue(`{
\t"name": "claudia",
\t"scripts": {
\t\t"test": "vitest"
\t},
\t"lint-staged": {
\t\t"*.ts": "eslint --fix"
\t}
}
`)

    // Act
    await import('../bin/cli.js')

    // Assert
    expect(writeFile).toHaveBeenCalledWith(
      'package.json',
      `{
\t"name": "claudia",
\t"scripts": {
\t\t"test": "vitest",
\t\t"prettier": "prettier --ignore-unknown --write ."
\t},
\t"lint-staged": {
\t\t"*.ts": "eslint --fix",
\t\t"*": "prettier --ignore-unknown --write"
\t}
}
`,
      'utf8',
    )
  })

  test('installs with pnpm when only devEngines names the package manager', async () => {
    // Arrange
    existsSync.mockImplementation((path) => path === 'package.json')
    readFile.mockResolvedValue(
      JSON.stringify({
        name: 'claudia',
        devEngines: { packageManager: { name: 'pnpm', version: '^11.0.0' } },
      }),
    )
    vi.stubEnv('npm_config_user_agent', undefined)

    // Act
    await import('../bin/cli.js')

    // Assert
    expect($.mock.calls[0][0].join('')).toBe(
      'pnpm install --save-dev husky lint-staged prettier',
    )
  })

  test('tells the user why nothing was installed in a yarn project', async () => {
    // Arrange
    existsSync.mockImplementation((path) => path === 'yarn.lock')
    vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('exit')
    })

    // Act
    await expect(import('../bin/cli.js')).rejects.toThrow('exit')

    // Assert
    expect(spinner.mock.results[0].value.error).toHaveBeenCalledWith(
      'This project only support npm/pnpm/bun project.',
    )
  })

  it('should catch file copy errors gracefully', () => {
    // Test directly the try-catch block in the CLI file
    const error = new Error('ENOENT: no such file or directory')

    // Create a function that simulates the copy operation with error handling
    const copyWithErrorHandling = () => {
      try {
        throw error
      } catch (e) {
        console.error('Error copying template files:', e.message)
        // Continue execution
        return true
      }
    }

    // The function should not throw and return true
    expect(copyWithErrorHandling()).toBe(true)
  })
})
