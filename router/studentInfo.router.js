const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/studentInfo.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER", "STUDENT", "PARENT"];

// Specific routes must be registered before /:resource
router.get("/dropdowns/students", authMiddleware(roles), controller.studentDropdown);
router.get("/dropdowns/classes", authMiddleware(roles), controller.classDropdown);
router.get("/attendance-message", authMiddleware(roles), controller.attendanceMessage);
router.post("/attendance-message/send", authMiddleware(roles), controller.sendAttendanceMessage);
router.post("/student-leave/apply", authMiddleware(roles), controller.applyStudentLeave);
router.get("/student-leave/records", authMiddleware(roles), controller.listStudentLeaves);
router.put("/student-leave/:id/status", authMiddleware(roles), controller.updateStudentLeaveStatus);
router.delete("/student-leave/:id", authMiddleware(roles), controller.cancelStudentLeave);
router.get("/student-leave/quotas", authMiddleware(roles), controller.listLeaveQuotas);
router.post("/student-leave/quotas", authMiddleware(roles), controller.saveLeaveQuota);
router.delete("/student-leave/quotas/:id", authMiddleware(roles), controller.deleteLeaveQuota);
router.get("/student-remarks", authMiddleware(roles), controller.listStudentRemarks);
router.post("/student-remarks", authMiddleware(roles), controller.saveStudentRemark);
router.delete("/student-remarks/:id", authMiddleware(roles), controller.deleteStudentRemark);
router.get("/student-performance", authMiddleware(roles), controller.getStudentPerformance);
router.post("/student-performance", authMiddleware(roles), controller.saveStudentPerformanceMarks);
router.post("/promote", authMiddleware(roles), controller.promoteStudents);
router.get("/leaving-certificate/:studentId", authMiddleware(roles), controller.leavingCertificate);
router.get("/leaving-certificates", authMiddleware(roles), controller.listLeavingCertificates);
router.get("/leaving-certificates/student-prefill/:studentId", authMiddleware(roles), controller.prefillLeavingCertificate);
router.post("/leaving-certificates", authMiddleware(roles), controller.createLeavingCertificate);
router.put("/leaving-certificates/:id", authMiddleware(roles), controller.updateLeavingCertificate);
router.delete("/leaving-certificates/:id", authMiddleware(roles), controller.deleteLeavingCertificate);
router.get("/leave-quota/usage", authMiddleware(roles), controller.leaveQuotaUsage);
router.get("/additional-subjects/class-sheet", authMiddleware(roles), controller.additionalSubjectsClassSheet);
router.put("/additional-subjects/bulk-save", authMiddleware(roles), controller.saveAdditionalSubjectsBulk);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);
module.exports = router;
