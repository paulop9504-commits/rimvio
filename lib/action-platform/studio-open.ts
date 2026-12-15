/** Studio's open list. Only Studio projects on this computer. */

export type StudioOpenProject = {
  id: string;
  name: string;
  updatedAt: string;
  publishedVersion: string | null;
};

export function rememberStudioProject(ids: string[], id: string, limit = 8): string[] {
  return [id, ...ids.filter((item) => item !== id)].slice(0, limit);
}

export function studioOpenGroups(
  projects: StudioOpenProject[],
  recentIds: string[],
  query: string,
): { recent: StudioOpenProject[]; local: StudioOpenProject[] } {
  const text = query.trim().toLowerCase();
  const matched = text ? projects.filter((project) => project.name.toLowerCase().includes(text)) : projects;
  const byId = new Map(matched.map((project) => [project.id, project]));
  const recent = recentIds
    .map((id) => byId.get(id))
    .filter((project): project is StudioOpenProject => Boolean(project));
  const seen = new Set(recent.map((project) => project.id));
  return { recent, local: matched.filter((project) => !seen.has(project.id)) };
}
