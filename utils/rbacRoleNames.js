const rawRbacRoleKey = (value) =>
  String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_");

const normalizeRbacRoleKey = (value) => {
  const key = rawRbacRoleKey(value);
  return key === "teacheer" ? "teacher" : key;
};

const canonicalRbacRoleName = (value) => {
  const name = String(value || "").trim();
  return normalizeRbacRoleKey(name) === "teacher" ? "Teacher" : name;
};

const isDuplicateTeacherRole = (role) => {
  const rawKey = rawRbacRoleKey(role?.key);
  const rawName = rawRbacRoleKey(role?.name);
  const key = normalizeRbacRoleKey(role?.key);
  const nameKey = normalizeRbacRoleKey(role?.name);
  return rawKey === "teacheer" || rawName === "teacheer" || (nameKey === "teacher" && key !== "teacher");
};

module.exports = {
  normalizeRbacRoleKey,
  canonicalRbacRoleName,
  isDuplicateTeacherRole,
};
