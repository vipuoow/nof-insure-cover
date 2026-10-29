import { defineConfig } from "vitest/config";

// DB 시험: npm run db:up 으로 개발 DB를 띄운 뒤 npm run test:db
export default defineConfig({
  test: { include: ["tests/db/**/*.db.test.ts"], fileParallelism: false },
});
