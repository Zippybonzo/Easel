INSERT OR IGNORE INTO `file_refs` (`file_id`, `ref_type`, `ref_id`, `page_id`, `created_at`)
SELECT f.`id`, 'block', b.`page_id` || ':' || b.`block_id`, b.`page_id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `page_block_index` b
JOIN `files` f ON f.`id` = b.`ref_file_id`
JOIN `pages` p ON p.`id` = b.`page_id`;
--> statement-breakpoint
INSERT OR IGNORE INTO `file_refs` (`file_id`, `ref_type`, `ref_id`, `page_id`, `created_at`)
SELECT f.`id`, 'block',
  d.`page_id` || ':' || COALESCE(json_extract(d.`snapshot_json`, substr(t.`path`, 1, length(t.`path`) - 6) || '.id'), ''),
  d.`page_id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `page_documents` d
JOIN json_tree(CASE WHEN json_valid(d.`snapshot_json`) THEN d.`snapshot_json` ELSE '[]' END) t
JOIN `files` f ON f.`id` = CASE
  WHEN t.`key` = 'fileId' THEN t.`value`
  ELSE substr(t.`value`, instr(t.`value`, '/api/files/') + 11, 26)
END
WHERE t.`type` = 'text' AND t.`path` LIKE '%.props'
  AND (t.`key` = 'fileId' OR (t.`key` = 'url' AND instr(t.`value`, '/api/files/') > 0));
--> statement-breakpoint
INSERT OR IGNORE INTO `file_refs` (`file_id`, `ref_type`, `ref_id`, `page_id`, `created_at`)
SELECT f.`id`, 'property', pv.`page_id` || ':' || pv.`property_id`, pv.`page_id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `property_values` pv
JOIN `properties` pr ON pr.`id` = pv.`property_id` AND pr.`type` = 'files'
JOIN json_each(CASE WHEN json_valid(pv.`value_json`) AND json_type(pv.`value_json`) = 'array' THEN pv.`value_json` ELSE '[]' END) j
JOIN `files` f ON f.`id` = j.`value`;
--> statement-breakpoint
INSERT OR IGNORE INTO `file_refs` (`file_id`, `ref_type`, `ref_id`, `page_id`, `created_at`)
SELECT f.`id`, 'icon', p.`id`, p.`id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `pages` p
JOIN `files` f ON f.`id` = json_extract(CASE WHEN json_valid(p.`icon_json`) THEN p.`icon_json` END, '$.fileId')
WHERE json_extract(CASE WHEN json_valid(p.`icon_json`) THEN p.`icon_json` END, '$.type') = 'file';
--> statement-breakpoint
INSERT OR IGNORE INTO `file_refs` (`file_id`, `ref_type`, `ref_id`, `page_id`, `created_at`)
SELECT f.`id`, 'cover', p.`id`, p.`id`, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
FROM `pages` p
JOIN `files` f ON f.`id` = json_extract(CASE WHEN json_valid(p.`cover_json`) THEN p.`cover_json` END, '$.fileId')
WHERE json_extract(CASE WHEN json_valid(p.`cover_json`) THEN p.`cover_json` END, '$.type') = 'file';
