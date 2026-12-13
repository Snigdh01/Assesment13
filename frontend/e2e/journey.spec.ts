// End-to-end browser journey. Requires the full stack running (docker compose up) with seeded demo data.
// NOTE: written but not executed in the authoring sandbox (no browser download access) — see docs/known-limitations.md. CI runs it.
import { expect, test } from '@playwright/test';

async function login(page: import('@playwright/test').Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByLabel('Password').fill('Password#12345');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/search/);
}

test('anonymous visitor can search and open a listing, but must sign in to apply', async ({ page }) => {
  await page.goto('/search');
  await expect(page.getByRole('heading', { name: 'Find a home' })).toBeVisible();
  await page.getByLabel('City').fill('Bhopal');
  await page.getByRole('button', { name: 'Search' }).click();
  await page.getByRole('link', { name: /BHK/ }).first().click();
  await expect(page.getByText(/to inquire, book a visit or apply/i)).toBeVisible();
});

test('search form shows a visible validation error', async ({ page }) => {
  await page.goto('/search');
  await page.getByLabel('Min rent').fill('900'); await page.getByLabel('Max rent').fill('100');
  await page.getByRole('button', { name: 'Search' }).click();
  await expect(page.getByRole('alert')).toContainText('at least min rent');
});

test('tenant applies; broker approves -> draft lease only (no tenancy yet)', async ({ page }) => {
  await login(page, 'tenant@example.test');
  await page.getByRole('link', { name: /BHK/ }).first().click();
  await page.getByLabel('Desired start date').fill('2027-02-01');
  await page.getByRole('button', { name: 'Submit application' }).click();
  await expect(page.getByRole('status').filter({ hasText: 'does not start a tenancy' })).toBeVisible();
  await page.getByRole('button', { name: 'Sign out' }).click();
  await login(page, 'broker@example.test');
  await page.goto('/broker');
  await page.getByRole('button', { name: 'Approve' }).first().click();
  await expect(page.getByRole('status').filter({ hasText: 'draft lease' })).toBeVisible();
  await page.goto('/leases');
  await expect(page.getByText('draft').first()).toBeVisible();
});

test('role guard: a tenant cannot use the owner portal', async ({ page }) => {
  await login(page, 'tenant2@example.test');
  await page.goto('/owner');
  await expect(page.getByRole('alert')).toContainText('cannot access');
});
