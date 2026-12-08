export function resolveApiBase(configuredBase, isProduction) {
  if (isProduction) return '/api'

  const base = configuredBase?.trim()
  return base ? base.replace(/\/+$/, '') : '/api'
}
