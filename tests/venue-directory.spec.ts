import { expect, test } from '@playwright/test'

const origin = 'http://127.0.0.1:4175'

for (const width of [390, 1280]) {
  test(`directory map controls at ${width}px`, async ({ page }) => {
    const mapErrors: string[] = []
    page.on('pageerror', (error) => {
      if (error.message.includes('_leaflet_pos')) mapErrors.push(error.message)
    })
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    await page.goto(`${origin}/igraonice`)
    const map = page.locator('#karta-igraonica')
    const entry = page.getByRole('link', { name: 'Plavi Svijet — detalji' })
    await expect(entry).toBeVisible()
    const toggle = page.getByRole('button', { name: 'Karta', exact: true })
    if (width === 390) {
      await expect(map).toBeHidden()
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await toggle.press('Enter')
      await expect(map).toBeVisible()
      const hide = page.getByRole('button', { name: 'Sakrij kartu' })
      await expect(hide).toHaveAttribute('aria-expanded', 'true')
      await hide.click()
      await expect(map).toBeHidden()
      const pin = page.getByRole('button', { name: 'Prikaži Plavi Svijet na karti' })
      await pin.click()
      await expect(pin).toHaveAttribute('aria-pressed', 'true')
      await expect(map).toBeVisible()
      await expect(page).toHaveURL(`${origin}/igraonice`)
      await page.getByRole('button', { name: 'Sakrij kartu' }).click()
      await expect(map).toBeHidden()
    } else {
      await expect(toggle).toHaveCount(0)
      await expect(map).toBeVisible()
      expect((await map.boundingBox())!.x).toBeGreaterThan((await entry.boundingBox())!.x)
    }

    await entry.click()
    await expect(page).toHaveURL(`${origin}/igraonice/plavi-svijet-zagreb`)
    await expect(page.getByRole('heading', { name: 'Plavi Svijet', exact: true })).toBeInViewport()
    expect(mapErrors).toEqual([])
  })
}
