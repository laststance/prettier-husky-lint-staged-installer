import { exec } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

import { afterEach, beforeEach, describe, expect, test } from 'vitest'

const execAsync = promisify(exec)

// Skip in CI, same as e2e.test.js. Own file so vitest runs both at the same time.
const isCI = process.env.CI === 'true'

describe('E2E CLI Tests: pnpm', () => {
  let projectDir

  beforeEach(async () => {
    projectDir = await mkdtemp(join(tmpdir(), 'cli-test-pnpm-'))
  })

  afterEach(async () => {
    await rm(projectDir, { recursive: true, force: true })
  })

  test.skipIf(isCI)(
    'sets up a project right after `pnpm init`, with devEngines and no lockfile',
    async () => {
      // Arrange
      await writeFile(
        join(projectDir, 'package.json'),
        JSON.stringify({
          name: 'test-project',
          devEngines: {
            packageManager: { name: 'pnpm', version: '*', onFail: 'download' },
          },
        }),
      )
      const cliPath = join(process.cwd(), 'bin', 'cli.js')

      // Act
      await execAsync('git init', { cwd: projectDir })
      await execAsync(`node "${cliPath}"`, { cwd: projectDir })

      // Assert
      const manifest = JSON.parse(
        await readFile(join(projectDir, 'package.json'), 'utf8'),
      )
      expect(Object.keys(manifest.devDependencies)).toEqual([
        'husky',
        'lint-staged',
        'prettier',
      ])
      expect(manifest.scripts.prettier).toBe(
        'prettier --ignore-unknown --write .',
      )
      expect(manifest['lint-staged']).toEqual({
        '*': 'prettier --ignore-unknown --write',
      })
      expect(
        await readFile(join(projectDir, '.husky', 'pre-commit'), 'utf8'),
      ).toBe('pnpm lint-staged')
    },
    60000,
  )
})
