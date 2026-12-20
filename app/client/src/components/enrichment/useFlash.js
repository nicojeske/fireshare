import React from 'react'

const FLASH_MS = 2200

// A short message shown for a moment: [message | null, setMessage].
export const useFlash = () => {
  const [flash, setFlash] = React.useState(null)
  React.useEffect(() => {
    if (!flash) return undefined
    const id = setTimeout(() => setFlash(null), FLASH_MS)
    return () => clearTimeout(id)
  }, [flash])
  return [flash, setFlash]
}
