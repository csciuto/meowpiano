// A phone, by touch: real touch events (through the DevTools protocol), not the mouse clicks Playwright's
// click() sends even on a touch device. Phone project only.
import { test, expect } from '@playwright/test';

const liveNotes = page => page.evaluate(async () =>
  Object.keys((await import('/js/state.js')).state.liveVoices).sort());

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'phone', 'touch screens only');
  await page.goto('/');
  await page.waitForSelector('#keyboard');
});

const touch = async (page, locator) => {
  await locator.scrollIntoViewIfNeeded();
  const box = await locator.boundingBox();
  const x = box.x + box.width / 2, y = box.y + box.height * 0.75;
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] });
  return () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
};

test('a button over the keys turns the sound on; it stays until the keys can play, then the first key plays', async ({ page }) => {
  const button = page.locator('.sound-on');
  await expect(button).toHaveText('Tap for sound');
  (await touch(page, button))();
  await expect(button).toBeHidden();                       // every sample loaded, audio running, clock moving
  const release = await touch(page, page.locator('#keyboard .key').first());
  await expect.poll(() => liveNotes(page)).toHaveLength(1);
  await release();
  await expect.poll(() => liveNotes(page)).toEqual([]);
});
