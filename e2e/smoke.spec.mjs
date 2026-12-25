import { expect, test } from '@playwright/test';
import { user } from './user.mjs';

// The few things that must work for the app to be of any use: being turned away when signed out, signing in, seeing what is due and opening it. It runs at desktop and phone width (see playwright.config.mjs).
test('sign in, see what is due today, and open it', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/\/login/);

  // A wrong password says so and stays on the page.
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('not-the-password');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText('Invalid email, password, or two-factor code')).toBeVisible();
  await expect(page).toHaveURL(/\/login/);

  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();

  // The task due today is listed, and opens.
  const task = page.getByRole('link', { name: /Move DNS/ }).first();
  await expect(task).toBeVisible();
  await task.click();
  await expect(page.getByText('Move DNS').first()).toBeVisible();
  await expect(page.getByText('Acme Co').first()).toBeVisible();
});

// SDC-283: the New Task dialog can be filled in and made from the keyboard alone: client and project by their menus, then Tab through the title, the
// description and the options to Create (which is only there to reach once there is a title).
test('the New Task dialog is done from the keyboard, Tab reaching the title, description and Create', async ({ page }) => {
  await page.goto('/login');
  await page.getByLabel('Email').fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill(user.password);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Today', level: 1 })).toBeVisible();
  await page.getByRole('button', { name: 'New task' }).first().click();

  const title = page.getByLabel('Title', { exact: true });
  await expect(title).toBeFocused();
  // Client by its menu (Enter opens it, the arrow and Enter choose), after which the only project is the project.
  const client = page.getByRole('button', { name: 'Client' });
  await client.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect(client).toContainText('Acme Co');
  await expect(client).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'Project' })).toBeFocused();
  await page.keyboard.press('Tab');
  // A project that follows a source can also keep the task in pm (SDC-288), so a "Create in" menu sits between the project and the title.
  const createIn = page.getByRole('button', { name: 'Create in' });
  if (await createIn.count()) {
    await expect(createIn).toBeFocused();
    await page.keyboard.press('Tab');
  }
  await expect(title).toBeFocused();
  await page.keyboard.type('Fix the footer');
  await page.keyboard.press('Tab');
  await expect(page.getByLabel('Description', { exact: true })).toBeFocused();

  // On past the options (any of them may be there), to Create, which is lit by then.
  const create = page.getByRole('button', { name: 'Create task', exact: true });
  for (let step = 0; step < 14 && !(await create.evaluate((node) => node === node.ownerDocument.activeElement)); step += 1) await page.keyboard.press('Tab');
  await expect(create).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.getByRole('button', { name: 'More ways to create' })).toBeFocused();
});

test('signed out, a page asks for sign-in and the API is not reachable without a session', async ({ page, request }) => {
  await page.goto('/tasks');
  await expect(page).toHaveURL(/\/login\?next=/);
  const answer = await request.get('/api/tasks');
  expect(answer.status()).toBe(401);
});

test('the pages carry the security headers', async ({ request }) => {
  const response = await request.get('/login');
  expect(response.headers()['x-frame-options']).toBe('DENY');
  expect(response.headers()['x-content-type-options']).toBe('nosniff');
});
