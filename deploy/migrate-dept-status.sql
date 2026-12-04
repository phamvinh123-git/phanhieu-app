-- Chuyển việc liên phòng sang theo dõi trạng thái THEO TỪNG PHÒNG (chạy một lần, sau khi drizzle-kit push
-- đã thêm cột task_departments.status). Giờ ghi vào bảng luôn theo UTC.
BEGIN;

-- 1) Mặc định: phần việc của mỗi phòng = trạng thái chung hiện tại của nhiệm vụ
UPDATE task_departments td SET status = t.status FROM tasks t WHERE t.id = td.task_id;

-- 2) Việc liên phòng mà lần đổi trạng thái gần nhất do một Trưởng phòng thực hiện:
--    phòng của người đó giữ trạng thái; các phòng phối hợp lùi một bậc
--    (Hoàn thành -> Đang thực hiện, Đang thực hiện -> Cần làm) để tự xác nhận phần của mình.
WITH joint AS (SELECT task_id FROM task_departments GROUP BY task_id HAVING count(*) > 1),
last AS (
  SELECT DISTINCT ON (h.task_id) h.task_id, h.changed_by
  FROM task_status_history h JOIN joint j ON j.task_id = h.task_id
  ORDER BY h.task_id, h.changed_at DESC, h.id DESC
),
tp AS (SELECT user_id, department_id FROM user_roles WHERE role = 'truong_phong' AND department_id IS NOT NULL)
UPDATE task_departments td
SET status = CASE WHEN t.status = 'done' THEN 'in_progress'::task_status ELSE 'todo'::task_status END,
    status_updated_at = (now() AT TIME ZONE 'UTC')
FROM tasks t, last l
WHERE t.id = td.task_id AND l.task_id = t.id AND t.status <> 'todo'
  -- người đổi gần nhất là Trưởng phòng của một phòng trong chính việc này
  AND EXISTS (SELECT 1 FROM task_departments x JOIN tp ON tp.department_id = x.department_id
              WHERE x.task_id = t.id AND tp.user_id = l.changed_by)
  -- và phòng đang xét KHÔNG phải phòng của người đó
  AND NOT EXISTS (SELECT 1 FROM tp WHERE tp.user_id = l.changed_by AND tp.department_id = td.department_id);

-- 3) Tính lại trạng thái chung + ghi lịch sử
CREATE TEMP TABLE agg AS
SELECT task_id,
       CASE WHEN bool_and(status = 'done') THEN 'done' WHEN bool_and(status = 'todo') THEN 'todo' ELSE 'in_progress' END::task_status AS st
FROM task_departments GROUP BY task_id;

INSERT INTO task_status_history (task_id, from_status, to_status, changed_by, changed_at)
SELECT t.id, t.status, a.st, NULL, (now() AT TIME ZONE 'UTC')
FROM tasks t JOIN agg a ON a.task_id = t.id
WHERE t.level = 'branch' AND t.status <> a.st;

INSERT INTO audit_logs (actor_name, action, entity_type, summary, created_at)
SELECT 'Hệ thống', 'system.dept_status', 'system',
       'Chuyển sang theo dõi trạng thái theo từng phòng: ' || count(*) || ' việc liên phòng được tính lại trạng thái chung',
       (now() AT TIME ZONE 'UTC')
FROM tasks t JOIN agg a ON a.task_id = t.id
WHERE t.level = 'branch' AND t.status <> a.st;

UPDATE tasks t SET status = a.st, updated_at = (now() AT TIME ZONE 'UTC')
FROM agg a WHERE a.task_id = t.id AND t.level = 'branch' AND t.status <> a.st;

COMMIT;
