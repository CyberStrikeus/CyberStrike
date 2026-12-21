// Sticky per-session record that the agent PULLED skills (searched or loaded) at least once (#87).
//
// The hypothesis gate requires a WSTG specialist to pull its category's skills and build its base todo
// list from them BEFORE it can close a cell — so a weak model can't skip the methodology. "Currently
// loaded" is not enough (skills get unloaded to free context), so this is sticky: once the agent has
// engaged the skill system this session, it stays noted.
export namespace SkillUse {
  const noted = new Set<string>()

  export function note(sessionID: string): void {
    noted.add(sessionID)
  }

  export function has(sessionID: string): boolean {
    return noted.has(sessionID)
  }

  export function drop(sessionID: string): void {
    noted.delete(sessionID)
  }
}
