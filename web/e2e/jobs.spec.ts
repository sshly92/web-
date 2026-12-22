import { expect, test, type Page } from '@playwright/test';

const origin = () => process.env.MOCKMATE_E2E_ORIGIN!;
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

async function answer(page: Page) {
  await button(page, '仅计时').click();
  await expect(page.getByRole('combobox', { name: '岗位方向' })).toBeDisabled();
  await button(page, '结束回答').click();
}

test('opens a role-specific question, reviews the answer and resumes the next unmarked question', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/api/') && request.method() !== 'GET') writes.push(request.url());
  });
  await page.setViewportSize({ width: 320, height: 780 });
  await page.goto(origin());
  await page.getByRole('navigation', { name: '岗位专项练习' }).getByRole('link', { name: /后端开发/ }).click();
  await expect(page.getByRole('heading', { name: '后端开发工程师' })).toBeVisible();
  await expect(page.getByRole('navigation', { name: '岗位方向' }).getByRole('link')).toHaveCount(6);
  const first = page.getByText(/活动只剩一个名额/);
  await first.click();
  await expect(page.getByText(/成功扣掉名额后/)).toBeVisible();
  await expect(page.getByText(/我会在事务里执行/)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await page.getByRole('link', { name: /练这道题\s*，并发写入/ }).click();
  const jobPicker = page.getByRole('combobox', { name: '岗位方向' });
  await expect(jobPicker).toHaveValue('backend');
  await expect(page.getByLabel('选择题目')).toHaveValue('be-quota');
  await expect(page.getByText(/我会在事务里执行/)).toHaveCount(0);
  await answer(page);
  await button(page, '查看追问').click();
  await expect(page.getByRole('heading', { name: /成功扣掉名额后/ })).toBeVisible();
  await answer(page);
  await page.getByText('对照示例回答', { exact: true }).click();
  await expect(page.getByText(/我会在事务里执行/)).toBeVisible();
  await expect(page.getByRole('checkbox')).toHaveCount(3);
  await button(page, '在本机标记已练').click();
  await expect(page.getByText('已练 1 / 4')).toBeVisible();
  await page.getByRole('link', { name: '返回岗位专项' }).click();
  await expect(page.getByText('本机已练 1 / 24 题')).toBeVisible();
  await page.reload();
  await page.getByRole('link', { name: '继续专项练习' }).click();
  await expect(page.getByLabel('选择题目')).toHaveValue('be-cache');
  await jobPicker.selectOption('data');
  await expect(page.getByLabel('选择题目')).toHaveValue('da-activity');
  await expect(page.getByText('已练 0 / 4')).toBeVisible();
  await page.goto(origin() + '/practice?scene=tech');
  await expect(page.getByText('已练 0 / 6')).toBeVisible();
  expect(writes).toEqual([]);
});

test('handles partial progress out of order, a full set and a cancelled mark', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 840 });
  await page.goto(origin() + '/jobs?job=backend');
  await page.getByRole('link', { name: /练这道题\s*，缓存更新/ }).click();
  const back = page.getByRole('link', { name: '返回岗位专项' });
  for (const [index, id] of ['be-cache', 'be-quota', 'be-workers', 'be-query'].entries()) {
    await expect(page.getByLabel('选择题目')).toHaveValue(id);
    await answer(page);
    await button(page, '查看追问').click();
    await answer(page);
    await button(page, '在本机标记已练').click();
    if (index === 0) {
      await back.click();
      await page.getByRole('link', { name: '继续专项练习' }).click();
    } else if (index < 3) {
      await button(page, '下一题').click();
    }
  }
  await back.click();
  await expect(page.getByText('本机已练 4 / 24 题')).toBeVisible();
  await page.getByRole('link', { name: '从头再练' }).click();
  await expect(page.getByLabel('选择题目')).toHaveValue('be-quota');
  await button(page, '取消本题已练标记').click();
  await back.click();
  await expect(page.getByText('本机已练 3 / 24 题')).toBeVisible();
  await page.getByRole('link', { name: '继续专项练习' }).click();
  await expect(page.getByLabel('选择题目')).toHaveValue('be-quota');
});

test('keeps job and scene through registration and suggests the saved target on the dashboard', async ({ page }) => {
  await page.goto(origin());
  await page.getByRole('link', { name: '岗位专项', exact: true }).click();
  const product = page.getByRole('link', { name: /产品经理/ });
  await product.focus();
  await page.keyboard.press('Enter');
  await expect(product).toHaveAttribute('aria-current', 'page');
  await page.getByRole('link', { name: '注册并新建 AI 面试' }).click();
  await page.getByRole('link', { name: '直接登录' }).click();
  await page.getByRole('link', { name: '免费注册' }).click();
  await page.getByLabel('昵称').fill('岗位专项学员');
  await page.getByLabel('邮箱', { exact: true }).fill('jobs-' + crypto.randomUUID() + '@example.com');
  await page.getByLabel('密码', { exact: false }).fill('Test-password-2026');
  await button(page, '创建账号').click();
  await expect(page.getByRole('radio', { name: /^HR 面试/ })).toBeChecked();
  await expect(page.getByLabel('目标岗位')).toHaveValue('产品经理助理');
  await page.goto(origin() + '/app/settings');
  await page.getByLabel(/目标岗位/).fill('初级数据分析师');
  await button(page, '保存资料').click();
  await expect(page.getByText('个人资料已保存')).toBeVisible();
  await page.goto(origin() + '/app');
  await page.getByRole('link', { name: '打开数据分析专项' }).click();
  await expect(page.getByText('匹配你的目标岗位')).toBeVisible();
  await page.getByRole('link', { name: '开始专项练习' }).click();
  await page.getByRole('link', { name: '新建模拟面试' }).click();
  await expect(page.getByRole('radio', { name: /^技术面试/ })).toBeChecked();
  await expect(page.getByLabel('目标岗位')).toHaveValue('数据分析师');
});

test('falls back safely on invalid links and lets visitors continue when storage is blocked', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, 'localStorage', { get: () => { throw new DOMException('disabled', 'SecurityError'); } });
  });
  await page.goto(origin() + '/jobs?job=constructor');
  await expect(page.getByRole('heading', { name: '前端开发实习生' })).toBeVisible();
  await page.goto(origin() + '/practice?job=testing&question=da-funnel');
  await expect(page.getByRole('heading', { name: /优惠券写着今晚八点/ })).toBeVisible();
  await answer(page);
  await button(page, '查看追问').click();
  await answer(page);
  await button(page, '在本机标记已练').click();
  await expect(page.getByRole('alert')).toContainText('浏览器无法更新进度');
  await button(page, '下一题').click();
  await expect(page.getByRole('heading', { name: /一条自动化测试/ })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});
