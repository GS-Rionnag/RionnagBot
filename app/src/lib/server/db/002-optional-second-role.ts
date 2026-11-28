/**
 * The second role became optional (owner decision, 2026-11-28). The column is replaced
 * in place: rebuilding the table would cascade-delete the availability rows.
 * Never edit this file after release: add a new migration instead.
 */
export const optionalSecondRole = `
ALTER TABLE profiles ADD COLUMN second_role_optional TEXT;
UPDATE profiles SET second_role_optional = second_role;
ALTER TABLE profiles DROP COLUMN second_role;
ALTER TABLE profiles RENAME COLUMN second_role_optional TO second_role;
`;
