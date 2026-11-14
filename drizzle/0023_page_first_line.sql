-- The first line of a page's body, kept beside its title so a page with content but no title can
-- be listed by what it says ("Notes from Tuesday's call…") instead of "Untitled", with no extra
-- query per title. The page Durable Object rewrites it with every snapshot (see `firstLineOf` in
-- src/lib/page-title.ts); this fills it in once for the pages that already exist, from the
-- stored snapshot: the first top-level block whose inline text is not empty.
ALTER TABLE `pages` ADD `first_line` text DEFAULT '' NOT NULL;
--> statement-breakpoint
UPDATE `pages` SET `first_line` = COALESCE((
  SELECT substr(trim(replace(replace(replace(group_concat(
           COALESCE(
             json_extract(c.value, '$.text'),
             (SELECT group_concat(json_extract(l.value, '$.text'), '')
                FROM json_each(c.value, '$.content') l),
             CASE WHEN json_extract(c.value, '$.type') = 'mention'
                  THEN CASE WHEN json_extract(c.value, '$.props.kind') IN ('page', 'link')
                            THEN json_extract(c.value, '$.props.label')
                            ELSE '@' || json_extract(c.value, '$.props.label') END END,
             ''
           ), ''), char(10), ' '), char(13), ' '), char(9), ' ')), 1, 160) AS line
    FROM page_documents d,
         json_each(CASE WHEN json_valid(d.snapshot_json) AND json_type(d.snapshot_json) = 'array'
                        THEN d.snapshot_json ELSE '[]' END) b,
         json_each(CASE WHEN json_type(b.value, '$.content') = 'array'
                        THEN json_extract(b.value, '$.content') ELSE '[]' END) c
   WHERE d.page_id = `pages`.`id`
   GROUP BY b.key
  HAVING line <> ''
   ORDER BY CAST(b.key AS INTEGER)
   LIMIT 1
), '')
WHERE `kind` = 'page' AND `parent_type` <> 'database' AND `archived` = 0;
--> statement-breakpoint
-- Looked up by page when an unused page is discarded (and when a page is deleted for good);
-- both tables were only indexed by person first.
CREATE INDEX IF NOT EXISTS `page_visits_page_idx` ON `page_visits` (`page_id`);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS `page_favorites_page_idx` ON `page_favorites` (`page_id`);
