import { expect, test, type Page } from '@playwright/test';

function button(page: Page, name: string) {
  return page.getByRole('button', { name, exact: true });
}

test('practices the selected guide question with two deadlines and local self-review', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 760 });
  await page.clock.install();
  await page.goto(process.env.MOCKMATE_E2E_ORIGIN + '/guide');
  await button(page, 'HR 面试').click();
  await page.getByText(/讲一次你自己的疏忽/).click();
  await page.getByRole('link', { name: '口述练习这道题' }).click();
  const scenePicker = page.getByRole('combobox', { name: '练习场景' });
  await expect(scenePicker).toHaveValue('hr');
  await expect(page.getByLabel('选择题目')).toHaveValue('hr-mistake');
  await expect(page.getByRole('heading', { name: /讲一次你自己的疏忽/ })).toBeVisible();
  await expect(page.getByText(/后来再做类似任务时/)).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
  await button(page, '90 秒').click();
  await expect(page.getByRole('timer')).toHaveText('01:30');
  await button(page, '仅计时').focus();
  await page.keyboard.press('Enter');
  await expect(button(page, '结束回答')).toBeFocused();
  await expect(button(page, '120 秒')).toBeDisabled();
  await expect(page.getByLabel('选择题目')).toBeDisabled();
  await page.clock.fastForward(91_000);
  await expect(page.getByText('时间到')).toBeVisible();
  await button(page, '查看追问').click();
  await expect(page.getByRole('heading', { name: /后来再做类似任务时/ })).toBeFocused();
  await expect(page.getByRole('timer')).toHaveText('00:45');
  await button(page, '仅计时').click();
  await page.clock.fastForward(46_000);
  await expect(page.getByText('时间到')).toHaveCount(2);
  await expect(page.locator('audio')).toHaveCount(0);
  await expect(page.getByRole('checkbox')).toHaveCount(3);
  for (const item of await page.getByRole('checkbox').all()) await item.check();
  await expect(page.getByText(/三项都讲到了/)).toBeVisible();
  await button(page, '在本机标记已练').click();
  await expect(page.getByText('已练 1 / 6')).toBeVisible();
  await button(page, '重练追问').click();
  await expect(page.getByRole('timer')).toHaveText('00:45');
  await button(page, '仅计时').click();
  await button(page, '结束回答').click();
  await expect(page.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await button(page, '下一题').click();
  await expect(page.getByLabel('选择题目')).toHaveValue('hr-learning');
  await page.reload();
  await expect(page.getByText('已练 1 / 6')).toBeVisible();
  await page.getByLabel('选择题目').selectOption('hr-mistake');
  await button(page, '取消本题已练标记').click();
  await expect(page.getByText('已练 0 / 6')).toBeVisible();
  await scenePicker.selectOption('defense');
  await expect(page.getByLabel('选择题目')).toHaveValue('defense-value');
  await expect(page.getByText('已练 0 / 6')).toBeVisible();
  await page.getByRole('link', { name: '面试准备指南' }).click();
  await expect(button(page, '项目答辩')).toHaveAttribute('aria-pressed', 'true');
});

test('can continue without a microphone or browser storage', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('denied', 'NotAllowedError'); };
    Storage.prototype.setItem = () => { throw new DOMException('denied', 'SecurityError'); };
  });
  await page.goto(process.env.MOCKMATE_E2E_ORIGIN + '/');
  await page.getByRole('button', { name: /^项目答辩/ }).click();
  await page.getByRole('link', { name: '限时口述练习', exact: true }).click();
  await expect(page.getByLabel('练习场景')).toHaveValue('defense');
  await button(page, '录音并计时').click();
  await expect(page.getByRole('alert')).toContainText('未获得麦克风权限');
  await button(page, '仅计时').click();
  await button(page, '放弃本次回答').click();
  await button(page, '仅计时').click();
  await button(page, '结束回答').click();
  await button(page, '查看追问').click();
  await button(page, '仅计时').click();
  await button(page, '结束回答').click();
  await button(page, '在本机标记已练').click();
  await expect(page.getByRole('alert')).toContainText('浏览器无法更新进度');
  await button(page, '下一题').click();
  await expect(page.getByRole('heading', { name: /技术选型最重要/ })).toBeVisible();
  await expect(page.getByRole('alert')).toHaveCount(0);
});

test('discards a late permission grant without interrupting a new timer', async ({ page }) => {
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = () => new Promise<MediaStream>(resolve => {
      document.addEventListener('grant-late', () => {
        const context = new AudioContext();
        const stream = context.createMediaStreamDestination().stream;
        const [track] = stream.getTracks();
        const stop = track.stop.bind(track);
        track.stop = () => {
          stop();
          document.body.dataset['lateTrack'] = track.readyState;
          void context.close();
        };
        resolve(stream);
      }, { once: true });
    });
  });
  await page.goto(process.env.MOCKMATE_E2E_ORIGIN + '/practice?scene=unknown&question=hr-mistake');
  await expect(page.getByRole('heading', { name: /列表页偶尔加载很慢/ })).toBeVisible();
  await button(page, '录音并计时').click();
  await button(page, '取消授权请求').click();
  await button(page, '仅计时').click();
  await page.evaluate(() => document.dispatchEvent(new Event('grant-late')));
  await expect(page.locator('body')).toHaveAttribute('data-late-track', 'ended');
  await expect(page.getByRole('status')).toContainText('计时中，未录音');
  await button(page, '结束回答').click();
  await expect(button(page, '查看追问')).toBeVisible();
  await expect(page.locator('audio')).toHaveCount(0);
});

test('records and replays two local clips, releases tracks and disposes replaced audio', async ({ page }) => {
  const requests: string[] = [];
  page.on('request', request => {
    if (request.method() !== 'GET' || request.url().includes('/api/sessions')) requests.push(request.url());
  });
  // Feed a generated tone into the browser's native MediaRecorder without touching a physical microphone.
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext();
      const tone = context.createOscillator();
      const destination = context.createMediaStreamDestination();
      tone.connect(destination);
      tone.start();
      const [track] = destination.stream.getAudioTracks();
      const stop = track.stop.bind(track);
      document.body.dataset['mic'] = 'live';
      track.stop = () => {
        if (track.readyState === 'ended') return;
        stop();
        document.body.dataset['mic'] = track.readyState;
        void context.close();
      };
      return destination.stream;
    };
  });
  await page.goto(process.env.MOCKMATE_E2E_ORIGIN + '/practice');
  const body = page.locator('body');
  await expect(button(page, '录音并计时')).toBeVisible();
  await expect(body).not.toHaveAttribute('data-mic', 'live');
  const record = async () => {
    await button(page, '录音并计时').click();
    await expect(body).toHaveAttribute('data-mic', 'live');
    await expect(page.getByRole('timer')).not.toHaveText(/^(01:00|00:30)$/);
  };
  await record();
  await button(page, '结束回答').click();
  await expect(body).toHaveAttribute('data-mic', 'ended');
  const main = page.getByLabel('主问题录音', { exact: true });
  await expect(main).toBeVisible();
  await main.evaluate((audio: HTMLAudioElement) => {
    audio.muted = true;
    return audio.play();
  });
  await expect.poll(() => main.evaluate((audio: HTMLAudioElement) => audio.currentTime)).toBeGreaterThan(0);
  const download = page.waitForEvent('download');
  await page.getByRole('link', { name: '下载主问题录音' }).click();
  expect((await download).suggestedFilename()).toMatch(/tech-slow-list-main\./);
  await button(page, '查看追问').click();
  await record();
  await page.evaluate(() => {
    Object.defineProperty(document, 'hidden', { value: true, configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
    Reflect.deleteProperty(document, 'hidden');
  });
  await expect(body).toHaveAttribute('data-mic', 'ended');
  await expect(page.getByText('切到后台，录音已结束')).toBeVisible();
  await expect(page.locator('audio')).toHaveCount(2);
  const urls = await page.locator('audio').evaluateAll((nodes: HTMLAudioElement[]) => nodes.map(audio => audio.src));
  const playable = () => page.evaluate(async sources => Promise.all(sources.map(async src => {
    try { return (await (await fetch(src)).blob()).size > 0; } catch { return false; }
  })), urls);
  expect(await playable()).toEqual([true, true]);
  await button(page, '重练追问').click();
  expect(await playable()).toEqual([true, false]);
  await button(page, '仅计时').click();
  await button(page, '结束回答').click();
  await expect(main).toBeVisible();
  await button(page, '重练本题').click();
  expect(await playable()).toEqual([false, false]);
  await record();
  await page.getByRole('link', { name: '面试准备指南' }).click();
  await expect(body).toHaveAttribute('data-mic', 'ended');
  expect(requests).toEqual([]);
});
