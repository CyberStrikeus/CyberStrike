import { Log } from "../util/log"
import { Skill } from "./skill"
import { SkillFloor } from "../inspection/skill-floor"

export namespace SkillIndex {
  const log = Log.create({ service: "skill-index" })

  // Reserved skill category for the universal hunt methodology (#94): not a WSTG SpecialistClass, so it
  // never routes to a single agent — methodologyDefs() hands these to every category specialist instead.
  const METHODOLOGY_CATEGORY = "methodology"

  export type Entry = {
    name: string
    description: string
    category?: string
    owasp_id?: string
    tags: string[]
    tech_stack: string[]
    cwe_ids: string[]
    chains_with: string[]
    prerequisites: string[]
    severity_boost: Record<string, string>
    applies_to?: Skill.AppliesTo
    verified?: string
  }

  let entries = new Map<string, Entry>()
  let tagIndex = new Map<string, Set<string>>()
  let techIndex = new Map<string, Set<string>>()
  let cweIndex = new Map<string, Set<string>>()
  let categoryIndex = new Map<string, Set<string>>()
  let initialized = false

  function toEntry(skill: Skill.Info): Entry {
    return {
      name: skill.name,
      description: skill.description,
      category: skill.category,
      owasp_id: skill.owasp_id,
      tags: skill.tags ?? [],
      tech_stack: skill.tech_stack ?? [],
      cwe_ids: skill.cwe_ids ?? [],
      chains_with: skill.chains_with ?? [],
      prerequisites: skill.prerequisites ?? [],
      severity_boost: skill.severity_boost ?? {},
      applies_to: skill.applies_to,
      verified: skill.verified,
    }
  }

  // Skills that carry machine-readable `applies_to` → SkillFloor.SkillDef[] for the coverage floor
  // (#94). Skills WITHOUT applies_to are intentionally excluded here: they remain agent-pulled (via
  // search by category/tech), not floor-mandatory. The floor therefore grows as rules are converted.
  export function floorDefs(category?: string): SkillFloor.SkillDef[] {
    const out: SkillFloor.SkillDef[] = []
    for (const e of entries.values()) {
      if (e.category === METHODOLOGY_CATEGORY) continue // universal methodology, injected per #94 not a floor unit
      if (category && e.category !== category) continue
      if (!e.applies_to) continue
      out.push({ name: e.name, category: e.category ?? "", appliesTo: e.applies_to as unknown as SkillFloor.AppliesTo })
    }
    return out
  }

  // Universal methodology skills (category "methodology") — NOT a WSTG class, so never a coverage-floor
  // unit; instead they are handed to EVERY category specialist to load and follow (#94 active-hunt loop:
  // test what the library covers AND what it doesn't). Returns {name, description} for prompt injection.
  export function methodologyDefs(): { name: string; description: string }[] {
    const out: { name: string; description: string }[] = []
    for (const e of entries.values()) {
      if (e.category === METHODOLOGY_CATEGORY) out.push({ name: e.name, description: e.description })
    }
    return out
  }

  function indexEntry(entry: Entry) {
    for (const tag of entry.tags) {
      if (!tagIndex.has(tag)) tagIndex.set(tag, new Set())
      tagIndex.get(tag)!.add(entry.name)
    }
    for (const tech of entry.tech_stack) {
      const key = tech.toLowerCase()
      if (!techIndex.has(key)) techIndex.set(key, new Set())
      techIndex.get(key)!.add(entry.name)
    }
    for (const cwe of entry.cwe_ids) {
      const key = cwe.toUpperCase()
      if (!cweIndex.has(key)) cweIndex.set(key, new Set())
      cweIndex.get(key)!.add(entry.name)
    }
    if (entry.category) {
      const key = entry.category.toLowerCase()
      if (!categoryIndex.has(key)) categoryIndex.set(key, new Set())
      categoryIndex.get(key)!.add(entry.name)
    }
  }

  export async function ensureBuilt() {
    if (initialized) return
    await rebuild()
  }

  export async function rebuild() {
    initialized = false
    entries = new Map()
    tagIndex = new Map()
    techIndex = new Map()
    cweIndex = new Map()
    categoryIndex = new Map()

    const skills = await Skill.all()
    for (const skill of skills) {
      const entry = toEntry(skill)
      entries.set(entry.name, entry)
      indexEntry(entry)
    }
    log.info("skill index built", { count: entries.size })
    initialized = true
  }

  export function get(name: string): Entry | undefined {
    return entries.get(name)
  }

  export function all(): Entry[] {
    return Array.from(entries.values())
  }

  export function search(query: string, limit = 50): Entry[] {
    const q = query.toLowerCase()
    const scored: Array<{ entry: Entry; score: number }> = []
    for (const entry of entries.values()) {
      let score = 0
      if (entry.name.toLowerCase() === q) score += 100
      else if (entry.name.toLowerCase().startsWith(q)) score += 50
      else if (entry.name.toLowerCase().includes(q)) score += 20
      if (entry.tags.some((t) => t.toLowerCase() === q)) score += 40
      else if (entry.tags.some((t) => t.toLowerCase().includes(q))) score += 15
      if (entry.owasp_id?.toLowerCase().includes(q)) score += 30
      if (entry.category?.toLowerCase().includes(q)) score += 10
      if (entry.description.toLowerCase().includes(q)) score += 5
      if (score > 0) scored.push({ entry, score })
    }
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.entry)
  }

  export function byTechStack(stack: string[], limit = 50): Entry[] {
    const names = new Set<string>()
    for (const tech of stack) {
      const set = techIndex.get(tech.toLowerCase())
      if (set) for (const name of set) names.add(name)
    }
    const results = Array.from(names)
      .map((n) => entries.get(n)!)
      .filter(Boolean)
    return results.slice(0, limit)
  }

  export function byCWE(cweId: string, limit = 50): Entry[] {
    const set = cweIndex.get(cweId.toUpperCase())
    if (!set) return []
    return Array.from(set)
      .slice(0, limit)
      .map((n) => entries.get(n)!)
      .filter(Boolean)
  }

  export function byCategory(cat: string, limit = 50): Entry[] {
    const set = categoryIndex.get(cat.toLowerCase())
    if (!set) return []
    return Array.from(set)
      .slice(0, limit)
      .map((n) => entries.get(n)!)
      .filter(Boolean)
  }

  export function byTag(tag: string, limit = 50): Entry[] {
    const set = tagIndex.get(tag.toLowerCase())
    if (!set) return []
    return Array.from(set)
      .slice(0, limit)
      .map((n) => entries.get(n)!)
      .filter(Boolean)
  }

  export function chainsFrom(skillName: string): Array<{ target: string; boost?: string }> {
    const entry = entries.get(skillName)
    if (!entry) return []
    return entry.chains_with.map((target) => ({
      target,
      boost: entry.severity_boost[target],
    }))
  }

  export function prerequisitesFor(skillName: string): string[] {
    const entry = entries.get(skillName)
    if (!entry) return []
    return entry.prerequisites
  }
}
