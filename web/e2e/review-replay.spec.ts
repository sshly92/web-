import { expect, test, type Page } from '@playwright/test';

async function checkStudyGuide(page: Page) {
  const path = '**/api/questions/official-01-frontend-3-01/study';
  const toggle = page.getByRole('button', { name: /查看答案与解析\s*，第 29 题/ });
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('mm-question-study .reading')).toHaveCount(0);
  await page.route(path, route => route.fulfill({
    status: 503, json: { error: { code: 'UNAVAILABLE', message: '解析暂时不可用' } },
  }), { times: 1 });
  await toggle.press('Enter');
  await expect(page.getByRole('alert')).toContainText('解析暂时不可用');
  const result = page.waitForResponse(r => r.url().endsWith('/official-01-frontend-3-01/study'));
  await page.getByRole('button', { name: '重新加载解析' }).click();
  const { answer, explanation, source } = await (await result).json();
  const panel = page.getByRole('region', { name: '第 29 题学习资料' });
  await expect(panel.getByRole('heading', { name: '参考答案' })).toBeVisible();
  await expect(panel.getByRole('heading', { name: '知识点解析' })).toBeVisible();
  await expect(panel).toContainText(answer);
  await expect(panel).toContainText(explanation);
  const link = panel.getByRole('link');
  await expect(link).toHaveAttribute('href', source.url);
  await expect(link).toContainText(source.title);
  await expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: /收起答案与解析\s*，第 29 题/ }).press('Space');
  await expect(panel).toBeHidden();
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
}

async function startOfficialInterview(page: Page) {
  await page.getByRole('link', { name: '题库', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/banks$/);
  await expect(page.getByRole('heading', { name: '公开题库' })).toBeVisible();
  await expect(page.getByText('10 个题库，共 400 道题')).toBeVisible();
  const badges = page.getByText('官方', { exact: true });
  await expect(badges).toHaveCount(10);
  for (const [name, count] of [['技术面试', 6], ['HR 面试', 2], ['项目答辩', 2]] as const) {
    await page.getByRole('button', { name, exact: true }).click();
    await expect(page.getByText(`${count} 个题库，共 ${count * 40} 道题`)).toBeVisible();
    await expect(badges).toHaveCount(count);
  }
  const search = page.getByLabel('搜索题库名称或简介');
  await search.fill('不存在的题库');
  await expect(page.getByText('没有匹配的题库。', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: '清除筛选' }).click();
  await expect(badges).toHaveCount(10);
  await search.fill('javascript');
  await expect(badges).toHaveCount(1);
  let studyRequests = 0;
  page.on('request', req => { if (req.url().endsWith('/study')) studyRequests++; });
  await page.getByRole('link', { name: 'Web 前端开发', exact: true }).click();

  const prompts = page.locator('.question h3');
  await expect(prompts).toHaveCount(40);
  await expect(page.getByLabel('参考要点')).toHaveCount(0);
  await page.setViewportSize({ width: 320, height: 720 });
  await page.getByLabel('题目难度').selectOption('senior');
  await expect(prompts).toHaveCount(12);
  const choices = await prompts.allTextContents();
  await page.getByLabel('搜索题干').fill(choices[0]);
  await expect(prompts).toHaveCount(1);
  await expect(page.getByText('第 29 题，挑战')).toBeVisible();
  expect(studyRequests).toBe(0);
  await test.step('read one guide on demand, retry and collapse with keyboard', () => checkStudyGuide(page));
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('link', { name: '用此题库开练' }).click();
  await expect(page.getByLabel('主问题来源')).toHaveValue('official-01-frontend');
  await expect(page.getByLabel('目标岗位')).toHaveValue('前端开发工程师');
  await expect(page.getByRole('radio', { name: /挑战/ })).toBeChecked();
  await page.getByRole('button', { name: '进入面试间' }).click();
  await expect(page.getByRole('textbox', { name: '你的回答' })).toBeEditable();
  const first = await page.locator('.turn[data-kind="question"] .say').first().innerText();
  expect(choices.some(prompt => first.includes(prompt))).toBe(true);
  expect(studyRequests).toBe(2);
  await expect(page.getByText('参考答案', { exact: true })).toHaveCount(0);
}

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

  // Dashboard shows replay tag in history while full-interview completed count stays 1
  await page.getByRole('link', { name: '练习台', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.locator('.nums dd').first()).toHaveText('1');
  await expect(page.locator('.rows').getByText('单题重练')).toBeVisible();
  await test.step('filter official banks and open a matching senior question', () => startOfficialInterview(page));
});
