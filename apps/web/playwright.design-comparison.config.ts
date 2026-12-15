import { defineConfig } from '@playwright/test';
import base from './playwright.config.ts';

// Opt-in research captures. Use the regular Pages build and identity check.
export default defineConfig({
  ...base,
  testDir: './scripts',
  testMatch: 'design-comparison.spec.ts',
  use: {
    ...base.use,
    headless: true,
    locale: 'de-DE',
    reducedMotion: 'reduce',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
});
