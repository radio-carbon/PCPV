// Browser walkthrough of the built app. Usage:
//   npm run build && npx vite preview --port 4317   (in another terminal)
//   npm run e2e            (PCPV_URL, CHROME and SHOTS env vars are optional)
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const URL = process.env.PCPV_URL ?? 'http://localhost:4317/';
const SHOTS = process.env.SHOTS ?? join(import.meta.dirname, '..', 'test-results');
const CHROME = process.env.CHROME ?? [join(homedir(), '.cache/ms-playwright/chromium-1234/chrome-linux/chrome'), join(homedir(), '.cache/ms-playwright/chromium_headless_shell-1234/chrome-headless-shell-linux64/chrome-headless-shell')].find(existsSync);
mkdirSync(SHOTS, { recursive: true });

const results = [];
const errors = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
};

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
const context = await browser.newContext({ viewport: { width: 1360, height: 900 }, acceptDownloads: true });
const page = await context.newPage();
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
const shot = (name) => page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
const go = async (hash) => {
  await page.goto(`${URL}#${hash}`);
  await page.waitForLoadState('networkidle');
};

/** Before/after-answer invariants seen across every typed question the run answers (2026-11-19 rules). */
const seenQ = { asked: 0, hintBefore: [], explainedBefore: 0, feedbackShown: 0, explanationAfter: 0 };

/** Answers questions until the results screen shows. Alternates right/wrong-ish choices. */
async function playSession(maxQ = 60, { wrongEvery = 3 } = {}) {
  let n = 0;
  for (; n < maxQ; n++) {
    await page.waitForSelector('.q-card, .study, .result-score', { timeout: 15000 });
    if (await page.$('.result-score')) return n;
    if (await page.$('.study')) {
      await page.keyboard.press('Enter');
      await page.waitForSelector('.q-card');
    }
    const card = await page.$('.q-card');
    if (!card) continue;
    const before = await page.textContent('.quiz-count');
    const reveal = await page.$('.q-card button.btn.primary.lg:has-text("Reveal")');
    if (reveal) {
      await page.keyboard.press(' ');
      await page.waitForSelector('.grade');
      await page.keyboard.press(n % wrongEvery === 0 ? '1' : '3');
    } else if (await page.$('.q-card .options')) {
      const count = await page.$$eval('.q-card .option', (els) => els.length);
      await page.keyboard.press(String((n % count) + 1));
      await page.keyboard.press('Enter');
    } else {
      // Before answering: only the sentence and the answer box. No cue (a transformation keeps
      // its source sentence, which is the task), no explanation, no hint in the topic tag.
      seenQ.asked++;
      const cue = await page.$eval('.q-card', (el) => el.querySelector('.q-context')?.textContent ?? '');
      const tags = await page.$$eval('.q-card .tag', (els) => els.map((e) => e.textContent ?? ''));
      if ((cue && !/^Rewrite/.test(cue)) || tags.some((t) => /Prepositional verbs|Phrasal-prepositional/.test(t))) seenQ.hintBefore.push(cue || tags.join(','));
      if (await page.$('.feedback, .more')) seenQ.explainedBefore++;
      await page.fill('#answer', n % wrongEvery === 0 ? 'xyz' : 'of');
      await page.keyboard.press('Enter');
    }
    // Wait for a real state change: feedback, results, or the next question.
    await page.waitForFunction(
      (prev) => document.querySelector('.feedback') || document.querySelector('.result-score') || document.querySelector('.quiz-count')?.textContent !== prev,
      before,
      { timeout: 15000 },
    );
    if (await page.$('.feedback')) {
      seenQ.feedbackShown++;
      if (((await page.textContent('.feedback > p.muted')) ?? '').trim().length > 10) seenQ.explanationAfter++;
      if (n === 1) await shot('quiz-feedback');
      await page.keyboard.press('Enter');
      await page.waitForFunction(() => !document.querySelector('.feedback'), null, { timeout: 15000 });
    }
    await page.waitForTimeout(60);
  }
  return n;
}

const overflow = () => page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);

/**
 * Seeds an IndexedDB exactly as PCPV v1 left it (schema 1, the learner's 20 real entry IDs,
 * 5 of them retired in the PSF database), then opens the app and checks the migration end to end.
 */
async function migrationScenario() {
  const ctx = await browser.newContext({ viewport: { width: 1360, height: 900 } });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errors.push(String(e)));
  await p.goto(`${URL}favicon.svg`); // same origin, app not running
  const ids = ['A-0013', 'A-0095', 'A-0159', 'A-0175', 'C-0012', 'C-0070', 'C-0135', 'C-0151', 'D-0027', 'D-0066', 'D-0155', 'E-0017', 'E-0037', 'E-0085', 'F-0062', 'F-0120', 'H-0016', 'H-0050', 'I-0005', 'L-0037'];
  await p.evaluate(async (ids) => {
    const t = Date.now() - 3600_000;
    await new Promise((resolve, reject) => {
      const open = indexedDB.open('pcpv', 1);
      open.onupgradeneeded = () => {
        const db = open.result;
        db.createObjectStore('reviews', { keyPath: 'entryId' });
        const r = db.createObjectStore('responses', { keyPath: 'key' });
        r.createIndex('entryId', 'entryId');
        r.createIndex('sessionId', 'sessionId');
        r.createIndex('t', 't');
        db.createObjectStore('sessions', { keyPath: 'id' }).createIndex('startedAt', 'startedAt');
        db.createObjectStore('mistakes', { keyPath: 'id' }).createIndex('entryId', 'entryId');
        db.createObjectStore('days', { keyPath: 'day' });
        db.createObjectStore('meta', { keyPath: 'key' });
      };
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction(['reviews', 'responses', 'mistakes', 'sessions', 'days', 'meta'], 'readwrite');
        ids.forEach((id, i) => {
          const ok = i % 4 !== 0;
          tx.objectStore('reviews').put({ entryId: id, reps: ok ? 1 : 0, successes: ok ? 1 : 0, failures: ok ? 0 : 1, lapses: 0, ease: 2.5, intervalDays: ok ? 1 : 0, lastReviewed: t, due: t + 86_400_000, history: [{ t, ok, format: 'meaning-mcq' }], formatsCorrect: ok ? ['meaning-mcq'] : [], successDays: [], firstSeen: t, state: 'learning' });
          tx.objectStore('responses').put({ key: `s-old:${i}`, sessionId: 's-old', questionId: `${id}|meaning-mcq|m`, entryId: id, format: 'meaning-mcq', topic: 'preposition', difficulty: 2, correct: ok, given: 'x', expected: 'y', t: t + i, ms: 3000 });
          if (!ok) tx.objectStore('mistakes').put({ id: `${id}|meaning-mcq|m`, entryId: id, questionId: `${id}|meaning-mcq|m`, prompt: `Old question on ${id}`, given: 'x', expected: 'y', explanation: 'e', firstMissed: t, lastMissed: t, misses: 1, correctSince: 0, laterDayCorrect: false, resolved: false, resolvedAt: null });
        });
        tx.objectStore('sessions').put({ id: 's-old', mode: 'diagnostic', startedAt: t, finishedAt: t + 600_000, questionIds: ids.map((id) => `${id}|meaning-mcq|m`), answered: 20, correct: 15, seed: 1, results: ids.map((_, i) => ({ verdict: i % 4 ? 'correct' : 'incorrect', given: 'x' })), feedback: 'immediate' });
        tx.objectStore('meta').put({ key: 'settings', value: { planDays: 75, planStart: new Date(t).toISOString().slice(0, 10), diagnosticDone: true, onboarded: true, topicBaseline: { preposition: 0.7, 'phrasal-verb': 0.5, collocation: 0.6 } } });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
      };
      open.onerror = () => reject(open.error);
    });
  }, ids);
  await p.goto(`${URL}#/`);
  await p.waitForSelector('.hero');
  const introduced = await p.textContent('.statbar .stat:nth-child(3) .stat-value');
  check('migration keeps progress on the 14 active entries', /^\s*14/.test(introduced ?? ''), introduced ?? '');
  await p.goto(`${URL}#/notebook`);
  await p.waitForSelector('h1');
  check('notebook keeps open mistakes on active entries', (await p.textContent('h1'))?.includes('4 open') ?? false, await p.textContent('h1'));
  await p.click('.segmented button:has-text("Archived")');
  check('notebook shows archived mistakes separately', (await p.$$('article.panel')).length === 1, `${(await p.$$('article.panel')).length}`);
  await p.screenshot({ path: join(SHOTS, 'migration-notebook-archived.png'), fullPage: true });
  await p.goto(`${URL}#/analytics`);
  await p.waitForSelector('h1');
  check('analytics separates archived answers', (await p.textContent('.notice'))?.includes('6 earlier answers') ?? false, await p.textContent('.notice'));
  await p.goto(`${URL}#/settings`);
  await p.waitForSelector('text=Database migrations');
  check('settings logs the migration with a backup', (await p.textContent('.list-item:has-text("archived 6 review records")')) !== null);
  await p.screenshot({ path: join(SHOTS, 'migration-settings.png'), fullPage: true });
  await p.reload();
  await p.waitForSelector('text=Database migrations');
  check('reloading does not migrate twice', (await p.$$('.list-item:has-text("archived")')).length === 1);
  await ctx.close();
}

try {
  // 1. First run
  await go('/');
  await page.waitForSelector('h1');
  check('first run shows onboarding', (await page.textContent('h1'))?.includes('learned for good') ?? false);
  await shot('welcome');
  await page.click('button:has-text("50 days")');
  await page.click('button:has-text("Take the 20-question diagnostic")');
  await page.waitForURL(/#\/session\//);
  check('diagnostic starts with 20 questions', (await page.textContent('.quiz-count'))?.includes('/ 20') ?? false);
  await shot('quiz-question');
  const diagN = await playSession(25);
  check('diagnostic completes', diagN === 20, `${diagN} answered`);
  await shot('results');

  // 2. Dashboard
  await go('/');
  await page.waitForSelector('.hero');
  const introduced = await page.textContent('.statbar .stat:nth-child(3) .stat-value');
  check('dashboard shows introduced items after diagnostic', /^\s*20/.test(introduced ?? ''), introduced ?? '');
  check('plan length saved as 50 days', (await page.textContent('.page-head .eyebrow'))?.includes('of 50') ?? false);
  check('dashboard shows the six groups', (await page.$$('.grid-6 > a.panel')).length === 6);
  check('sidebar counts the active database', (await page.textContent('.sidebar-foot'))?.includes('2827 entries') ?? false, await page.textContent('.sidebar-foot'));
  await shot('dashboard');

  // 3. Standard quiz = exactly 10
  await go('/practice');
  await page.click('.mode.featured');
  await page.waitForURL(/#\/session\//);
  check('standard quiz has exactly 10 questions', (await page.textContent('.quiz-count'))?.trim().endsWith('/ 10') ?? false);
  const stdN = await playSession(15);
  check('standard quiz completes after 10 answers', stdN === 10, `${stdN}`);
  check('standard results list 10 questions', (await page.$$('.list > div')).length === 10);

  // 4. Learn
  await go('/learn');
  await page.click('.segmented button:has-text("3")');
  await page.click('button:has-text("Learn 3 new")');
  await page.waitForSelector('.study');
  await shot('learn-card');
  check('learn shows a study card first', true);
  const learnN = await playSession(6);
  check('learn session of 3 completes', learnN === 3, `${learnN}`);

  // 5. Every practice mode starts (or explains why not)
  const modes = ['Quick Practice', 'Topic Practice', 'Weakness Trainer', 'Spaced Revision', 'Coverage Run', 'Mixed Challenge', 'Mistake Notebook', 'Mastery Challenge'];
  await go('/practice');
  for (const gone of ['Multiple Choice', 'Active Recall', 'Error Correction', 'Contextual Application']) check(`retired mode “${gone}” is not offered`, !(await page.$(`.mode:has(h3:text-is("${gone}"))`)));
  for (const m of modes) {
    await go('/practice');
    await page.click(`.mode:has(h3:text-is("${m}"))`);
    await page.waitForSelector('#mode-config');
    await page.click('#mode-config button.btn.primary.lg');
    const outcome = await Promise.race([
      page.waitForURL(/#\/session\//, { timeout: 5000 }).then(() => 'session'),
      page.waitForSelector('.toast', { timeout: 5000 }).then(() => 'toast'),
    ]).catch(() => 'nothing');
    if (outcome === 'session') {
      await page.waitForSelector('.q-card, .study');
      if (m === 'Coverage Run') await shot('mode-coverage');
      check(`mode “${m}” asks a typed blank with no options`, !!(await page.$('.q-card #answer')) && !(await page.$('.q-card .options')));
      const answered = await playSession(1);
      check(`mode “${m}” runs`, answered >= 1 || !!(await page.$('.result-score')));
    } else {
      const msg = outcome === 'toast' ? await page.textContent('.toast') : '';
      check(`mode “${m}” explains why it cannot start`, outcome === 'toast' && (msg?.length ?? 0) > 10, msg ?? 'no message');
      await page.waitForSelector('.toast', { state: 'detached', timeout: 6000 }).catch(() => undefined);
    }
  }

  // 5b. What the learner saw before and after each answer
  check(`no hint before answering (${seenQ.asked} questions)`, seenQ.asked > 20 && seenQ.hintBefore.length === 0, JSON.stringify(seenQ.hintBefore.slice(0, 3)));
  check('no explanation before answering', seenQ.explainedBefore === 0, `${seenQ.explainedBefore}`);
  check('explanation shown after every answer', seenQ.feedbackShown > 20 && seenQ.explanationAfter === seenQ.feedbackShown, `${seenQ.explanationAfter}/${seenQ.feedbackShown}`);

  // 6. Timed exam (ICSE preset)
  await go('/practice');
  await page.click('.mode:has(h3:text-is("Timed Exam"))');
  await page.click('#mode-config button.btn.primary.lg');
  await page.waitForURL(/#\/session\//);
  check('ICSE exam preset has a timer', !!(await page.$('.timer')));
  check('ICSE exam preset has 8 questions', (await page.textContent('.quiz-count'))?.trim().endsWith('/ 8') ?? false);
  await shot('exam');
  const examN = await playSession(10);
  check('exam completes with end-of-test feedback (no per-question feedback)', examN === 8, `${examN}`);
  check('exam results count all 8 answers', (await page.textContent('.statbar .stat:nth-child(2) .stat-value'))?.trim().startsWith('8') ?? false, await page.textContent('.statbar .stat:nth-child(2) .stat-value'));
  check('exam results show marks out of 4', (await page.textContent('.result-score'))?.includes('/ 4') ?? false, await page.textContent('.result-score'));
  await shot('exam-results');

  // 7. Explorer
  await go('/explore');
  await page.fill('#search', 'insist');
  await page.waitForTimeout(300);
  const hits = await page.$$('.list a.list-item');
  check('explorer search finds “insist”', hits.length > 0, `${hits.length} hits`);
  await shot('explorer');
  await hits[0].click();
  await page.waitForSelector('h1.display');
  check('entry detail shows review status', !!(await page.$('text=Your review status')));
  await shot('entry-detail');
  await go('/explore');
  await page.selectOption('select >> nth=0', 'phrasal-prepositional-verb');
  await page.waitForTimeout(300);
  const pv = await page.textContent('[aria-live="polite"] b');
  check('explorer category filter narrows results', Number(pv) === 76, `${pv}`);
  await go('/'); // leave the page so the category filter above is cleared
  await go('/explore');
  await go('/explore/E-0088');
  await page.waitForSelector('h1.display');
  const sentences = await page.$$('section:has(.section-label:has-text("Test sentences")) .list-item');
  check('entry detail lists at least two test sentences', sentences.length >= 2, `${sentences.length}`);
  check('entry detail hides answers not yet given', !((await page.textContent('section:has(.section-label:has-text("Test sentences"))')) ?? '').includes('up with'));
  await shot('entry-sentences');

  // 8. Notebook, revision, analytics, plan, settings render
  await go('/notebook');
  const open = await page.$$('article.panel');
  check('mistake notebook lists mistakes from wrong answers', open.length > 0, `${open.length}`);
  await shot('notebook');
  await go('/revision');
  check('revision page renders', !!(await page.$('text=What needs you today')));
  await shot('revision');
  await go('/analytics');
  check('analytics shows accuracy chart', !!(await page.$('svg.chart')));
  check('analytics shows 100% database coverage', (await page.textContent('section:has(h2:text-is("Application coverage"))'))?.includes('100%') ?? false);
  await shot('analytics');
  await go('/plan');
  check('plan shows weekly checkpoints', (await page.$$('table.table tbody tr')).length === 7);
  await shot('plan');

  // 9. Persistence across reload
  await go('/');
  const before = await page.textContent('.statbar .stat:nth-child(3) .stat-value');
  await page.reload();
  await page.waitForSelector('.hero');
  const after = await page.textContent('.statbar .stat:nth-child(3) .stat-value');
  check('progress survives reload', before === after, `${before} → ${after}`);

  // 10. Export → reset → import
  await go('/settings');
  await shot('settings');
  const [download] = await Promise.all([page.waitForEvent('download'), page.click('button:has-text("Export progress")')]);
  const file = join(SHOTS, 'export.json');
  await download.saveAs(file);
  const exported = JSON.parse(readFileSync(file, 'utf8'));
  check('export produces a valid file', exported.format === 'pcpv-progress' && exported.stores.records.length > 0, `${exported.stores.records.length} records`);
  await page.click('button:has-text("Reset progress")');
  const del = page.locator('.dialog button:has-text("Delete everything")');
  check('reset is disabled until RESET is typed', await del.isDisabled());
  await page.fill('.dialog input', 'RESET');
  await del.click();
  await page.waitForSelector('text=All progress deleted');
  await go('/');
  check('after reset the app returns to onboarding', (await page.textContent('h1'))?.includes('learned for good') ?? false);
  await go('/settings');
  await page.setInputFiles('input[type=file]', { name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"nope"}') });
  await page.waitForSelector('.toast.bad');
  check('invalid import is rejected with a message', (await page.textContent('.toast'))?.includes('not a PCPV') ?? false);
  await page.setInputFiles('input[type=file]', file);
  await page.click('.dialog button:has-text("Import and replace")');
  await page.waitForSelector('text=Imported');
  await go('/');
  await page.waitForSelector('.hero');
  check('import restores progress', (await page.textContent('.statbar .stat:nth-child(3) .stat-value')) === before);

  // 11. Keyboard focus
  await page.keyboard.press('Tab');
  const outline = await page.evaluate(() => getComputedStyle(document.activeElement).outlineStyle);
  check('keyboard focus is visible', outline !== 'none', outline);

  // 12. Mobile
  await page.setViewportSize({ width: 390, height: 844 });
  for (const [h, name] of [['/', 'm-dashboard'], ['/practice', 'm-practice'], ['/explore', 'm-explorer'], ['/analytics', 'm-analytics'], ['/notebook', 'm-notebook'], ['/settings', 'm-settings']]) {
    await go(h);
    await page.waitForTimeout(200);
    const o = await overflow();
    check(`no horizontal scroll on mobile ${h}`, o <= 0, `${o}px`);
    await shot(name);
  }
  check('mobile tab bar visible', await page.isVisible('.tabbar'));
  await go('/practice');
  await page.click('.mode.featured');
  await page.waitForSelector('.q-card');
  check('no horizontal scroll in mobile quiz', (await overflow()) <= 0);
  await shot('m-quiz');
  const small = await page.$$eval('.btn', (els) => els.filter((e) => e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 36).length);
  check('touch targets at least 36px tall', small === 0, `${small} small`);
  // 13. Migration of real v1 progress in a fresh browser profile.
  await page.setViewportSize({ width: 1360, height: 900 });
  await migrationScenario();
} catch (e) {
  check('walkthrough finished without exceptions', false, String(e));
  await shot('failure').catch(() => undefined);
} finally {
  check('no console errors', errors.length === 0, errors.slice(0, 3).join(' | '));
  await browser.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed. Screenshots: ${SHOTS}`);
  process.exitCode = failed.length ? 1 : 0;
}
