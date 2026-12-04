-- Sửa lần chuyển đổi trước: phòng phối hợp CHƯA từng tự cập nhật việc liên phòng thì phần việc của
-- phòng đó là "Cần làm" (trước đây bị đặt "Đang thực hiện"). Giữ nguyên nếu:
--  - người thuộc phòng đó từng đổi trạng thái việc này, hoặc
--  - Thư ký / lãnh đạo đã xác nhận cả việc HOÀN THÀNH (phần việc của phòng đang là Hoàn thành), hoặc
--  - phòng đã tự đánh dấu sau khi chuyển sang cách theo dõi theo từng phòng.
BEGIN;

CREATE TEMP TABLE mig AS
SELECT COALESCE(max(created_at), '1970-01-01'::timestamp) + interval '5 seconds' AS at
FROM audit_logs WHERE action = 'system.dept_status';

CREATE TEMP TABLE fixed AS
WITH joint AS (SELECT task_id FROM task_departments GROUP BY task_id HAVING count(*) > 1),
touch AS (
  SELECT DISTINCT h.task_id, ur.department_id
  FROM task_status_history h
  JOIN user_roles ur ON ur.user_id = h.changed_by AND ur.role = 'truong_phong' AND ur.department_id IS NOT NULL
),
lead AS (
  SELECT DISTINCT h.task_id
  FROM task_status_history h
  JOIN user_roles ur ON ur.user_id = h.changed_by AND ur.role IN ('tkph', 'admin', 'bgd')
)
SELECT td.id
FROM task_departments td JOIN joint j ON j.task_id = td.task_id
WHERE td.status <> 'todo'
  AND (td.status_updated_at IS NULL OR td.status_updated_at <= (SELECT at FROM mig))
  AND NOT EXISTS (SELECT 1 FROM touch t WHERE t.task_id = td.task_id AND t.department_id = td.department_id)
  AND NOT (td.status = 'done' AND EXISTS (SELECT 1 FROM lead l WHERE l.task_id = td.task_id));

UPDATE task_departments td
SET prev_status = td.status, status = 'todo', status_updated_at = (now() AT TIME ZONE 'UTC')
WHERE td.id IN (SELECT id FROM fixed);

CREATE TEMP TABLE agg AS
SELECT task_id,
       CASE WHEN bool_and(status = 'done') THEN 'done' WHEN bool_and(status = 'todo') THEN 'todo' ELSE 'in_progress' END::task_status AS st
FROM task_departments GROUP BY task_id;

INSERT INTO task_status_history (task_id, from_status, to_status, changed_by, changed_at)
SELECT t.id, t.status, a.st, NULL, (now() AT TIME ZONE 'UTC')
FROM tasks t JOIN agg a ON a.task_id = t.id WHERE t.level = 'branch' AND t.status <> a.st;

INSERT INTO audit_logs (actor_name, action, entity_type, summary, created_at)
SELECT 'Hệ thống', 'system.dept_status', 'system',
       'Sửa trạng thái theo phòng: ' || (SELECT count(*) FROM fixed) || ' phần việc của phòng chưa tự cập nhật được đưa về Cần làm',
       (now() AT TIME ZONE 'UTC');

UPDATE tasks t SET status = a.st, updated_at = (now() AT TIME ZONE 'UTC')
FROM agg a WHERE a.task_id = t.id AND t.level = 'branch' AND t.status <> a.st;

COMMIT;
