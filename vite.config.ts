import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'

/** Stops the build if someone pastes the all-powerful key by mistake. */
function refuseSecretKey(key: string) {
  let role = ''
  try {
    role = JSON.parse(Buffer.from(key.split('.')[1] ?? '', 'base64url').toString()).role
  } catch {
    // Not an old-style key, so there is no role to read.
  }
  if (key.startsWith('sb_secret_') || role === 'service_role') {
    throw new Error('VITE_SUPABASE_PUBLISHABLE_KEY holds a SECRET key. Use the publishable key instead.')
  }
}

export default defineConfig(({ mode }) => {
  refuseSecretKey(loadEnv(mode, process.cwd(), 'VITE_').VITE_SUPABASE_PUBLISHABLE_KEY ?? '')
  return {
    // Relative paths work at username.github.io/any-repo-name/ and on a custom domain.
    base: './',
    plugins: [react()],
  }
})
