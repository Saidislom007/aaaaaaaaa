import react, { reactCompilerPreset } from '@vitejs/plugin-react'
import babel from '@rolldown/plugin-babel'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  publicDir: false,
  server: { fs: { deny: ['.env', '.env.*', '**/.git/**', '**/*.{crt,pem,rar}', '**/server/**'] } },
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] })
  ],
})
