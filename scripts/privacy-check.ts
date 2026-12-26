import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir, hostname, userInfo } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { paths } from '../src/core/paths.ts'

/**
 * Looks for private data in everything that could be published: what git has
 * staged, what it would add, and the built plugin. Personal words come from the
 * machine itself and from a private list, so they are never in the repository.
 */
const patterns: [string, RegExp][] = [
  ['home path', /\/(?:Users|home)\/(?!<|\$|you\b|example\b)[A-Za-z0-9._-]+/g],
  ['e-mail address', /\b[\w.+-]+@(?!example\.(?:com|org)\b|2x\.png\b)[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}\b/gi],
  ['private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/g],
  ['token', /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|xox[abprs]-[\w-]{10,}|AKIA[A-Z0-9]{16}|eyJ[\w-]{20,}\.[\w-]{20,}\.)/g],
]
/** Known harmless matches: authors in licenses, and build paths inside the published resvg binary. */
const allowed: Record<string, RegExp> = {
  'e-mail address': /(?:LICENSE|OFL\.txt|THIRD_PARTY_NOTICES\.md|pnpm-lock\.yaml)$/,
  'home path': /(?:^|\/)resvg\.wasm$/,
}

const fold = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()

/** Whole words only: a client called "Eval" is not in "evaluate". Digits and underscores still count as a match. */
const find = (folded: string, word: string) => {
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  return new RegExp(`(?<![a-z])${escaped}(?![a-z])`).exec(folded)?.index
}

/** Problems in one file. Neither the text nor a private word is ever part of the result. */
export const scan = (file: { name: string; bytes: Buffer }, words: string[]) => {
  const text = file.bytes.toString('utf8')
  const folded = fold(text)
  const redacted = words.reduce((name, word) => (find(fold(name), word) !== undefined ? '<private file name>' : name), file.name)
  const line = (source: string, index: number) => `${redacted}:${source.slice(0, index).split('\n').length}`
  const found = patterns
    .filter(([label]) => !allowed[label]?.test(file.name))
    .flatMap(([label, pattern]) => [...text.matchAll(pattern)].map((match) => `${line(text, match.index)}  ${label}`))
  const personal = words.flatMap((word, index) => {
    const at = find(folded, word)
    return at === undefined ? [] : [`${line(folded, at)}  personal word #${index + 1}`]
  })
  if (redacted !== file.name) personal.push(`${redacted}  personal word in a file name`)
  return [...new Set([...found, ...personal])]
}

const personalWords = () => {
  const file = join(paths().home, 'privacy-words.txt')
  const listed = existsSync(file) ? readFileSync(file, 'utf8').split('\n') : []
  return [userInfo().username, hostname().replace(/\.local$/, ''), homedir().split('/').at(-1) ?? '', ...listed]
    .map((word) => fold(word.trim()))
    .filter((word, index, all) => word.length > 2 && !word.startsWith('#') && all.indexOf(word) === index)
}

const walk = (dir: string): string[] =>
  existsSync(dir) ? readdirSync(dir).flatMap((name) => (statSync(join(dir, name)).isDirectory() ? walk(join(dir, name)) : [join(dir, name)])) : []

const main = () => {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, maxBuffer: 64 * 1024 * 1024 })
  const names = (...args: string[]) => git('ls-files', '-z', ...args).toString('utf8').split('\0').filter(Boolean)

  // The staged version can differ from the file on disk, and it is what a commit publishes.
  const staged = names('--cached').map((name) => ({ name, bytes: git('show', `:${name}`) }))
  const onDisk = [...names('--cached', '--others', '--exclude-standard').map((name) => join(root, name)), ...walk(join(root, 'dist'))]
    .filter((file) => existsSync(file) && statSync(file).isFile())
    .map((file) => ({ name: relative(root, file), bytes: readFileSync(file) }))

  // The address of this repository names its owner, and it is public anyway.
  const remotes = git('config', '--default', '', '--get', 'remote.origin.url').toString('utf8').trim()
  const own = /github\.com[:/]([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(remotes)?.[1]
  const withoutOwn = (bytes: Buffer) => (own && bytes.includes(`github.com/${own}`) ? Buffer.from(bytes.toString('utf8').replaceAll(`github.com/${own}`, '')) : bytes)

  const words = personalWords()
  const findings = [...new Set([...staged, ...onDisk].flatMap(({ name, bytes }) => scan({ name, bytes: withoutOwn(bytes) }, words)))]
  if (findings.length) {
    console.error(findings.join('\n'))
    process.exitCode = 1
  } else console.log(`No private data found in ${onDisk.length} files (${words.length} personal words checked).`)
}

if (import.meta.main) main()
