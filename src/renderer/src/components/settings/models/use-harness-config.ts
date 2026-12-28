import { useEffect, useState } from 'react'
import type { HarnessConfig } from '../../../../../shared/harness'
import { errorMessage } from '../../../../../shared/errors/error-message'

export function useHarnessConfig() {
  const [saved, setSaved] = useState<HarnessConfig>()
  const [error, setError] = useState('')
  useEffect(() => {
    let active = true
    void window.api.harness.load().then(
      (value) => {
        if (active) {
          setSaved(value)
        }
      },
      (reason) => setError(errorMessage(reason))
    )
    return () => {
      active = false
    }
  }, [])
  return { saved, setSaved, error, setError }
}
