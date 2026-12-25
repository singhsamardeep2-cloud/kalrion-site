import { expect, test } from '@playwright/test';

const ROUTES = [
  { path: '/', titleContains: 'Kalrion Capital' },
  { path: '/loans.html', titleContains: 'Loan EMI' },
  { path: '/sip.html', titleContains: 'SIP' },
  { path: '/gold.html', titleContains: 'Gold' },
  { path: '/tax.html', titleContains: 'Tax' },
  { path: '/shop.html', titleContains: 'Book Shop' },
  { path: '/admin.html', titleContains: 'Admin CRM' },
  { path: '/login.html', titleContains: 'Sign In' }
];

for (const route of ROUTES) {
  test(`smoke: ${route.path} renders without JS errors`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const response = await page.goto(route.path, { waitUntil: 'domcontentloaded' });
    expect(response?.status()).toBe(200);
    await expect(page).toHaveTitle(new RegExp(route.titleContains, 'i'));
    expect(pageErrors).toEqual([]);
  });
}
