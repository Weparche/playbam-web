import { expect, test } from '@playwright/test'

const origin = 'http://127.0.0.1:4175'

for (const width of [390, 1280]) {
  test(`venue availability and invitations stay separate at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.route('**/*', route =>
      new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
    )
    await page.goto(`${origin}/igraonice/plavi-svijet-zagreb`)

    const hint = page.getByText('Termin dogovaraš izravno s igraonicom. Izrada pozivnice ne rezervira termin.')
    await expect(hint).toHaveCount(1)
    const heading = page.getByRole('heading', { name: 'Plavi Svijet', exact: true })
    const gallery = page.getByRole('button', { name: /Otvori fotografiju/ })
    await expect(heading).toBeVisible()
    await expect(gallery).toBeVisible()
    expect((await heading.boundingBox())!.y).toBeLessThan((await gallery.boundingBox())!.y)
    const contact = page.getByRole('link', { name: 'Provjeri termin s igraonicom' })
    await expect(contact).toHaveAttribute('href', /^tel:|^https:\/\//)
    if (width === 390) {
      expect((await contact.boundingBox())!.y).toBeLessThan((await gallery.boundingBox())!.y)
    }
    const invites = page.getByRole('link', { name: 'Kreiraj pozivnicu s ovom lokacijom' })
    await expect(invites.last()).toBeVisible()
    const href = await invites.last().getAttribute('href')
    const invitation = new URL(href ?? '', origin)
    expect(invitation.pathname).toBe('/kreiraj-pozivnicu')
    expect(invitation.searchParams.get('igraonica')).toMatch(/plavi svijet/i)
    expect(invitation.searchParams.get('adresa')).toBeTruthy()
    expect(invitation.searchParams.has('paket')).toBe(false)
    await invites.last().click()
    await expect(page).toHaveURL(invitation.href)
  })
}
