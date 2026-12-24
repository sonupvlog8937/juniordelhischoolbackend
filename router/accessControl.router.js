const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/accessControl.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER"];

router.get("/bootstrap", authMiddleware(roles), controller.getBootstrap);
router.post("/seed-roles", authMiddleware(roles), controller.seedRoles);
router.post("/sync-modules", authMiddleware(roles), controller.syncModules);
router.post("/role-permissions", authMiddleware(roles), controller.saveRolePermissions);
router.post("/user-overrides", authMiddleware(roles), controller.saveUserOverrides);
router.post("/portal-permissions", authMiddleware(roles), controller.savePortalPermissions);
router.get("/audit-log", authMiddleware(roles), controller.getAuditLogs);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);

module.exports = router;
