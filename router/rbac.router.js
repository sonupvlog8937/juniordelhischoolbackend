const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/rbac.controller");
const { requirePermission } = require("../middleware/rbac.middleware");

const router = express.Router();

const ALL_AUTH_ROLES = [
  "SUPERADMIN",
  "SUPER_ADMIN",
  "SCHOOL",
  "ADMIN",
  "VICEADMIN",
  "VICE_ADMIN",
  "TEACHER",
  "ACCOUNTANT",
  "RECEPTIONIST",
  "LIBRARIAN",
  "PARENT",
  "STUDENT",
];

// Public unauthenticated routes for Login role dropdown & RBAC staff login
router.get("/public-roles", controller.getPublicRoles);
router.post("/login", controller.staffRbacLogin);

// Any authenticated user can fetch their own resolved permissions
router.get("/my-permissions", authMiddleware(ALL_AUTH_ROLES), controller.getMyPermissions);

// Access Control management endpoints (permission-guarded on backend)
router.get(
  "/bootstrap",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "view"),
  controller.getBootstrap
);
router.post(
  "/seed",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "add"),
  controller.seedDefaults
);
router.post(
  "/roles",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "add"),
  controller.createRole
);
router.put(
  "/roles/:id",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "edit"),
  controller.updateRole
);
router.delete(
  "/roles/:id",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "delete"),
  controller.deleteRole
);
router.post(
  "/roles/:id/copy",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "edit"),
  controller.copyRolePermissions
);
router.post(
  "/roles/:id/reset",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "edit"),
  controller.resetRolePermissions
);
router.put(
  "/role-permissions/:roleId",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "edit"),
  controller.saveRolePermissions
);
router.post(
  "/user-assignments",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "edit"),
  controller.assignUserRoles
);
router.get(
  "/audit-logs",
  authMiddleware(ALL_AUTH_ROLES),
  requirePermission("access_control.control", "view"),
  controller.getAuditLogs
);

module.exports = router;
