import { chmod, readdir } from 'node:fs/promises'
import { join } from 'node:path'

const prebuilds = join(process.cwd(), 'node_modules', 'node-pty', 'prebuilds')

try {
  const platforms = await readdir(prebuilds)
  await Promise.all(
    platforms
      .filter((name) => name.startsWith('darwin-'))
      .map((name) => chmod(join(prebuilds, name, 'spawn-helper'), 0o755)),
  )
} catch (error) {
  // Linux builds node-pty from source and Windows does not use spawn-helper.
  // Only fail when this is a macOS install where the helper must exist.
  if (process.platform === 'darwin') throw error
}
