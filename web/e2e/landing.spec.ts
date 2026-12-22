import { expect, test } from '@playwright/test';

test('previews interview scenarios and keeps the selected scene through registration', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${process.env.MOCKMATE_E2E_ORIGIN}/`);

  await page.getByRole('link', { name: '先看看会问什么' }).click();
  await expect(page).toHaveURL(/#practice-scenes$/);
  await expect(page.getByText(/查询开始变慢/)).toBeVisible();
  await page.getByRole('button', { name: /^HR 面试/ }).click();
  await expect(page.getByText(/和队友在工作方式上意见不同/)).toBeVisible();
  const defense = page.getByRole('button', { name: /^项目答辩/ });
  await defense.focus();
  await page.keyboard.press('Space');
  await expect(defense).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByText(/使用人数增加十倍/)).toBeVisible();
  await expect(page.getByRole('img', { name: /五维雷达图/ })).toBeVisible();

  const emailQuestion = page.getByText('注册需要收邮箱验证码吗？', { exact: true });
  await emailQuestion.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByText(/目前注册只检查邮箱格式/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);

  await page.getByRole('link', { name: '练习这个场景' }).click();
  await page.getByRole('link', { name: '直接登录' }).click();
  await page.getByRole('link', { name: '免费注册' }).click();
  await page.getByLabel('昵称').fill('场景验收学员');
  await page.getByLabel('邮箱', { exact: true }).fill(`scene-${crypto.randomUUID()}@example.com`);
  await page.getByLabel('密码', { exact: false }).fill('Test-password-2026');
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/new\?scene=defense$/);
  await expect(page.getByRole('radio', { name: /^项目答辩/ })).toBeChecked();
  await expect(page.getByLabel('答辩项目')).toBeVisible();

  await page.goto(`${process.env.MOCKMATE_E2E_ORIGIN}/`);
  await page.getByRole('button', { name: /^HR 面试/ }).click();
  await page.getByRole('link', { name: '练习这个场景' }).click();
  await expect(page).toHaveURL(/\/app\/new\?scene=hr$/);
  await expect(page.getByRole('radio', { name: /^HR 面试/ })).toBeChecked();
});
