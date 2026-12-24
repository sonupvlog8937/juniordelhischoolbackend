const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/humanResource.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER", "PARENT", "STUDENT"];

router.get("/add-staff/options", authMiddleware(roles), controller.getAddStaffOptions);
router.patch("/manage-staff/:id/status", authMiddleware(roles), controller.updateStaffStatus);
router.patch("/manage-staff/:id/password", authMiddleware(roles), controller.updateStaffPassword);
router.patch("/manage-staff/:id/photo", authMiddleware(roles), controller.updateStaffPhoto);
router.get("/payroll/options", authMiddleware(roles), controller.getPayrollOptions);
router.post("/payroll/generate", authMiddleware(roles), controller.generatePayroll);
router.patch("/payroll/:id/pay", authMiddleware(roles), controller.payPayroll);
router.patch("/payroll/:id/status", authMiddleware(roles), controller.updatePayrollStatus);
router.get("/staff-attendance/list", authMiddleware(roles), controller.getStaffAttendance);
router.post("/staff-attendance/mark", authMiddleware(roles), controller.markStaffAttendance);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);

module.exports = router;
