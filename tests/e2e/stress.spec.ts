import type { Page } from '@playwright/test';
import axe from 'axe-core';
import { enterDemo, expect, groupRow, openedPages, resize, shot, test } from './fixtures';

async function broken(page: Page): Promise<string[]> {
  // The start-up screen's bar runs until it is removed, so its animation never finishes.
  await expect(page.locator('#splash')).toHaveCount(0);
  await page.evaluate(() => Promise.allSettled(document.getAnimations().map((animation) => animation.finished)));
  await page.evaluate(axe.source);
  return page.evaluate(async () => {
    const { violations } = await (window as unknown as { axe: typeof axe }).axe.run(document, { runOnly: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] });
    return violations.flatMap((rule) => rule.nodes.map((node) => `${rule.id}: ${node.target.join(' ')} ${node.any[0]?.message ?? ''}`));
  });
}

for (const colorScheme of ['light', 'dark'] as const) test(`every screen passes the accessibility rules in ${colorScheme} mode`, async ({ page }) => {
  await page.emulateMedia({ colorScheme });
  const shown = (selector: string) => page.locator(selector).first().evaluate((image: HTMLImageElement) => image.currentSrc);
  await expect.poll(() => shown('.welcome .logo')).toContain(`/logo-${colorScheme}`);
  const found: Record<string, string[]> = {};
  const check = async (name: string) => {
    await shot(page, `theme-${colorScheme}-${name}`);
    const problems = await broken(page);
    if (problems.length) found[name] = problems.slice(0, 6);
  };
  await check('welcome');
  await page.getByRole('button', { name: 'Connect Gmail' }).click();
  await check('setup');
  await page.getByRole('button', { name: 'Back' }).click();
  await enterDemo(page);
  await groupRow(page, 'Valorant').click();
  await page.getByLabel(/^Select Your refund request/).check();
  await check('list');
  await page.getByRole('button', { name: 'Add to group', exact: true }).click();
  await check('menu');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Show search options' }).click();
  await check('search');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'New group', exact: true }).click();
  await check('dialog');
  await page.keyboard.press('Escape');
  await page.locator('[data-key="m:x4"]').click();
  await expect(page.locator('.message')).toBeVisible();
  await check('reader');
  await page.getByRole('button', { name: 'Settings' }).click();
  await check('settings');
  expect(await shown('.brand-name')).toContain(`/wordmark-${colorScheme}`);
  expect(await shown('.brand-mark')).toContain(`/mark-${colorScheme}`);
  expect(found).toEqual({});
});

for (const seed of [7, 21, 99]) {
  test(`survives random use (${seed})`, async ({ app, page }) => {
    let state = seed;
    const openDemo = () => page.evaluate(() => [...document.querySelectorAll('button')].find((button) => button.textContent === 'Explore demo')?.click());
    const random = (below: number) => { state = (state * 1103515245 + 12345) % 2147483648; return Math.floor((state / 2147483648) * below); };
    await enterDemo(page);
    const keys = ['Escape', 'Tab', 'Enter', 'ArrowDown', 'ArrowUp', 'Space', 'Control+k'];
    for (let step = 0; step < 220; step += 1) {
      const kind = random(10);
      if (kind < 7) {
        await page.evaluate((pick) => {
          const scope = document.querySelector('dialog[open]') ?? document;
          const targets = [...scope.querySelectorAll<HTMLElement>('button:not(:disabled), input[type=checkbox]:not(:disabled), select')].filter((element) => element.checkVisibility());
          targets[pick % targets.length]?.click();
        }, random(100_000));
      } else if (kind === 7) await page.keyboard.press(keys[random(keys.length)]!);
      else if (kind === 8) await page.keyboard.type(['zepto', 'shop.example', ' ', '@@', 'आशा'][random(5)]!);
      else await resize(app, 720 + random(1200), 520 + random(500));
      await openDemo();
    }
    console.log(`Seed ${seed} asked to open: ${(await openedPages(app)).join(', ') || 'nothing'}`);
    // Whatever happened, the app is still usable and shows each message once.
    await page.reload();
    await page.waitForFunction(() => document.querySelector('button'));
    await openDemo();
    await expect(page.locator('.row').first()).toBeVisible();
    const keysShown = await page.locator('[data-key]').evaluateAll((rows) => rows.map((row) => row.getAttribute('data-key')));
    expect(new Set(keysShown).size).toBe(keysShown.length);
  });
}

test('shows the start-up screen only until the first screen is ready', async ({ page }) => {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    const started = Date.now();
    await page.reload({ waitUntil: 'commit' });
    const splash = page.locator('#splash');
    await expect(splash).toBeVisible();
    await expect(splash).toHaveText('Opening MailNest');
    for (const part of ['mark', 'name']) {
      const file = part === 'mark' ? 'mark' : 'wordmark';
      expect(await splash.locator(`.splash-${part}`).evaluate((img: HTMLImageElement) => img.currentSrc)).toContain(`/${file}-${colorScheme}`);
    }
    await shot(page, `00-splash-${colorScheme}`, { settle: false });
    await expect(splash).toHaveCount(0);
    expect(Date.now() - started).toBeLessThan(3000);
    await expect(page.getByRole('button', { name: 'Connect Gmail' })).toBeVisible();
  }
});
