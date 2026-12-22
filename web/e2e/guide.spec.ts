import { expect, test } from '@playwright/test';

test('uses the preparation guide before and after registration', async ({ page }) => {
  const origin = process.env.MOCKMATE_E2E_ORIGIN;
  await page.setViewportSize({ width: 390, height: 844 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto(`${origin}/`);
  await page.getByRole('link', { name: '准备指南', exact: true }).click();
  await expect(page.getByRole('heading', { name: '面试准备指南' })).toBeVisible();

  await page.getByRole('button', { name: 'HR 面试' }).click();
  await expect(page.getByText(/哪项日常工作最吸引你/)).toBeVisible();
  await page.getByRole('button', { name: '项目答辩' }).click();
  await page.getByText(/请用一分钟介绍项目的目标用户/).click();
  await expect(page.getByText(/选哪条操作路径证明/)).toBeVisible();
  await page.getByText('写作答草稿', { exact: true }).filter({ visible: true }).click();
  const draft = '先展示学生从完成练习到复盘和重练的流程。';
  await page.getByRole('textbox', { name: '你的回答' }).fill(draft);
  await page.getByRole('button', { name: '保存草稿' }).click();
  await expect(page.getByRole('status')).toHaveText('草稿已保存。');

  await page.reload();
  await page.getByRole('button', { name: '项目答辩' }).click();
  await page.getByText(/请用一分钟介绍项目的目标用户/).click();
  await page.getByText('写作答草稿', { exact: true }).filter({ visible: true }).click();
  await expect(page.getByRole('textbox', { name: '你的回答' })).toHaveValue(draft);
  await page.getByRole('button', { name: '删除草稿' }).click();
  await expect(page.getByRole('status')).toHaveText('草稿已删除。');
  await expect(page.getByRole('textbox', { name: '你的回答' })).toHaveValue('');
  await page.getByText('看一段完整回答', { exact: true }).click();
  await expect(page.getByText(/我们的课程项目面向/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);

  await page.getByRole('link', { name: '练习这个场景' }).click();
  await page.getByLabel('昵称').fill('准备指南验收');
  await page.getByLabel('邮箱', { exact: true }).fill(`guide-${crypto.randomUUID()}@example.com`);
  await page.getByLabel('密码', { exact: false }).fill('Test-password-2026');
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await expect(page.getByRole('radio', { name: /^项目答辩/ })).toBeChecked();

  await page.goto(`${origin}/app`);
  await page.getByRole('group', { name: '按场景统计' }).getByRole('button', { name: 'HR 面试' }).click();
  await page.getByRole('link', { name: '限时口述练习' }).click();
  await expect(page.getByRole('combobox', { name: '练习场景' })).toHaveValue('hr');
  await page.getByRole('link', { name: '新建模拟面试' }).click();
  await expect(page.getByRole('radio', { name: /^HR 面试/ })).toBeChecked();
  await page.goto(`${origin}/app`);
  await page.getByRole('link', { name: '面试准备指南' }).click();
  await page.getByRole('link', { name: '打开复盘本' }).click();
  await expect(page).toHaveURL(/\/app\/notes$/);
  await expect(page.getByRole('heading', { name: '复盘本' })).toBeVisible();
});
