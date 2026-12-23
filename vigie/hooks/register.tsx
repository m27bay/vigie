import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderInput, SessionUsage } from 'claude-code'

import type { Mesure, Resume } from '../types'

// Clé « usage » : les anciennes clés gardaient un autre format.
const mesure = atom({ plugin: 'vigie', key: 'usage' } as const, null)
const tests = atom({ plugin: 'vigie', key: 'tests' } as const, null)
const replie = atom({ plugin: 'vigie', key: 'replie' } as const, false)

// Vert < 70, orange 70-90, rouge > 90 (comme statusline.js).
// Clés du thème plutôt que 'yellow' : le jaune brut est illisible sur fond clair.
const couleur = (p: number) => (p > 90 ? 'error' : p >= 70 ? 'warning' : 'success')
// Le Svg est dessiné en image : pas de variables CSS, des couleurs fixes.
const HEX = { success: '#1D9E75', warning: '#BA7517', error: '#E24B4A' } as const
const GRIS = '#88878066'

const lire = (u: Pick<SessionUsage, 'context' | 'rateLimits' | 'promptCache'> & { startedAt?: number }): Mesure => {
  const fenetre = (kind: string) => u.rateLimits.find(r => r.kind === kind)
  return {
    context: u.context.percent ?? null,
    tokens: u.context.tokens ?? 0,
    window: u.context.window,
    seuil: u.context.breakdown?.autoCompactThreshold ?? null,
    h5: fenetre('five_hour')?.percentUsed ?? null,
    j7: fenetre('seven_day')?.percentUsed ?? null,
    h5Fin: fenetre('five_hour')?.resetsAt ?? null,
    j7Fin: fenetre('seven_day')?.resetsAt ?? null,
    debut: u.startedAt ?? null,
    cache: u.promptCache?.isWarm ? (u.promptCache.expiresAt ?? null) : null,
  }
}

// 42min, 2h05, 3j.
const duree = (ms: number) => {
  const min = Math.max(0, Math.round(ms / 60_000) || 0) // une date illisible donne NaN : 0 min
  return min < 60 ? `${min}min` : min < 1440 ? `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}` : `${Math.round(min / 1440)}j`
}
// `summary` : estimation locale, aucune requête envoyée.
const mesurer = async ($: EngineInterface) => lire(await $.session.usage({ breakdown: 'summary' }))

const compte = (s: string, mot: string) => Number(new RegExp(`(\\d+) ${mot}`).exec(s)?.[1] ?? 0)

// Résumés reconnus : unittest, dotnet test (anglais ou français, un résumé par projet), pytest, jest, vitest, cargo test.
export const lireTests = (brut: string): Resume | null => {
  const sortie = brut.replace(/\x1b\[[0-9;]*m/g, '')

  // unittest : « Ran 123 tests in 1.2s » puis « OK » ou « FAILED (failures=1, errors=2) ».
  const ran = /Ran (\d+) tests?/.exec(sortie)
  if (ran) {
    const echec = /FAILED \(([^)]*)\)/.exec(sortie)?.[1] ?? ''
    const n = (k: string) => Number(new RegExp(`${k}=(\\d+)`).exec(echec)?.[1] ?? 0)
    return { total: Number(ran[1]), echecs: n('failures') + n('errors') }
  }

  // dotnet test : « Passed! - Failed: 0, Passed: 10, Skipped: 0, Total: 10, Duration: 1 s ».
  const dotnet = [...sortie.matchAll(/-\s*(?:Failed|[ÉE]chec)\s*:\s*(\d+),\s*(?:Passed|R[ée]ussi\w*)\s*:\s*\d+,\s*(?:Skipped|Ignor[ée]\w*(?:\(s\))?)\s*:\s*\d+,\s*Total\s*:\s*(\d+)/gi)]
  if (dotnet.length) {
    return {
      total: dotnet.reduce((s, m) => s + Number(m[2]), 0),
      echecs: dotnet.reduce((s, m) => s + Number(m[1]), 0),
    }
  }

  // cargo test : « test result: ok. 5 passed; 0 failed; 1 ignored; ... » (un par binaire de test).
  const cargo = [...sortie.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed; (\d+) ignored/g)]
  if (cargo.length) {
    return {
      total: cargo.reduce((s, m) => s + Number(m[1]) + Number(m[2]) + Number(m[3]), 0),
      echecs: cargo.reduce((s, m) => s + Number(m[2]), 0),
    }
  }

  // jest : « Tests: 1 failed, 5 passed, 6 total » ; vitest : « Tests  1 failed | 5 passed (6) ».
  const js = /^\s*Tests:?\s+([^\n]*?)(?:(\d+) total|\((\d+)\))\s*$/m.exec(sortie)
  if (js) return { total: Number(js[2] ?? js[3]), echecs: compte(js[1], 'failed') }

  // pytest : « 1 failed, 5 passed, 2 skipped in 0.12s » (entre « === » en mode normal).
  const py = /^[= ]*((?:\d+ (?:failed|passed|skipped|errors?|xfailed|xpassed|deselected|warnings?)(?:, )?)+) in [\d.]+s/m.exec(sortie)
  if (py) {
    const s = py[1]
    const echecs = compte(s, 'failed') + compte(s, 'errors?')
    return { total: echecs + compte(s, 'passed') + compte(s, 'skipped') + compte(s, 'xfailed') + compte(s, 'xpassed'), echecs }
  }
  return null
}

// Commandes qui lancent des tests (le résumé est ensuite lu dans la sortie).
const COMMANDE_TESTS = /\b(unittest|dotnet\s+test|pytest|jest|vitest|mocha|cargo\s+(?:test|nextest)|(?:npm|pnpm|yarn|bun)\s+(?:run\s+)?test)\b/

// Le dépôt (le principal pour un worktree), sinon la racine de la session.
const projetEnCours = async ($: EngineInterface) =>
  (await $.session.repo().catch(() => null))?.root ?? (await $.session.root())

// Chemin absolu comparable : « C:\\x », « C:/x » et « /c/x » (Git Bash) se valent. null si le shell doit le calculer.
const absolu = (base: string, brut: string): string | null => {
  const p = brut.replace(/["']/g, '')
  if (/^(\$|`|~([\\/]|$)|-$)/.test(p)) return null
  const barres = (s: string) => s.replace(/\\/g, '/').replace(/^\/([a-z])(?=\/|$)/i, '$1:')
  const chemin = barres(p)
  const parts: string[] = []
  for (const x of (/^([a-z]:|\/)/i.test(chemin) ? chemin : `${barres(base)}/${chemin}`).split('/')) {
    if (x === '..') parts.pop()
    else if (x && x !== '.') parts.push(x)
  }
  const r = parts.join('/')
  return /^[a-z]:/i.test(r) ? r.toLowerCase() : r
}

// Les tests visent-ils une des racines ? On suit les `cd` de la commande, puis on regarde les chemins donnés au lanceur.
// ponytail: découpe sans vrai analyseur de shell ; un chemin en $VAR ou ~ est inconnu, donc ignoré.
const dansLeProjet = (commande: string, depart: string, racines: string[]) => {
  const dedans = (p: string | null) =>
    p !== null && racines.some(r => `${p}/`.startsWith(`${absolu(r, '')}/`))
  let dossier: string | null = absolu(depart, '')
  for (const morceau of commande.split(/[;&|\n]+/)) {
    const cd = /^[\s({]*(?:cd|pushd|sl|Set-Location|Push-Location)\s+(?:(?:--|\/d|-(?:Literal)?Path)\s+)?("[^"]*"|'[^']*'|[^\s)]+)/i.exec(morceau)
    if (cd) {
      dossier = absolu(dossier ?? '', cd[1] ?? '')
      continue
    }
    const lanceur = COMMANDE_TESTS.exec(morceau)
    if (!lanceur) continue
    if (!dedans(dossier)) return false
    const args = morceau
      .slice(lanceur.index + lanceur[0].length)
      .replace(/\d?>+\s*("[^"]*"|\S+)/g, '') // redirections
      .replace(/\s(-o|--output|--results-directory|--basetemp|--target-dir)\s+("[^"]*"|'[^']*'|\S+)/g, '') // sorties
      .replace(/--(?:rootdir|root|project|manifest-path)=/g, '')
      .match(/(?:"[^"]*"|'[^']*'|[^\s"')])+/g) ?? []
    // « -q » et « /p:Configuration=Release » sont des options.
    if (args.some(a => !/^(-|\/\w+(:|$))/.test(a) && !dedans(absolu(dossier ?? '', a)))) return false
  }
  return true
}

// Le résultat arrive typé `unknown` : on ne lit que stdout / stderr s'ils sont là.
const noterTests = async ($: EngineInterface, commande: string, depart: string, sortie: unknown) => {
  if (!COMMANDE_TESTS.test(commande) || typeof sortie !== 'object' || sortie === null) return
  const projet = await projetEnCours($)
  // La racine de la session en plus : un worktree peut être hors du dépôt principal.
  if (!dansLeProjet(commande, depart, [projet, await $.session.root()])) return
  const { stdout = '', stderr = '' } = sortie as { stdout?: string; stderr?: string }
  const t = lireTests(`${stdout}\n${stderr}`)
  if (t) await update($, tests, () => ({ ...t, projet }))
}

// Largeur démesurée et étirable : le Svg sans `width` prend celle du balisage jusqu'à la Box qui le tient, soit la longueur du texte.
const jauge = (p: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="10000" height="6" viewBox="0 0 100 6" preserveAspectRatio="none"><rect width="100" height="6" rx="3" fill="${GRIS}"/><rect width="${Math.min(p, 100).toFixed(1)}" height="6" rx="3" fill="${HEX[couleur(p)]}"/></svg>`
const C = '#D85A30'
const MASCOTTE = `<svg xmlns="http://www.w3.org/2000/svg" width="56" height="40" viewBox="0 0 14 10" shape-rendering="crispEdges"><g fill="${C}"><rect x="2" y="1" width="10" height="6"/><rect x="0" y="3" width="2" height="2"/><rect x="12" y="3" width="2" height="2"/><rect x="3" y="7" width="1" height="2"/><rect x="5" y="7" width="1" height="2"/><rect x="8" y="7" width="1" height="2"/><rect x="10" y="7" width="1" height="2"/></g><g fill="#2C2C2A"><rect x="4" y="3" width="1" height="2"/><rect x="9" y="3" width="1" height="2"/></g></svg>`

// Journal de diagnostic (« /clear fait disparaître la bande ») : les 40 derniers faits, gardés entre sessions.
let dessinee = false
const noter = async ($: EngineInterface, fait: string) => {
  try {
    const id = (await $.session.id()).slice(0, 8)
    const j = ((await $.store.get('journal')) as string[] | undefined) ?? []
    await $.store.set('journal', [...j, `${new Date().toISOString()} ${id} ${fait}`].slice(-40))
  } catch {}
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const r = await next(e)
    dessinee = false
    void noter($, `session.start ${e.surface}`)
    const tic = async () => {
      const m = await mesurer($)
      await update($, mesure, () => m)
      // Une compaction n'est pas toujours signalée au plugin : la bande revient au prochain tic.
      $.ui.invalidate('ui.render')
    }
    await tic()
    $.clock.every(30_000, tic)

    return r
  })

  // Après un /compact l'app ne redemande plus la bande : on remesure et on force le redessin.
  on('session.compact', async ($, e, next) => {
    const r = await next(e)
    dessinee = false // pour noter le redessin qui suit
    void noter($, `session.compact ${e.trigger}`)
    const m = await mesurer($)
    await update($, mesure, av => ({ ...m, debut: av?.debut ?? m.debut }))
    $.ui.invalidate('ui.render')
    return r
  })

  on('session.end', async ($, e, next) => {
    dessinee = false
    await noter($, `session.end ${e.reason}`)
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    // session.measure ne porte ni breakdown ni startedAt : on garde le dernier seuil et le début connus.
    const m = lire(e)
    await update($, mesure, av => ({ ...m, seuil: av?.seuil ?? null, debut: av?.debut ?? null }))

    return next(e)
  })

  on('tool.call', { tool: 'Bash' }, async ($, e, next) => {
    const depart = await $.session.cwd() // avant : la commande peut déplacer le shell
    const r = await next(e)
    await noterTests($, e.command, depart, r.result).catch(() => {})
    return r
  })
  on('tool.call', { tool: 'PowerShell' }, async ($, e, next) => {
    const depart = await $.session.cwd() // avant : la commande peut déplacer le shell
    const r = await next(e)
    await noterTests($, e.command, depart, r.result).catch(() => {})
    return r
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    try {
      const bande = await dessiner($, e, next)
      if (!dessinee) void noter($, `bande dessinée (${e.surface})`)
      dessinee = true
      return bande
    } catch (err) {
      void noter($, `bande en échec (${e.surface}) : ${err}`)
      throw err
    }
  })
}

type Bande = RenderInput<'AbovePrompt'>
const dessiner = async ($: EngineInterface, e: Bande, next: (e: Bande) => Promise<RenderElement>) => {
  {
    if (e.props.hasSurvey) return next(e)
    // Après un /clear, $.state repart vide et session.start ne revient pas : on relit l'usage.
    const m = (await read($, mesure)) ?? (await mesurer($))

    // Après un /cd, les tests du projet quitté ne sont plus montrés.
    const lus = await read($, tests)
    const t = lus && lus.projet === (await projetEnCours($)) ? lus : null
    const estReplie = await read($, replie)
    const els = $.ui.resolve(e)
    const { Box, Text, Button } = els
    const terminal = e.surface === 'terminal'
    const Svg = 'Svg' in els ? els.Svg : null

    const etat =
      t === null ? (
        <Text dimColor>tests pas lancés</Text>
      ) : (
        <Text>
          <Text dimColor>tests </Text>
          {t.echecs > 0 ? <Text color="red" bold>✗ {t.echecs} </Text> : null}
          <Text color="green" bold>✓ {t.total - t.echecs}</Text>
        </Text>
      )
    // Barre en `cases` caractères là où le Svg n'est pas dessiné (terminal).
    const barre = (p: number, cases: number) => {
      const n = Math.round((Math.min(p, 100) / 100) * cases)
      return (
        <Text>
          <Text color={couleur(p)}>{'━'.repeat(n)}</Text>
          <Text dimColor>{'━'.repeat(cases - n)}</Text>
        </Text>
      )
    }

    const maintenant = await $.clock.now()
    // Le nom du dossier de la session ; à la racine du disque, il n'y en a pas.
    const dossier = (await $.session.cwd()).split(/[\\/]/).filter(Boolean).pop() ?? 'Utilisation'
    // Au plus 15 cases : la carte garde sa largeur.
    const projet = dossier.length > 15 ? `${dossier.slice(0, 14)}…` : dossier
    // `!= null` : une mesure gardée par une version précédente n'a pas ces champs.
    const session = [
      m.debut != null ? `session ${duree(maintenant - m.debut)}` : null,
      m.cache != null && m.cache > maintenant ? `cache ${duree(m.cache - maintenant)}` : 'cache froid',
    ]
      .filter(Boolean)
      .join(' · ')

    const chiffres = (
      [
        [m.context, 'contexte', null],
        [m.context !== null && m.seuil ? (m.tokens / m.seuil) * 100 : null, 'autocompact', null],
        [m.h5, '5h', m.h5Fin],
        [m.j7, 'semaine', m.j7Fin],
      ] as const
    ).flatMap(([p, lbl, fin]) => {
      if (p === null) return []
      const reset = fin != null ? ` ↻${duree(Date.parse(fin) - maintenant)}` : ''
      // Chasse fixe partout : un caractère, une case ; la barre fait la longueur du texte.
      const cases = `${lbl} ${Math.round(p)}%${reset}`.length
      return [
        <Box key={lbl} flexDirection="column">
          <Text>
            <Text dimColor>{lbl}</Text> <Text color={couleur(p)} bold>{Math.round(p)}%</Text>
            {reset ? <Text dimColor>{reset}</Text> : null}
          </Text>
          {Svg && !terminal ? (
            <Box width={cases}>
              <Svg source={jauge(p)} alt="" height={6} />
            </Box>
          ) : (
            barre(p, cases)
          )}
        </Box>,
      ]
    })

    return (
      // Hors terminal : carte arrondie (là, la bordure coûterait 2 des 3 lignes de la bande) et chasse fixe, comme le terminal.
      <Box columnGap={2} alignItems="center" {...(terminal ? {} : { borderStyle: 'round', borderDimColor: true, paddingLeft: 1, paddingRight: 3, mono: true, alignSelf: 'flex-start' })}>
        {Svg && !terminal ? <Svg source={MASCOTTE} alt="Mascotte" width={56} height={40} /> : null}
        {/* Bouton-carte sans chrome : le contour est celui de la Box. */}
        <Button key="replier" plain label={estReplie ? 'Déplier' : 'Replier'} onPress={() => update($, replie, v => !v)}>
          <Box borderStyle="round" borderDimColor paddingX={1}>
            <Text>{estReplie ? '▸' : '▾'}</Text>
          </Box>
        </Button>
        {/* Pas de largeur fixe : la carte suit son contenu, les barres passent à la ligne si la fenêtre est étroite. */}
        <Box flexDirection="column" marginLeft={1}>
          {/* Un seul Text : le même espace autour de chaque point ; coupé plutôt que replié s'il déborde. */}
          <Text wrap="truncate-end">
            <Text bold>{projet}</Text>
            <Text dimColor> · </Text>
            {etat}
            <Text dimColor> · {session}</Text>
          </Text>
          {estReplie ? null : <Box columnGap={3} flexWrap="wrap">{chiffres}</Box>}
        </Box>
      </Box>
    )
  }
}
