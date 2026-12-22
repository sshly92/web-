import { expect, test } from '@playwright/test';

test('bookmarks a report question, runs a 1-question replay, and browses public banks', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const origin = process.env.MOCKMATE_E2E_ORIGIN!;

  // Register a new learner
  await page.goto(`${origin}/register`);
  await page.getByLabel('昵称').fill('复盘验收学员');
  await page.getByLabel('邮箱', { exact: true }).fill(`review-${crypto.randomUUID()}@example.com`);
  await page.getByLabel('密码', { exact: false }).fill('Test-password-2026');
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);

  // Create and complete an interview via UI
  await page.getByRole('banner').getByRole('link', { name: '新建面试', exact: true }).click();
  await page.getByLabel('目标岗位').fill('后端开发');
  await page.getByRole('button', { name: '进入面试间' }).click();
  await expect(page).toHaveURL(/\/interview\/.+/);

  const composer = page.getByRole('textbox', { name: '你的回答' });
  const submit = page.getByRole('button', { name: '提交回答' });
  const reportBtn = page.getByRole('button', { name: '生成评估报告' });

  for (let i = 0; i < 16; i++) {
    if (await reportBtn.isVisible()) break;
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.fill('首先我会定位瓶颈，通过监控指标确认接口延迟，然后结合索引优化与缓存策略完成治理。');
    const advancePromise = page.waitForResponse((r) => r.url().endsWith('/advance'));
    await submit.click();
    const advanceRes = await advancePromise;
    if ((await advanceRes.text()).includes('"status":"evaluating"')) break;
  }
  await expect(reportBtn).toBeVisible({ timeout: 15_000 });
  await reportBtn.click();
  await expect(page).toHaveURL(/\/app\/report\/.+/);
  await expect(page.getByRole('heading', { name: '逐题点评' })).toBeVisible();

  // Bookmark question 1 with a private note
  const firstQuestion = page.locator('#q-1');
  const promptText = (await firstQuestion.locator('.q-text').innerText()).trim();
  await firstQuestion.getByRole('button', { name: '收藏到复盘本' }).click();
  await firstQuestion.getByLabel(/私密复盘笔记/).fill('下次先给结论再展开排查细节');
  await firstQuestion.getByRole('button', { name: '保存到复盘本' }).click();
  await expect(firstQuestion.getByText('已保存到复盘本')).toBeVisible();

  // Open Review Notebook and start 1-question targeted replay
  await page.getByRole('link', { name: '复盘本', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/notes$/);
  await expect(page.getByText('下次先给结论再展开排查细节')).toBeVisible();
  await page.getByRole('button', { name: '单题重练' }).click();
  await expect(page).toHaveURL(/\/interview\/.+/);

  // Opening question in replay must include the exact persisted prompt verbatim
  await expect(page.locator('.turn[data-kind="question"] .say').first()).toContainText(promptText, { timeout: 15_000 });

  // Finish the 1-question replay
  for (let i = 0; i < 6; i++) {
    if (await reportBtn.isVisible()) break;
    await expect(composer).toBeEditable({ timeout: 15_000 });
    await composer.fill('先给结论：我会通过火焰图和慢查询日志定位根因，再分步压测验证优化收益。');
    const advancePromise = page.waitForResponse((r) => r.url().endsWith('/advance'));
    await submit.click();
    const advanceRes = await advancePromise;
    if ((await advanceRes.text()).includes('"status":"evaluating"')) break;
  }
  await expect(reportBtn).toBeVisible({ timeout: 15_000 });
  await reportBtn.click();
  await expect(page).toHaveURL(/\/app\/report\/.+/);
  await expect(page.getByText('单题重练')).toBeVisible();

  // Return to Review Notebook and verify replay count updated
  await page.getByRole('link', { name: '返回复盘本' }).click();
  await expect(page).toHaveURL(/\/app\/notes$/);
  await expect(page.getByText(/已重练 1 次/)).toBeVisible();

  // Learners can access public question banks page
  await page.getByRole('link', { name: '题库', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/banks$/);
  await expect(page.getByRole('heading', { name: '公开题库' })).toBeVisible();

  // Dashboard shows replay tag in history while full-interview completed count stays 1
  await page.getByRole('link', { name: '练习台', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.locator('.nums dd').first()).toHaveText('1');
  await expect(page.locator('.rows').getByText('单题重练')).toBeVisible();
});
