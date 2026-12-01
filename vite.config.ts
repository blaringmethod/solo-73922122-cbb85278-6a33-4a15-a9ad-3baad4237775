import { defineConfig } from 'vitest/config';

export default defineConfig({
  server: {
    host: true,
    port: 5173,
  },
  preview: {
    host: true,
    port: 4173,
  },
  test: {
    globals: true,
    environment: 'node',
    // 求解器为纯 CPU 小用例，单 worker 足够；同时规避部分容器对多 worker 的限制
    pool: 'threads',
    fileParallelism: false,
  },
});
