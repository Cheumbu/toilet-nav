import { defineConfig } from 'vitest/config'

// Even Hub 패키지는 dist/index.html 기준 상대 경로로 자산을 찾는다.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
  },
  server: {
    host: true,
    port: 5175,
    strictPort: true,
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
})
