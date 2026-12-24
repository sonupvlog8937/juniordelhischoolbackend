const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/masterConfiguration.controller");

const router = express.Router();
const schoolOnly = authMiddleware(["SCHOOL"]);
const allReadRoles = authMiddleware([
  "SCHOOL",
  "SUPERADMIN",
  "ADMIN",
  "VICEADMIN",
  "TEACHER",
  "ACCOUNTANT",
  "RECEPTIONIST",
  "LIBRARIAN",
  "PARENT",
  "STUDENT",
]);
router.get("/all-settings", allReadRoles, controller.getAllSettings);
router.post("/mail/test", schoolOnly, controller.testMailConfiguration);
router.get("/sms-templates", schoolOnly, controller.getSmsTemplateWorkspace);
router.put("/sms-templates/system/:key", schoolOnly, controller.updateSystemSmsTemplate);
router.get("/:module", schoolOnly, controller.getModule);
router.post("/:module", schoolOnly, controller.createModuleRecord);
router.put("/:module/:id", schoolOnly, controller.updateModuleRecord);
router.post("/:module/:id/set-default", schoolOnly, controller.setDefaultRecord);
router.delete("/:module/:id", schoolOnly, controller.deleteModuleRecord);
module.exports = router;
