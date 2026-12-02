const routes = [
  '/',
  '/about',
  '/contact',
  '/privacy',
  '/terms',
  '/refund',
  '/login',
  '/admin/login',
  '/dashboard',
  '/dashboard/reports/fake-id-123',
  '/admin/enquiries/fake-id-123',
]

let okCount = 0
for (const r of routes) {
  try {
    const res = await fetch(`http://localhost:3000${r}`)
    const text = await res.text()
    const hasRoot = text.includes('id="root"')
    const ok = res.status === 200 && hasRoot
    if (ok) okCount++
    console.log(`  ${ok ? '✓' : '✗'} ${r.padEnd(35)} -> HTTP ${res.status} (SPA Shell Delivered)`)
  } catch (err) {
    console.log(`  ✗ ${r.padEnd(35)} -> ${err.message}`)
  }
}
console.log(`\nRoute deep-linking: ${okCount}/${routes.length} succeeded`)
process.exit(okCount === routes.length ? 0 : 1)
