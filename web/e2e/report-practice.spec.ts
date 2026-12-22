import { expect, test, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import type { Report, SessionDetail, Stats } from '../src/app/core/models';

const origin = () => process.env.MOCKMATE_E2E_ORIGIN!;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function register(page: Page) {
  const res = await page.request.post(origin() + '/api/auth/register', {
    data: { nickname: '原题练习学员', email: crypto.randomUUID() + '@example.com', password: 'Test-password-2026' },
  });
  expect(res.status()).toBe(201);
}

async function fixture(page: Page, endEarly = false) {
  await register(page);
  const api = origin() + '/api/sessions';
  const created = await page.request.post(api, {
    data: { scene: 'tech', position: '开发实习生', difficulty: 'senior', questionCount: 3 },
  });
  expect(created.status()).toBe(201);
  const id: string = (await created.json()).id;
  const path = api + '/' + id;
  const answers = ['我负责站内搜索。', '首先我用浏览器查看耗时。'];
  if (!endEarly) answers.push('最后调整了查询顺序。', '首先确认问题范围，定位等待发生的环节，然后复测，最后记录结果。'.repeat(5));
  for (const data of [{}, ...answers.map(answer => ({ answer }))]) {
    const advanced = await page.request.post(path + '/advance', { data });
    expect(await advanced.text()).toContain('event: done');
  }
  expect((await page.request.patch(path, { data: { action: 'finish' } })).ok()).toBeTruthy();
  const report = await page.request.post(path + '/report', { data: null });
  expect(report.status()).toBe(201);
  const session: SessionDetail = await (await page.request.get(path)).json();
  const prompts = session.turns.filter(t => t.questionIndex === 1 && t.kind === 'followup').map(t => t.content);
  expect(prompts).toHaveLength(2);
  return { id, path, answers, prompts, report: await report.json() as Report };
}

async function timedAnswer(page: Page) {
  await button(page, '仅计时').click();
  await expect(page.getByRole('combobox', { name: '切换原题' })).toBeDisabled();
  await button(page, '结束回答').click();
}

test('rehearses two real follow-ups and a no-probe question without changing the source interview', async ({ page }) => {
  const { id, path, answers, prompts, report } = await fixture(page);
  const stats = async (): Promise<Stats> => (await page.request.get(origin() + '/api/me/stats')).json();
  const before = await stats();
  await page.goto(origin() + '/app/report/' + id);
  const first = page.locator('#q-1');
  await expect(first.locator('.follow-up')).toHaveCount(2);
  await expect(first.locator('.answer')).toHaveText(answers.slice(0, 3));
  const markdown = page.waitForEvent('download');
  await button(page, '导出 Markdown').click();
  const content = await readFile(await (await markdown).path(), 'utf8');
  for (const [i, prompt] of prompts.entries()) {
    expect(content.indexOf(prompt)).toBeGreaterThan(content.indexOf(answers[i].slice(0, 4)));
    expect(content.indexOf(prompt)).toBeLessThan(content.indexOf(answers[i + 1].slice(0, 4)));
  }
  const lowest = report.items.reduce((a, b) => a.score <= b.score ? a : b);
  await expect(page.getByRole('link', { name: '练习第 ' + lowest.questionIndex + ' 题' }))
    .toHaveAttribute('href', '/practice/report/' + id + '/' + lowest.questionIndex);
  await first.getByRole('link', { name: '原题口述重练' }).click();
  await expect(page).toHaveURL(origin() + '/practice/report/' + id + '/1');
  await page.reload();
  await expect(page.getByRole('heading', { name: '原题口述重练' })).toBeVisible();
  const weakest = report.dimensions.reduce((a, b) => a.score <= b.score ? a : b);
  await expect(page.getByRole('radio', { checked: true })).toHaveAccessibleName(new RegExp(weakest.label));
  await expect(page.getByText(prompts[0], { exact: true })).toHaveCount(0);
  await timedAnswer(page);
  for (const [i, prompt] of prompts.entries()) {
    await button(page, i ? '查看下一条追问' : '查看追问').click();
    await expect(page.locator('#prompt')).toHaveText(prompt);
    await timedAnswer(page);
  }
  for (let i = 0; i < 3; i++) {
    const previous = page.locator('details.previous').nth(i);
    await previous.locator('summary').click();
    await expect(previous.locator('p')).toHaveText(answers[i]);
  }
  await expect(page.getByRole('checkbox')).toHaveCount(3);
  await page.getByRole('checkbox').first().check();
  await page.getByRole('radio', { name: /逻辑结构/ }).check();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(page.getByText('按先后顺序讲清了关键动作')).toBeVisible();
  await expect(page.locator('details.previous')).toHaveCount(3);
  await button(page, '写入复盘本').click();
  await page.getByRole('textbox', { name: /私密复盘笔记/ }).fill('先说结论，再说两次验证。');
  await button(page, '保存到复盘本').click();
  await expect(page.getByText('已保存到复盘本。')).toBeVisible();
  await button(page, '下一题').click();
  await expect(page.getByText('原场无追问')).toBeVisible();
  await page.setViewportSize({ width: 320, height: 760 });
  await page.getByLabel('选择练习重点').selectOption('evidence');
  await timedAnswer(page);
  await expect(page.locator('details.previous')).toHaveCount(1);
  await expect(button(page, '查看追问')).toHaveCount(0);
  await expect(button(page, '重练追问')).toHaveCount(0);
  await expect(page.getByRole('textbox')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('link', { name: '复盘本' }).click();
  await page.getByText('查看当时的回答与 AI 点评').click();
  await expect(page.locator('.follow-up').last()).toContainText(prompts[1]);
  await expect(page.getByText('先说结论，再说两次验证。')).toBeVisible();
  await button(page, '标为已掌握').click();
  await expect(button(page, '恢复待复盘')).toBeVisible();
  await page.getByRole('link', { name: '原题口述重练' }).click();
  await expect(page).toHaveURL(origin() + '/practice/report/' + id + '/1');
  for (const action of ['', '查看追问', '查看下一条追问']) {
    if (action) await button(page, action).click();
    await timedAnswer(page);
  }
  await button(page, '写入复盘本').click();
  const note = page.getByRole('textbox', { name: /私密复盘笔记/ });
  await expect(note).toHaveValue('先说结论，再说两次验证。');
  await note.fill('先说结论，再说两次验证。补全验收指标。');
  await button(page, '更新笔记').click();
  await expect(page.getByText('已保存到复盘本。')).toBeVisible();
  const notes = await (await page.request.get(origin() + '/api/review-notes')).json();
  expect(notes.total).toBe(1);
  expect(notes.items[0]).toMatchObject({ status: 'mastered', note: '先说结论，再说两次验证。补全验收指标。', replayCount: 0 });
  const after = await stats();
  expect(after.aiQuota.used).toBe(before.aiQuota.used);
  expect(after.completed).toBe(before.completed);
  expect((await (await page.request.get(origin() + '/api/sessions')).json()).total).toBe(1);
  expect(await (await page.request.get(path + '/report')).json()).toEqual(report);
});

test('shows an unanswered probe, handles missing questions and limits personal practice to the owner', async ({ page }) => {
  const { id } = await fixture(page, true);
  const url = origin() + '/practice/report/' + id + '/';
  await page.goto(url + '99');
  await expect(page.getByText(/这道题没有可重练的记录/)).toBeVisible();
  await page.goto(url + '1');
  for (const action of ['', '查看追问', '查看下一条追问']) {
    if (action) await button(page, action).click();
    await button(page, '仅计时').click();
    await button(page, '结束回答').click();
  }
  await page.locator('details.previous').last().locator('summary').click();
  await expect(page.getByText('当时未作答')).toBeVisible();
  await expect(button(page, '下一题')).toHaveCount(0);
  await page.context().clearCookies();
  await page.goto(url + '1');
  await expect(page).toHaveURL(/\/login\?redirect=/);
  await register(page);
  await page.goto(url + '1');
  await expect(page.getByRole('alert')).toContainText('只能访问自己的面试记录');
  await expect(page.locator('#prompt')).toHaveCount(0);
  await expect(button(page, '仅计时')).toHaveCount(0);
});
