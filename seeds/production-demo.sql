-- Optional operator action. Run only on the approved production database.
-- The target schema must already contain the application tables.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '15s';

INSERT INTO labs (name) VALUES ('Exercise 4 Demo Lab')
ON CONFLICT (name) DO NOTHING;

-- The schema allows repeated workstation names. Serialize this check and insert
-- with other workstation writes without changing the existing schema.
LOCK TABLE workstations IN SHARE ROW EXCLUSIVE MODE;

INSERT INTO workstations (lab_id, name)
SELECT labs.id, demo.name
FROM labs
CROSS JOIN (VALUES ('Demo Workstation 1'), ('Demo Workstation 2')) AS demo(name)
WHERE labs.name = 'Exercise 4 Demo Lab'
  AND NOT EXISTS (
    SELECT 1
    FROM workstations
    WHERE workstations.lab_id = labs.id AND workstations.name = demo.name
  );

SELECT labs.name AS lab, workstations.name AS workstation
FROM labs
JOIN workstations ON workstations.lab_id = labs.id
WHERE labs.name = 'Exercise 4 Demo Lab'
  AND workstations.name IN ('Demo Workstation 1', 'Demo Workstation 2')
ORDER BY workstations.name;

COMMIT;
