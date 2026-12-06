import { expect, test, type Page } from '@playwright/test';

const password = 'Test-password-2026';

async function register(page: Page, email: string) {
  await page.goto(`${process.env.MOCKMATE_E2E_ORIGIN}/register`);
  await page.getByLabel('昵称').fill('测试学员');
  await page.getByLabel('邮箱', { exact: true }).fill(email);
  await page.getByLabel('密码', { exact: false }).fill(password);
  await page.getByRole('button', { name: '创建账号', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
}

async function uploadMarkdown(page: Page) {
  await page.getByLabel('材料类型').selectOption('readme');
  await page.getByLabel(/选择文件/).setInputFiles({
    name: '项目说明.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('# 测试项目\n使用 Angular、TypeScript 和 PostgreSQL。'),
  });
  await page.getByRole('button', { name: '上传材料', exact: true }).click();
  await expect(page.getByText('材料已上传。')).toBeVisible();
  const entry = page.getByRole('listitem').filter({ has: page.getByRole('heading', { name: '项目说明.md' }) });
  await expect(entry.getByText('Angular', { exact: true })).toBeVisible();
  return entry;
}

test('uploads a material, resumes a paused interview, and renders the five-dimension report', async ({ page }) => {
  const email = `exercise-${crypto.randomUUID()}@example.com`;
  await register(page, email);
  await page.getByRole('button', { name: '退出', exact: true }).click();
  await expect(page).toHaveURL(`${process.env.MOCKMATE_E2E_ORIGIN}/`);
  await page.goto(`${process.env.MOCKMATE_E2E_ORIGIN}/login`);
  await page.getByLabel('邮箱', { exact: true }).fill(email);
  await page.getByLabel('密码', { exact: true }).fill(password);
  await page.getByRole('button', { name: '登录', exact: true }).click();
  await expect(page).toHaveURL(/\/app$/);
  const cookie = (await page.context().cookies()).find((item) => item.name === 'mm_token');
  expect(cookie?.httpOnly).toBe(true);
  if (process.env.MOCKMATE_E2E_EXPECT_SECURE_COOKIE === '1') expect(cookie?.secure).toBe(true);

  await page.getByRole('link', { name: '材料库', exact: true }).click();
  await expect(page).toHaveURL(/\/app\/materials$/);
  await page.reload();
  await expect(page.getByRole('heading', { name: '材料库' })).toBeVisible();
  const entry = await uploadMarkdown(page);
  await expect(entry.getByText(/使用 Angular、TypeScript 和 PostgreSQL/)).toBeVisible();
  await entry.getByRole('button', { name: '收起 项目说明.md' }).click();
  await entry.getByRole('button', { name: '查看 项目说明.md' }).click();
  await expect(entry.getByText(/使用 Angular、TypeScript 和 PostgreSQL/)).toBeVisible();
  await page.getByRole('banner').getByRole('link', { name: '新建面试', exact: true }).click();
  await page.getByLabel('目标岗位').fill('前端开发');
  await page.getByLabel('从材料库选择（可选）').selectOption({ label: '项目说明.md' });
  const create = page.waitForResponse((response) => response.url().endsWith('/api/sessions') && response.request().method() === 'POST');
  await page.getByRole('button', { name: '进入面试间' }).click();
  const created = await create;
  expect(created.status()).toBe(201);
  expect(created.request().postDataJSON()).toHaveProperty('materialId');

  const answer = page.getByRole('textbox', { name: '你的回答' });
  await expect(answer).toBeEditable();
  const draft = '我用 Angular 实现了表单和面试页面。';
  await answer.fill(draft);
  await page.getByRole('button', { name: '暂停面试' }).click();
  const resume = page.getByRole('button', { name: '继续面试' });
  await expect(page.getByRole('heading', { name: '面试已暂停' })).toBeVisible();
  await expect(resume).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(answer).toBeEditable();
  await expect(answer).toHaveValue(draft);

  const generateReport = page.getByRole('button', { name: '生成评估报告' });
  for (let i = 0; i < 16; i++) {
    if (await generateReport.isVisible()) break;
    await answer.fill(draft);
    const result = page.waitForResponse((response) => response.url().endsWith('/advance'));
    await page.getByRole('button', { name: '提交回答' }).click();
    const advance = await result;
    expect(advance.headers()['content-type']).toContain('text/event-stream');
    const events = await advance.text();
    expect(events).toContain('event: delta');
    expect(events).toContain('event: done');
    if (events.includes('"status":"evaluating"')) {
      await expect(generateReport).toBeVisible();
      break;
    }
    await expect(answer).toBeEditable();
  }
  await generateReport.click();
  await expect(page).toHaveURL(/\/app\/report\//);
  await expect(page.getByRole('img', { name: /五维雷达图/ })).toBeVisible();
  await expect(page.getByRole('region', { name: '五个维度' }).getByRole('listitem')).toHaveCount(5);
});

test('receives part of an interview question before the stream finishes', async ({ page }) => {
  await register(page, `stream-${crypto.randomUUID()}@example.com`);
  const frames = await page.evaluate(async () => {
    const created = await fetch('/api/sessions', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scene: 'tech', position: '前端开发', difficulty: 'junior', questionCount: 3 }),
    });
    if (!created.ok) throw new Error(`Failed to create stream fixture: ${created.status}`);
    const { id } = await created.json();
    const streamed = await fetch(`/api/sessions/${id}/advance`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
      signal: AbortSignal.timeout(10_000),
    });
    if (!streamed.ok || !streamed.body || !streamed.headers.get('content-type')?.includes('text/event-stream')) {
      throw new Error(`Expected an event stream, received ${streamed.status}`);
    }

    let pending = '';
    let read = 0;
    let firstDelta = 0;
    let done = 0;
    const reader = streamed.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const next = await reader.read();
      if (next.done) break;
      read++;
      pending += next.value;
      const events = pending.split('\n\n');
      pending = events.pop() ?? '';
      for (const event of events) {
        if (!firstDelta && event.startsWith('event: delta\n')) firstDelta = read;
        if (event.startsWith('event: done\n')) done = read;
        if (event.startsWith('event: error\n')) throw new Error('Stream terminated with an error event');
      }
    }
    return { firstDelta, done };
  });
  expect(frames.firstDelta).toBeGreaterThan(0);
  expect(frames.done).toBeGreaterThan(frames.firstDelta);
});

test('validates and deletes material on a narrow screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await register(page, `mobile-${crypto.randomUUID()}@example.com`);
  const loading = Promise.withResolvers<void>();
  await page.route(/\/api\/materials\?/, async (route) => {
    await loading.promise;
    await route.fulfill({ status: 500, json: { error: { code: 'TEST_ERROR', message: '材料暂时无法加载' } } });
  }, { times: 1 });
  await page.getByRole('button', { name: '菜单' }).click();
  await page.getByRole('link', { name: '材料库', exact: true }).click();
  try {
    await expect(page.getByRole('status').getByText('正在加载材料…')).toBeVisible();
  } finally {
    loading.resolve();
  }
  await expect(page.getByRole('alert')).toContainText('材料暂时无法加载');
  await page.getByRole('button', { name: '重试' }).click();
  await expect(page.getByText(/上传第一份简历/)).toBeVisible();
  await page.getByLabel(/选择文件/).setInputFiles({
    name: '不支持.docx', mimeType: 'application/octet-stream', buffer: Buffer.from('test'),
  });
  await expect(page.getByRole('alert')).toHaveText(/请选择 PDF/);
  const entry = await uploadMarkdown(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  page.once('dialog', (dialog) => dialog.accept());
  await entry.getByRole('button', { name: '删除 项目说明.md' }).click();
  await expect(page.getByText('材料已删除。')).toBeVisible();
  await expect(page.getByText(/上传第一份简历/)).toBeVisible();
});
