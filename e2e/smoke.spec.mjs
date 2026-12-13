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
