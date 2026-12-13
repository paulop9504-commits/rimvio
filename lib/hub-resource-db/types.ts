export type HubResourceRow = {
  id: string;
  file_key: string;
  resource_type: string;
  pool: string | null;
  creator_id: string;
  title: string;
  description: string;
  status: string;
  visibility: string;
  version: string;
  payload: Record<string, unknown>;
  verification_status: string | null;
  purpose: string | null;
  published_at: string | null;
  created_at: string;
  updated_at: string;
};
