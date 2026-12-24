import { readFileSync } from 'node:fs';
import { test, expect } from 'vitest';
import { stamped } from '../tools/stamp.mjs';

test('index.html 的版本號和目前的程式一致（改完程式要跑 node tools/stamp.mjs）', () => {
  expect(readFileSync(new URL('../index.html', import.meta.url), 'utf8')).toBe(stamped());
});
