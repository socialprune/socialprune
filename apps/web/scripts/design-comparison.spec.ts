import { expect, test } from '@playwright/test';
import type { Locator } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { restoreLiveFeed } from '../e2e/feed-fixture.ts';
import { observeImport } from '../e2e/helpers.ts';

const folder = fileURLToPath(
  new URL('../../../docs/research/design-skill/', import.meta.url),
);

// Test-only sketch for this generated preview. Keep the actual heading,
// sample, disclosure, buttons, event handlers and workspace in place.
async function sketch(dialog: Locator, de: boolean) {
  await dialog.evaluate((popup, german) => {
    const body = popup.querySelector<HTMLElement>('[class*="previewBody"]')!;
    const notice = body.querySelector<HTMLElement>(
      '[class*="platformNotice"]',
    )!;
    const exclusions = body.querySelector<HTMLElement>(
      '[class*="exclusions"]',
    )!;
    const rules = body.querySelector('ul')!;
    const sample = body.querySelector('details')!;
    const source = body.querySelector<HTMLElement>('[class*="meta"]')!;
    const labels = german
      ? ['Durch diese Regel zurückgehalten', 'Von dir behalten', 'Unklar']
      : ['Held back by this rule', 'Kept by you', 'Unclear'];

    popup.setAttribute('data-sketch', '');
    // Keep React's portal children under their original parents on dismissal.
    // The effect stays pinned to the bottom of the scrolling terms.
    body.append(notice);
    rules.before(source, sample);
    const title = document.createElement('h3');
    title.textContent = german ? 'Nicht dabei' : 'Not included';
    rules.before(title);
    exclusions.querySelectorAll('p').forEach((row, i) => {
      const count = document.createElement('strong');
      count.textContent = row.textContent.match(/\d+/)![0]!;
      row.replaceChildren(`${labels[i]!} `, count);
    });
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(`
      [data-sketch] { height: auto; width: min(568px, 100% - 24px); padding: 0; --gutter: var(--space-5); }
      [data-sketch] [class*="dialogHeading"] {
        display: block; padding: var(--space-5) var(--gutter) 0;
      }
      [data-sketch] [class*="previewBody"] > p:first-child {
        color: var(--color-text-secondary); padding: 4px 0 16px; margin-bottom: 16px;
        border-bottom: 1px solid var(--color-divider);
      }
      [data-sketch] [class*="previewBody"] {
        flex: auto; padding: 0 var(--gutter); overflow-wrap: anywhere;
      }
      [data-sketch] [class*="previewBody"] > p:nth-child(2),
      [data-sketch] [class*="previewBody"] > [class*="meta"] { margin: 0; }
      [data-sketch] [class*="previewBody"] > p:nth-child(2) { font-size: var(--type-md); }
      [data-sketch] details { margin: 4px 0 8px; color: var(--color-text); }
      [data-sketch] summary { color: var(--color-action); font-weight: var(--weight-heading); padding-block: 12px; }
      [data-sketch] [class*="exclusions"] { display: block; padding: 0; border: 0; }
      [data-sketch] h3 { margin: 0 0 8px; padding-top: 16px; border-top: 1px solid var(--color-divider); font-size: var(--type-md); }
      [data-sketch] [class*="exclusions"] p {
        display: flex; justify-content: space-between; gap: 8px; margin: 8px 0 0;
      }
      [data-sketch] strong { font-variant-numeric: tabular-nums; }
      [data-sketch] ul { list-style: none; margin: 0; padding: 0; color: var(--color-text-secondary); }
      [data-sketch] [class*="platformNotice"] {
        position: sticky; bottom: 0; margin: 16px calc(-1 * var(--gutter)) 0;
        padding: 12px var(--gutter); background: var(--color-social-hint);
        font-size: var(--type-sm); border-top: 1px solid var(--color-divider);
      }
      [data-sketch] [class*="platformNotice"] svg { flex: none; color: var(--color-action); }
      [data-sketch] [data-preview-actions] { border: none; padding-inline: var(--gutter); }
      @media (max-width: 540px) {
        [data-sketch] { --gutter: var(--space-4); }
        [data-sketch] [class*="dialogHeading"] { padding-top: 16px; }
      }
    `);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  }, de);
}

for (const [width, lang, theme, forcedColors] of [
  [1280, 'de', 'light', 'none'],
  [390, 'de', 'light', 'none'],
  [320, 'de', 'dark', 'none'],
  [320, 'en', 'light', 'active'],
] as const) {
  test(`review preview ${width} ${lang} ${theme} ${forcedColors}`, async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
    await page.emulateMedia({ colorScheme: theme, forcedColors });
    await page.addInitScript(
      ({ lang, theme }) => {
        localStorage.setItem('sp-locale', lang);
        localStorage.setItem('sp-theme', theme);
      },
      { lang, theme },
    );
    const audit = await observeImport(context, page);
    await restoreLiveFeed(page);
    const first = page.getByRole('feed').locator('article').first();
    await first.locator('[data-keep-action]').click();
    await expect(first).toHaveAttribute('data-decision', 'keep');
    const trigger = page.locator('footer button');
    const de = lang === 'de';
    await expect(trigger).toContainText(de ? '2 Einträge' : '2 entries');
    await trigger.click();
    const dialog = page.getByRole('dialog');
    const heading = dialog.getByRole('heading', { level: 2 });
    await expect(heading).toHaveText(
      de ? '2 Einträge zum Löschen vormerken?' : 'Mark 2 entries for deletion?',
    );
    const rows = dialog.locator('[class*="exclusions"] p');
    await expect(rows).toHaveText([/\b1\b/, /\b2\b/, /\b2\b/]);
    const notice = dialog.locator('[class*="platformNotice"]');
    const sample = dialog.locator('details');
    const buttons = dialog.getByRole('button');
    const original = await dialog.innerText();
    const entries = await sample.locator('li').allTextContents();
    expect(entries).toHaveLength(2);
    const labels = await buttons.allTextContents();
    expect(labels).toHaveLength(2);
    await page.mouse.move(0, 0);
    for (const version of ['current', 'draft']) {
      if (version === 'draft') await sketch(dialog, de);
      await expect(heading).toBeFocused();
      await expect(rows).toHaveText([/\b1\b/, /\b2\b/, /\b2\b/]);
      expect(await buttons.allTextContents()).toEqual(labels);
      expect(await sample.locator('li').allTextContents()).toEqual(entries);
      expect(original).toContain(await notice.innerText());
      // The incumbent scrolls both terms off screen at 320 px. Measure
      // its actual opening position instead of scrolling it for the photo.
      if (version === 'draft' || width !== 320) {
        await expect(notice).toBeInViewport({ ratio: 1 });
        await expect(sample.locator('summary')).toBeInViewport({ ratio: 1 });
        await expect(rows.last()).toBeInViewport({ ratio: 1 });
      }
      for (const button of await buttons.all()) {
        await expect(button).toBeInViewport({ ratio: 1 });
        expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
      const geometry = await dialog.evaluate((node) => {
        const body = node.querySelector('[class*="previewBody"]')!;
        const info = node.querySelector('[class*="platformNotice"]')!;
        const mark = node.querySelector('button')!;
        const bottom = body.getBoundingClientRect().bottom;
        return {
          height: node.getBoundingClientRect().height,
          gap:
            mark.getBoundingClientRect().top -
            info.getBoundingClientRect().bottom,
          noticeClipped:
            body.contains(info) && info.getBoundingClientRect().bottom > bottom,
          sampleClipped:
            node.querySelector('summary')!.getBoundingClientRect().bottom >
            bottom,
          overflow:
            body.scrollWidth > body.clientWidth ||
            node.scrollWidth > node.clientWidth ||
            document.documentElement.scrollWidth > innerWidth,
        };
      });
      console.log(version, width, geometry);
      expect(geometry.overflow).toBe(false);
      if (de)
        await page.screenshot({
          path: join(folder, `${version}-${width}.png`),
        });
    }
    await sample.locator('summary').click();
    await expect(sample.locator('li').last()).toBeVisible();
    await dialog.locator('[class*="previewBody"]').evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(heading).toBeInViewport({ ratio: 1 });
    await expect(notice).toBeInViewport({ ratio: 1 });
    await expect(buttons.first()).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden({ timeout: 3000 });
    await expect(trigger).toBeFocused();
    await audit.assert();
  });
}
