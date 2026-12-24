const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/leaveResource.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER", "PARENT", "STUDENT"];

router.patch("/type/:id/status", authMiddleware(roles), controller.updateLeaveTypeStatus);
router.get("/define-policy/options", authMiddleware(roles), controller.getDefinePolicyOptions);
router.patch("/define-policy/:id/status", authMiddleware(roles), controller.updateLeavePolicyStatus);
router.patch("/staff-requests/:id/status", authMiddleware(roles), controller.updateStaffLeaveStatus);
router.post("/staff-balance/initialize", authMiddleware(roles), controller.initializeStaffBalances);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);

module.exports = router;
