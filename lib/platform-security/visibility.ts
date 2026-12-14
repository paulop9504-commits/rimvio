/** Hub Discovery / listing visibility — mirrors RLS published public|unlisted rule. */

export type VisibilityGateInput = {
  status: string;
  visibility: string;
  creatorId?: string;
  viewerId?: string | null;
};

export function isPublicDiscoverable(input: Pick<VisibilityGateInput, "status" | "visibility">): boolean {
  return (
    input.status === "published" &&
    (input.visibility === "public" || input.visibility === "unlisted")
  );
}

/** Owner may see own private drafts; everyone else only public discoverable. */
export function canViewerSeeResource(input: VisibilityGateInput): boolean {
  if (input.viewerId && input.creatorId && input.viewerId === input.creatorId) {
    return true;
  }
  return isPublicDiscoverable(input);
}
