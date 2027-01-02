#!/usr/bin/env node

import { existsSync, copyFileSync } from 'node:fs'
import { readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { intro, outro, spinner } from '@clack/prompts'
import { $ } from 'execa'

// Get the directory of the current module
const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)
// Path to the templates directory
const TEMPLATES_DIR = join(__dirname, '..', 'templates')

const p = spinner()
intro('Installing via husky, prettier, lint-staged...')
p.start()

// Existing lockfiles identify the project's package manager. For a newly
// initialized project, fall back to its manifest or the invoking package manager
// (for example pnpm dlx, before pnpm has created a lockfile).
let packageManager
if (existsSync('package-lock.json')) {
  packageManager = 'npm'
} else if (existsSync('pnpm-lock.yaml')) {
  packageManager = 'pnpm'
} else if (existsSync('bun.lockb') || existsSync('bun.lock')) {
  packageManager = 'bun'
} else if (!existsSync('yarn.lock') && existsSync('package.json')) {
  const manifest = JSON.parse(await readFile('package.json', 'utf8'))
  // npm allows devEngines.packageManager to be one object or an array
  const [devEngine] = [manifest.devEngines?.packageManager].flat()
  packageManager =
    (typeof manifest.packageManager === 'string'
      ? manifest.packageManager.split('@')[0]
      : devEngine?.name) || process.env.npm_config_user_agent?.split('/')[0]
}

let precommitFileBody
if (packageManager === 'npm') {
  precommitFileBody = 'npx lint-staged'
  await $`npm install --save-dev husky lint-staged prettier`
  await $`npx husky init`
  await $`npm install` // to refrect package.json
} else if (packageManager === 'pnpm') {
  precommitFileBody = 'pnpm lint-staged'
  await $`pnpm install --save-dev husky lint-staged prettier`
  await $`pnpm exec husky init`
  await $`pnpm install` // to refrect package.json
} else if (packageManager === 'bun') {
  precommitFileBody = 'bunx lint-staged'
  await $`bun install -D husky lint-staged prettier`
  await $`bunx husky init`
  await $`bun install` // to refrect package.json
} else {
  // error() stops the spinner and prints. message() after stop() prints nothing.
  p.error('This project only support npm/pnpm/bun project.')
  outro('Finished.')
  process.exit(0)
}
p.stop()
intro('Configration...')
p.start()
// Edit package.json here, not with `npm pkg set`: npm throws EBADDEVENGINES when
// devEngines.packageManager names pnpm, and `pnpm init` writes that field.
const manifestText = await readFile('package.json', 'utf8')
const installedManifest = JSON.parse(manifestText)
installedManifest['lint-staged'] = {
  ...installedManifest['lint-staged'],
  '*': 'prettier --ignore-unknown --write',
}
installedManifest.scripts = {
  ...installedManifest.scripts,
  prettier: 'prettier --ignore-unknown --write .',
}
// Keep the indent the project already uses
const indent = manifestText.match(/^[ \t]+(?=")/m)?.[0] ?? 2
await writeFile(
  'package.json',
  `${JSON.stringify(installedManifest, null, indent)}\n`,
  'utf8',
)
// Copy .prettierignore to user's directory
try {
  copyFileSync(join(TEMPLATES_DIR, '.prettierignore'), './.prettierignore')
  // Copy .prettierrc to user's directory
  copyFileSync(join(TEMPLATES_DIR, '.prettierrc'), './.prettierrc')
} catch (error) {
  console.error('Error copying template files:', error.message)
  // Continue execution even if template copy fails
}

// replace "npm test" to  in $precommitExec '.husky/pre-commit'
const path = '.husky/pre-commit'
try {
  await readFile(path, 'utf8')
  // overwrite .husky/pre-commit
  await writeFile(path, precommitFileBody, 'utf8')
} catch (err) {
  throw err
}
p.stop()

outro("You're all set!🎉")
