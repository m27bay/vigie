import { expect, mock, test } from 'claude-code/testing'

const BANDE = {
  plugin: 'vigie',
  component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 3, bodyColumns: 120 },
} as const

const USAGE = {
  startedAt: 0,
  context: { percent: 42, tokens: 84_000, window: 200_000, breakdown: { autoCompactThreshold: 168_000 } },
  rateLimits: [
    { kind: 'five_hour', percentUsed: 75, resetsAt: new Date((2 * 60 + 5) * 60_000).toISOString() },
    { kind: 'seven_day', percentUsed: 20, resetsAt: new Date(3 * 86_400_000).toISOString() },
  ],
  promptCache: { isWarm: true, expiresAt: 4 * 60_000 },
}

const depot = { racine: 'C:\\repos\\mon-projet' }

const demarrer = async ($: any, on: any, stderr?: string, commande = 'python -m unittest') => {
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: USAGE }))
  const horloge = mock.clock(on)
  on('tool.call', () => ({ result: { stdout: '', stderr: stderr ?? '', interrupted: false } }))
  on('session.cwd', () => ({ value: 'C:\\repos\\mon-projet' }))
  on('session.root', () => ({ value: 'C:\\repos\\mon-projet' }))
  on('session.repo', () => ({ value: { root: depot.racine, remote: null, internal: false, name: null } }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  if (stderr !== undefined) await $.tool.call({ tool: 'Bash', command: commande })
  return horloge
}

test('la carte montre les chiffres sur chaque surface, avec la session, le cache et les remises à zéro', async ($, on) => {
  await demarrer($, on)
  for (const surface of ['terminal', 'desktop', 'vscode', 'mobile'] as const) {
    const ui = await $.ui.mount({ ...BANDE, surface })
    expect(await ui.find({ type: 'Text', text: 'mon-projet' })).toBeTruthy()
    expect(await ui.find({ type: 'Text', text: 'tests pas lancés' })).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /contexte/ }))?.text).toContain('42%')
    expect((await ui.find({ type: 'Text', text: /autocompact/ }))?.text).toContain('50%')
    expect(await ui.find({ type: 'Text', text: 'session 0min · cache 4min' })).toBeTruthy()
    expect((await ui.find({ type: 'Text', text: /5h / }))?.text).toContain('75% ↻2h05')
    expect((await ui.find({ type: 'Text', text: /semaine/ }))?.text).toContain('20% ↻3j')
    await ui.unmount()
  }
})

test('des tests en échec sont comptés', async ($, on) => {
  await demarrer($, on, 'Ran 123 tests in 1s\n\nFAILED (failures=1, errors=1)')
  const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '✗ 2 ✓ 121' })).toBeTruthy()
  await ui.unmount()
})

test('des tests réussis sont annoncés', async ($, on) => {
  await demarrer($, on, 'Ran 123 tests in 1s\n\nOK')
  const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: '✓ 123' })).toBeTruthy()
  await ui.unmount()
})

const AUTRES: [string, string, string, string][] = [
  ['dotnet test', 'dotnet test', 'Failed!  - Failed:     2, Passed:    10, Skipped:     0, Total:    12, Duration: 1 s', '✗ 2 ✓ 10'],
  ['dotnet test (français)', 'dotnet test', 'Réussi!  - Échec :     0, Réussi :    10, Ignoré :     0, Total :    10, Durée : 1 s', '✓ 10'],
  ['dotnet test (français, SDK récent)', 'dotnet test', 'Réussi!  - échec :     0, réussite :   692, ignorée(s) :     0, total :   692, durée : 639 ms - Sqelto.Tests.dll (net10.0)', '✓ 692'],
  ['pytest', 'pytest -q', '\x1b[31m=== 1 failed, 5 passed, 1 skipped in 0.12s ===\x1b[0m', '✗ 1 ✓ 6'],
  ['jest', 'npm test', 'Tests:       5 passed, 5 total', '✓ 5'],
  ['vitest', 'npx vitest run', ' Tests  1 failed | 4 passed (5)', '✗ 1 ✓ 4'],
  ['cargo test', 'cargo test', 'test result: ok. 3 passed; 0 failed; 0 ignored\ntest result: FAILED. 1 passed; 1 failed; 0 ignored', '✗ 1 ✓ 4'],
]
for (const [nom, commande, sortie, attendu] of AUTRES) {
  test(`${nom} est reconnu`, async ($, on) => {
    await demarrer($, on, sortie, commande)
    const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: attendu })).toBeTruthy()
    await ui.unmount()
  })
}

const LANCEMENTS: [string, boolean][] = [
  ['cd "C:/repos/mon-projet/src" && dotnet test A/A.csproj 2>&1 | tail -5', true],
  ['cd /c/Repos/mon-projet && pytest -q tests > /tmp/sortie.txt', true],
  ['dotnet test C:\\repos\\mon-projet\\A.sln /p:Configuration=Release --results-directory C:/tmp/r', true],
  ['cd ../autre && cd ../mon-projet && npm test', true],
  ['cd "C:/repos/autre/src" && dotnet test', false],
  ['cd C:/repos/mon-projet-2 && pytest', false],
  ['Set-Location -Path C:\\repos\\autre; dotnet test', false],
  ['cd ../autre\npytest', false],
  ['pytest -q /c/repos/autre/tests', false],
  ['dotnet test "C:\\repos\\autre\\A B.sln"', false],
  ['cargo test --manifest-path=../autre/Cargo.toml', false],
  ['cd ~/autre && pytest', false],
]
for (const [commande, compte] of LANCEMENTS) {
  test(`${compte ? 'tests du projet' : "tests d'un autre projet ignorés"} : ${commande}`, async ($, on) => {
    await demarrer($, on, 'Ran 7 tests in 1s\n\nOK', commande)
    const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: compte ? '✓ 7' : 'tests pas lancés' })).toBeTruthy()
    await ui.unmount()
  })
}

test('changer de projet masque les tests du précédent', async ($, on) => {
  await demarrer($, on, 'Ran 7 tests in 1s\n\nOK')
  const avant = depot.racine
  depot.racine = 'C:\\repos\\autre'
  try {
    const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
    expect(await ui.find({ type: 'Text', text: 'tests pas lancés' })).toBeTruthy()
    await ui.unmount()
  } finally {
    depot.racine = avant
  }
})

test('le cache passé son expiration est froid', async ($, on) => {
  const horloge = await demarrer($, on)
  await horloge.advance(5 * 60_000)
  const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'session 5min · cache froid' })).toBeTruthy()
  await ui.unmount()
})

test('la flèche replie les chiffres', async ($, on) => {
  await demarrer($, on)
  const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  await ui.press({ key: 'replier' })
  expect(await ui.find({ type: 'Text', text: /contexte/ })).toBeFalsy()
  await ui.unmount()
})

test('la bande reste visible sans état, comme après un /clear', async ($, on) => {
  on('session.usage', () => ({ value: USAGE }))
  mock.clock(on)
  on('session.cwd', () => ({ value: '/' })) // à la racine, pas de nom : « Utilisation »
  const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /contexte/ }))?.text).toContain('42%')
  expect(await ui.find({ type: 'Text', text: 'Utilisation' })).toBeTruthy()
  await ui.unmount()
})

test('la bande revient avec la nouvelle mesure après un /compact', async ($, on) => {
  let usage: typeof USAGE = USAGE
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  on('session.usage', () => ({ value: usage }))
  mock.clock(on)
  on('session.cwd', () => ({ value: 'C:\\repos\\mon-projet' }))
  on('session.compact', (_: unknown, e: { messages: unknown[] }) => ({ messages: e.messages }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
  usage = { ...USAGE, context: { ...USAGE.context, percent: 5, tokens: 10_000 } }
  await $.session.compact({ trigger: 'manual', messages: [{ role: 'user', text: 'résumé', toolUses: [] }] } as any)
  const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect((await ui.find({ type: 'Text', text: /contexte/ }))?.text).toContain('5%')
  expect(await ui.find({ type: 'Text', text: 'mon-projet' })).toBeTruthy()
  await ui.unmount()
})

test('chaque mesure force le redessin, même sans signal de compaction', async ($, on) => {
  let redessins = 0
  on('ui.invalidate', (_: unknown, e: unknown, next: (e: unknown) => unknown) => {
    redessins++
    return next(e)
  })
  const horloge = await demarrer($, on)
  const avant = redessins
  await horloge.advance(30_000)
  expect(redessins).toBe(avant + 1)
})

test('un nom de projet trop long est coupé', async ($, on) => {
  on('session.usage', () => ({ value: USAGE }))
  mock.clock(on)
  on('session.cwd', () => ({ value: 'C:\\repos\\un-nom-de-projet-vraiment-tres-long' }))
  const ui = await $.ui.mount({ ...BANDE, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: 'un-nom-de-proj…' })).toBeTruthy()
  await ui.unmount()
})
