export type SharedSection = 'permissions' | 'skills' | 'plugins' | 'mcp' | 'desktop'
export type Rpc = <T>(method: string, params: Record<string, unknown>) => Promise<T>
type Origin = { name: { type: string }; version: string }
export type Config = {
  config: {
    approval_policy?: string | object
    sandbox_mode?: string
    sandbox_workspace_write?: { network_access?: boolean }
    web_search?: string | null
    default_permissions?: string
  }
  origins: Record<string, Origin>
}
type Requirements = {
  allowedWebSearchModes?: string[]
  allowedApprovalPolicies?: unknown[]
  allowedSandboxModes?: string[]
  defaultPermissions?: string
}
type Skill = { name: string; description: string; enabled: boolean; path: string; scope: string }
type Plugin = {
  id: string
  name: string
  enabled: boolean
  installed: boolean
  installPolicy: string
  availability: string
  mustShowInstallationInterstitial?: boolean
  localVersion?: string
  interface?: { shortDescription?: string }
}
type Market = { name: string; path?: string; plugins: Plugin[] }
type Mcp = { name: string; runtimeStatus?: string; tools: Record<string, unknown> }
export type SharedData = {
  skills?: Skill[]
  plugins?: Market[]
  mcp?: Mcp[]
  desktop?: { state: string; connected: boolean }
  permissions?: { config: Config; requirements: Requirements | null; readable: boolean }
}

export function canInstall(p: Plugin, market: Market) {
  return (
    !!market.path &&
    !p.installed &&
    p.availability === 'AVAILABLE' &&
    p.installPolicy === 'AVAILABLE' &&
    !p.mustShowInstallationInterstitial
  )
}

export function configEdit(snapshot: Config, keyPath: string, value: boolean | string) {
  const layer = Object.values(snapshot.origins??{}).find((source) => source.name.type === 'user')
  return { keyPath, value, mergeStrategy: 'replace', expectedVersion: layer?.version }
}

export async function readShared(
  rpc: Rpc,
  section: SharedSection,
  cwd?: string,
  threadId?: string,
  search = '',
): Promise<SharedData> {
  const cwds = cwd ? [cwd] : []
  switch (section) {
    case 'permissions': {
      const [{ requirements, readable }, config] = await Promise.all([
        rpc<{ requirements: Requirements | null }>('configRequirements/read', {})
          .then((r) => ({ ...r, readable: true }))
          .catch(() => ({ requirements: null, readable: false })),
        rpc<Config>('config/read', {}),
      ])
      return { permissions: { config, requirements, readable } }
    }
    case 'skills': {
      const result = await rpc<{ data: { skills: Skill[] }[] }>('skills/list', { cwds, forceReload: true })
      return { skills: result.data.flatMap((row) => row.skills) }
    }
    case 'plugins': {
      // Ask only for installed entries and explicit local matches. Avoid pulling the remote catalog.
      const result = await rpc<{ marketplaces: Market[] }>('plugin/installed', {
        cwds,
        ...(search ? { installSuggestionPluginNames: [search] } : {}),
      })
      return { plugins: result.marketplaces }
    }
    case 'mcp': {
      const mcp: Mcp[] = []
      const cursors = new Set<string>()
      let cursor: string | undefined
      do {
        const page: { data: Mcp[]; nextCursor?: string } = await rpc('mcpServerStatus/list', {
          threadId: threadId || undefined,
          cursor,
          limit: 10,
        })
        mcp.push(...page.data)
        cursor = page.nextCursor
        if (cursor && cursors.has(cursor)) throw new Error('Repeated MCP cursor')
        if (cursor) cursors.add(cursor)
      } while (cursor)
      return { mcp }
    }
    case 'desktop': {
      const res = await fetch('/api/desktop-link', { cache: 'no-store' })
      if (!res.ok) throw new Error('Desktop status unavailable')
      return { desktop: await res.json() }
    }
  }
}
