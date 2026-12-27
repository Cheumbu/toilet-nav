import { defineConfig } from 'vitest/config'

// 웹 동반 빌드(소스 전용) — MapLibre GL JS + OpenFreeMap 폰 지도 포함. G2 패키지에는 쓰지 않는다.
export default defineConfig({
  base: './',
  build: {
    outDir: 'dist-web',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 1500,
    rollupOptions: { input: 'web.html' },
  },
})
