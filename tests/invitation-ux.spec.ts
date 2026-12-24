import { expect, test } from '@playwright/test'

const base = process.env.PLAYWRIGHT_BASE_URL ?? 'http://127.0.0.1:4175'

for (const width of [390, 1280]) {
  test(`invitation starts with details and previews before publish at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 840 })
    const writes: string[] = []
    await page.route('**/*', (route) => {
      const req = route.request()
      if (['GET', 'HEAD', 'OPTIONS'].includes(req.method())) return route.continue()
      if (req.url().includes('/api/')) writes.push(req.url())
      return route.abort()
    })
    await page.goto(`${base}/kreiraj-pozivnicu?igraonica=Testna+igraonica&adresa=Testna+12`)
    await expect(page.getByRole('heading', { name: 'Detalji', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: /Lokacija.*Testna igraonica.*Testna 12/ })).toBeVisible()
    await expect(page.getByText('Napredni izgled', { exact: true })).toHaveCount(0)
    await expect(page.getByRole('button', { name: 'Izradi pozivnicu', exact: true })).toHaveCount(0)
    const title = page.getByLabel('Naslov pozivnice', { exact: true })
    await page.getByRole('button', { name: 'Nastavi na izgled' }).click()
    await expect(title).toBeFocused()
    await title.fill('Maks puni 6 godina!')
    await page.getByRole('button', { name: /Dodaj datum i vrijeme/ }).click()
    const date = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10)
    await page.locator('input[type=date]:visible').fill(date)
    await page.getByPlaceholder('Odaberi vrijeme').first().click()
    await page.getByText('16:00', { exact: true }).last().click()
    await page.getByPlaceholder('Odaberi vrijeme').last().click()
    await page.getByText('18:00', { exact: true }).last().click()
    await page.getByRole('button', { name: 'Potvrdi', exact: true }).click()
    await page.getByRole('button', { name: 'Nastavi na izgled' }).click()
    await expect(page.getByRole('heading', { name: 'Izgled', exact: true })).toBeVisible()
    await expect(page.getByRole('group', { name: 'Odabir fonta za naslov' })).toBeHidden()
    await page.getByText('Napredni izgled', { exact: true }).click()
    await expect(page.getByRole('group', { name: 'Odabir fonta za naslov' })).toBeVisible()
    await page.getByRole('button', { name: 'Nastavi na dijeljenje' }).click()
    await expect(page.getByRole('heading', { name: 'Podijeli', exact: true })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Izradi pozivnicu', exact: true })).toBeEnabled()
    await expect(page.getByText('Za izradu pozivnice potrebna je prijava.')).toBeVisible()
    await expect(page.locator(width < 980 ? '.pb-inviteFlow__mobilePreview' : '.pb-inviteFlow__desktopPreview')).toBeVisible()
    await page.getByRole('button', { name: 'Natrag', exact: true }).click()
    await page.getByRole('button', { name: 'Natrag', exact: true }).click()
    await expect(title).toHaveValue('Maks puni 6 godina!')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    expect(writes).toEqual([])
  })
}

test('mobile landing shows a real invitation example in the first screen', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(base)
  await expect(page.getByText('Osnovna pozivnica je besplatna · link i PDF za ispis')).toBeVisible()
  const example = page.getByRole('img', { name: 'Primjer digitalne pozivnice' })
  await expect(example).toBeInViewport({ ratio: 0.1 })
  await page.getByRole('button', { name: 'Za print', exact: true }).click()
  await expect(page.getByRole('img', { name: 'Primjer printane pozivnice' })).toBeVisible()
})
