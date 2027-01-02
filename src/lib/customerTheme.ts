import { useCallback, useEffect, useState } from 'react'

export type CustomerTheme = 'dark' | 'light'

export const CUSTOMER_THEME_STORAGE_KEY = 'inspectra.customer.theme'

export function readStoredCustomerTheme(): CustomerTheme {
  try {
    const saved = window.localStorage.getItem(CUSTOMER_THEME_STORAGE_KEY)
    return saved === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export function writeStoredCustomerTheme(theme: CustomerTheme): void {
  try {
    window.localStorage.setItem(CUSTOMER_THEME_STORAGE_KEY, theme)
  } catch {
    // Ignore storage errors in restricted browsing contexts.
  }
}

export function useCustomerTheme() {
  const [theme, setThemeState] = useState<CustomerTheme>(() => readStoredCustomerTheme())

  const setTheme = useCallback((next: CustomerTheme) => {
    setThemeState(next)
    writeStoredCustomerTheme(next)
  }, [])

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === CUSTOMER_THEME_STORAGE_KEY) {
        setThemeState(e.newValue === 'light' ? 'light' : 'dark')
      }
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  return { theme, setTheme }
}
