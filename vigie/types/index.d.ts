export type Mesure = {
  context: number | null
  tokens: number
  window: number
  seuil: number | null // tokens où l'auto-compaction se lance ; null si elle est coupée
  h5: number | null
  j7: number | null
  h5Fin: string | null // remise à zéro du quota, ISO 8601
  j7Fin: string | null
  debut: number | null // début de la session, ms epoch
  cache: number | null // expiration du cache de prompt, ms epoch ; null s'il est froid
}

export type Resume = { total: number; echecs: number }
export type Tests = Resume & { projet: string } // projet : racine où ils ont été lancés

declare module 'claude-code' {
  interface PluginState {
    'vigie': { usage: Mesure | null; tests: Tests | null; replie: boolean }
  }
}
