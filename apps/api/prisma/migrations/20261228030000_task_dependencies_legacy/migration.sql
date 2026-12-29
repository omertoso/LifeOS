-- 保留旧关联编号用于旧客户端。无法激活的历史关系仍保存在备份里。
WITH RECURSIVE
edge(before_id, after_id) AS (
  SELECT beforeId, afterId FROM TaskDependency
  UNION
  SELECT l.sourceId, l.targetId FROM EntityLink l
  JOIN Task a ON a.id = l.sourceId JOIN Task b ON b.id = l.targetId
  WHERE l.sourceType = 'task' AND l.targetType = 'task' AND l.relation = 'blocks'
),
reach(source_id, target_id) AS (
  SELECT before_id, after_id FROM edge
  UNION
  SELECT reach.source_id, edge.after_id FROM reach JOIN edge ON reach.target_id = edge.before_id
)
UPDATE EntityLink SET relation = 'legacy_blocks:' || id
WHERE sourceType = 'task' AND targetType = 'task' AND relation = 'blocks'
  AND NOT EXISTS (SELECT 1 FROM TaskDependency d WHERE d.beforeId = sourceId AND d.afterId = targetId)
  AND EXISTS (SELECT 1 FROM reach WHERE source_id = targetId AND target_id = sourceId);

INSERT OR IGNORE INTO TaskDependency (beforeId, afterId)
SELECT l.sourceId, l.targetId FROM EntityLink l
JOIN Task a ON a.id = l.sourceId JOIN Task b ON b.id = l.targetId
WHERE l.sourceType = 'task' AND l.targetType = 'task' AND l.relation = 'blocks'
  AND a.id <> b.id AND a.projectId = b.projectId;
