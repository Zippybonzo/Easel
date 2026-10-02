import { newId } from "../../../lib/ids";

/**
 * Copies the page as it was last saved into page_versions, stamped with the time and editor of
 * that save. The Durable Object runs this just before it overwrites the stored document, so each
 * version is the end state of an editing session rather than the first keystrokes of the next.
 * Blank documents, states already captured, and states identical to the latest version are skipped.
 */
const CAPTURE_SQL = `INSERT INTO page_versions (id, page_id, snapshot_json, properties_json, title, icon_json, cover_json, description, plain_text, created_by, created_at, reason)
SELECT ?, d.page_id, d.snapshot_json,
  (SELECT json_group_object(pv.property_id, CASE WHEN json_valid(pv.value_json) THEN json(pv.value_json) ELSE pv.value_json END)
     FROM property_values pv WHERE pv.page_id = d.page_id),
  p.title, p.icon_json, p.cover_json, p.description, d.plain_text, p.last_edited_by, d.updated_at, 'interval'
FROM page_documents d
JOIN pages p ON p.id = d.page_id
JOIN workspace w ON w.id = p.workspace_id AND w.status = 'active'
WHERE d.page_id = ? AND d.updated_at IS NOT NULL AND json_valid(d.snapshot_json)
  AND NOT (COALESCE(d.plain_text, '') = ''
    AND (CASE WHEN json_valid(d.snapshot_json) THEN json_array_length(d.snapshot_json) ELSE 0 END) <= 1
    AND COALESCE(json_extract(CASE WHEN json_valid(d.snapshot_json) THEN d.snapshot_json ELSE '[]' END, '$[0].type'), 'paragraph') = 'paragraph')
  AND NOT EXISTS (SELECT 1 FROM page_versions v WHERE v.page_id = d.page_id AND v.created_at >= d.updated_at)
  AND NOT EXISTS (
    SELECT 1 FROM (
      SELECT snapshot_json, title, icon_json, cover_json FROM page_versions
      WHERE page_id = d.page_id ORDER BY created_at DESC LIMIT 1
    ) l
    WHERE l.snapshot_json IS d.snapshot_json AND l.title IS p.title
      AND l.icon_json IS p.icon_json AND l.cover_json IS p.cover_json
  )`;

export async function captureSessionVersion(db: D1Database, pageId: string): Promise<boolean> {
  const result = await db.prepare(CAPTURE_SQL).bind(newId(), pageId).run();
  return (result.meta?.changes ?? 0) > 0;
}
