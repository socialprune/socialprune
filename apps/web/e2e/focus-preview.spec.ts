import { expect, test } from '@playwright/test';
import { liveFeedFixture, restoreLiveFeed } from './feed-fixture.ts';
import { observeImport } from './helpers.ts';

for (const lang of ['de', 'en'])
  for (const theme of ['light', 'dark'] as const)
    test(`S2b full preview heading ${lang} ${theme} 320`, async ({ page }) => {
      await page.setViewportSize({ width: 320, height: 844 });
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.addInitScript(
        ({ lang, theme }) => {
          localStorage.setItem('sp-locale', lang);
          localStorage.setItem('sp-theme', theme);
        },
        { lang, theme },
      );
      await restoreLiveFeed(page);
      const trigger = page.locator('footer button');
      await trigger.focus();
      await page.keyboard.press('Enter');
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { level: 2 })).toContainText(
        lang === 'de' ? '3 Einträge' : '3 entries',
      );
      await expect
        .poll(() =>
          dialog.evaluate((node) => node.contains(document.activeElement)),
        )
        .toBe(true);
      const geometry = () =>
        dialog.evaluate((node) => {
          const title = node.querySelector('h2')!.getBoundingClientRect();
          const popup = node.getBoundingClientRect();
          const body = node.querySelector<HTMLElement>(
            '[class*="previewBody"]',
          )!;
          return {
            top: title.top,
            bottom: title.bottom,
            popupTop: popup.top,
            popupBottom: popup.bottom,
            bodyScroll: body.scrollTop,
            popupScroll: node.scrollTop,
          };
        });
      const opening = await geometry();
      console.log('S2B_OPENING', JSON.stringify({ lang, theme, ...opening }));
      expect(opening.top).toBeGreaterThanOrEqual(opening.popupTop);
      expect(opening.bottom).toBeLessThanOrEqual(opening.popupBottom);
      await expect(dialog.locator('summary')).toBeInViewport({ ratio: 1 });
      await expect(dialog.locator('[data-preview-notice]')).toBeInViewport({
        ratio: 1,
      });
      await dialog.locator('summary').click();
      await dialog.locator('[class*="previewBody"]').evaluate((node) => {
        node.scrollTop = node.scrollHeight;
      });
      const scrolled = await geometry();
      expect(scrolled.top).toBeGreaterThanOrEqual(scrolled.popupTop);
      expect(scrolled.bottom).toBeLessThanOrEqual(scrolled.popupBottom);
      await expect(dialog.locator('summary')).toBeVisible();
      await page.keyboard.press('Escape');
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    });

// Reproduce the approved comparison without rewriting the historical images.
for (const [width, lang, theme, forcedColors] of [
  [1280, 'de', 'light', 'none'],
  [390, 'de', 'light', 'none'],
  [320, 'de', 'dark', 'none'],
  [320, 'en', 'light', 'active'],
] as const) {
  test(`counted preview ${width} ${lang}`, async ({
    page,
    context,
  }, testInfo) => {
    await page.setViewportSize({ width, height: width === 1280 ? 800 : 844 });
    await page.emulateMedia({
      colorScheme: theme,
      forcedColors,
      reducedMotion: 'reduce',
    });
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
    await trigger.click();
    const dialog = page.getByRole('dialog');
    const title = dialog.getByRole('heading', { level: 2 });
    const de = lang === 'de';
    await expect(title).toHaveText(
      de ? '2 Einträge zum Löschen vormerken?' : 'Mark 2 entries for deletion?',
    );
    await expect(title).toBeFocused();
    await expect(dialog.getByRole('heading', { level: 3 })).toHaveText(
      de ? 'Nicht dabei' : 'Not included',
    );
    await expect(dialog.locator('dt')).toHaveText(
      de
        ? ['Durch diese Regel zurückgehalten', 'Von dir behalten', 'Unklar']
        : ['Held back by this rule', 'Kept by you', 'Unclear'],
    );
    const counts = dialog.locator('dd');
    await expect(counts).toHaveText(['1', '2', '2']);
    await expect(counts.last()).toBeInViewport({ ratio: 1 });
    const edges = await counts.evaluateAll((nodes) =>
      nodes.map((node) => node.getBoundingClientRect().right),
    );
    expect(new Set(edges).size).toBe(1);
    const notice = dialog.locator('[data-preview-notice]');
    const buttons = dialog.getByRole('button');
    await expect(buttons).toHaveText(
      de ? ['2 Einträge vormerken', 'Abbrechen'] : ['Mark 2 entries', 'Cancel'],
    );
    await expect(notice).toContainText(
      de
        ? 'Auf X wird dabei noch nichts gelöscht.'
        : 'Nothing is deleted on X yet.',
    );
    await expect(notice).toBeInViewport({ ratio: 1 });
    const summary = dialog.locator('summary');
    await expect(summary).toBeInViewport({ ratio: 1 });
    const box = (await notice.boundingBox())!;
    const gap = (await buttons.first().boundingBox())!.y - box.y - box.height;
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(16);
    for (const button of await buttons.all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
      expect((await button.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    }
    await summary.focus();
    await page.keyboard.press('Enter');
    await expect(dialog.locator('ol li')).toContainText([
      'Invented political post 2.',
      'Invented political post 3.',
    ]);
    await dialog.locator('[class*="previewBody"]').evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(title).toBeInViewport({ ratio: 1 });
    await expect(notice).toBeInViewport({ ratio: 1 });
    expect(
      Math.abs((await notice.boundingBox())!.y - box.y),
    ).toBeLessThanOrEqual(1);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(trigger).toBeFocused();
    // Playwright inserts a temporary style during a WebKit screenshot. Audit
    // the whole interaction first, then capture the same preview reopened.
    await trigger.click();
    await expect(title).toBeFocused();
    await expect(counts).toHaveText(['1', '2', '2']);
    await expect(dialog.locator('details')).not.toHaveAttribute('open', '');
    await expect(buttons.first()).toBeEnabled();
    await page.mouse.move(0, 0);
    await audit.assert();
    await page.screenshot({
      path: testInfo.outputPath(`preview-${width}.png`),
    });
  });
}

for (const enabled of [false, true]) {
  test(`preview uses all enabled rules: ${enabled ? 'two' : 'none'}`, async ({
    page,
  }) => {
    const data = liveFeedFixture();
    data.settings.keepRules![0]!.enabled = enabled;
    data.settings.keepRules!.push({
      id: 'reposts-five',
      kind: 'reposts-at-least',
      count: 5,
      alsoWhenUnknown: false,
      enabled,
    });
    await page.setViewportSize({ width: 320, height: 568 });
    await restoreLiveFeed(page, data);
    await page.locator('footer button').click();
    const dialog = page.getByRole('dialog');
    await expect(dialog.locator('dt').first()).toHaveText('Held back by rules');
    await expect(dialog.locator('dd')).toHaveText([
      enabled ? '1' : '0',
      '1',
      '2',
    ]);
    await expect(dialog.locator('ul li')).toHaveText(
      enabled
        ? [
            'Never delete with 10 likes or more',
            'Never delete with 5 reposts or more',
          ]
        : [],
    );
    await expect(dialog.locator('[data-preview-notice]')).toBeInViewport({
      ratio: 1,
    });
    await expect(dialog.getByRole('button').first()).toBeInViewport({
      ratio: 1,
    });
    await dialog.locator('[class*="previewBody"]').evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    await expect(dialog.locator('dd').last()).toBeInViewport({ ratio: 1 });
  });
}
