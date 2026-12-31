const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/exam.controller");
const reportCard = require("../controller/reportCard.controller");
const bulkAttendance = require("../controller/bulkAttendance.controller");
const testAssignment = require("../controller/testAssignment.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICE_ADMIN", "TEACHER", "RECEPTIONIST", "ACCOUNTANT", "LIBRARIAN"];
const readRoles = [...roles, "VICEADMIN", "STUDENT", "PARENT"];
const systemWriteAccess = (req, res, next) => {
	if (req.params.resource === "system" && !["SCHOOL", "VICE_ADMIN"].includes(req.user?.role)) {
		return res.status(403).json({ success: false, message: "Only school administrators can change Exam Systems" });
	}
	return next();
};

router.get("/summary", authMiddleware(readRoles), controller.summary);
router.get("/options", authMiddleware(readRoles), controller.options);
router.post("/calculate-grade", authMiddleware(roles), controller.calculateGrade);
router.post("/generate-report-card", authMiddleware(roles), controller.generateReportCard);
router.get("/reports/attendance", authMiddleware(roles), controller.attendanceReport);
router.get("/reports/routine", authMiddleware(roles), controller.routineReport);
router.get("/students", authMiddleware(readRoles), controller.examStudents);
router.get("/register", authMiddleware(roles), controller.registerData);
router.get("/hall-ticket/students", authMiddleware(readRoles), controller.hallTicketStudents);
router.get("/marks-template", authMiddleware(roles), controller.marksTemplate);
router.post("/auto-schedule", authMiddleware(roles), controller.autoSchedule);
router.post("/import-marks", authMiddleware(roles), controller.importMarks);
router.post("/purge-marks", authMiddleware(roles), controller.purgeMarks);
router.post("/import-remarks", authMiddleware(roles), controller.importRemarks);
router.post("/subject-remarks/bulk", authMiddleware(roles), controller.bulkSubjectRemarks);
router.post("/co-scholastic-marks/bulk", authMiddleware(roles), controller.bulkCoScholasticMarks);
router.post("/approaches-to-learning/bulk", authMiddleware(roles), controller.bulkApproachesToLearning);
router.post("/hall-tickets/generate", authMiddleware(roles), controller.generateHallTickets);
router.post("/promote-structure/execute", authMiddleware(["SCHOOL", "VICE_ADMIN"]), controller.promoteStructureExecute);
router.get("/report-card-config", authMiddleware(readRoles), reportCard.getConfig);
router.put("/report-card-config", authMiddleware(roles), reportCard.saveConfig);
router.get("/report-card-data", authMiddleware(readRoles), reportCard.data);
router.get("/my-results", authMiddleware(readRoles), controller.myResults);
router.get("/my-tests", authMiddleware(readRoles), testAssignment.myTests);
router.get("/my-schedule", authMiddleware(readRoles), controller.myExamSchedule);
router.post("/signature-image", authMiddleware(roles), controller.uploadSignatureImage);
router.post("/question-file", authMiddleware(roles), controller.uploadQuestionFile);
// Bulk attendance update (exam attendance sheets + working-days templates)
router.get("/bulk-attendance/sheet", authMiddleware(roles), bulkAttendance.sheet);
router.get("/bulk-attendance/records", authMiddleware(roles), bulkAttendance.records);
router.post("/bulk-attendance/save", authMiddleware(roles), bulkAttendance.save);
router.patch("/bulk-attendance/:id/lock", authMiddleware(roles), bulkAttendance.lock);
router.delete("/bulk-attendance/:id", authMiddleware(roles), bulkAttendance.remove);
router.post("/working-days/calculate", authMiddleware(roles), bulkAttendance.calculateWorkingDays);
router.post("/working-days", authMiddleware(roles), bulkAttendance.saveTemplate);
router.put("/working-days/:id", authMiddleware(roles), bulkAttendance.saveTemplate);
// Test assignment (admin/teacher management + public unique-link student runner)
router.get("/public/test/:token", testAssignment.publicGet);
router.post("/public/test/:token/start", testAssignment.publicStart);
router.post("/public/test/:token/submit", testAssignment.publicSubmit);
router.get("/test-assignments/sources", authMiddleware(roles), testAssignment.sources);
router.get("/test-assignments", authMiddleware(readRoles), testAssignment.list);
router.post("/test-assignments", authMiddleware(roles), testAssignment.create);
router.get("/test-assignments/:id", authMiddleware(readRoles), testAssignment.detail);
router.put("/test-assignments/:id", authMiddleware(roles), testAssignment.update);
router.delete("/test-assignments/:id", authMiddleware(roles), testAssignment.remove);
router.patch("/test-assignments/:id/status", authMiddleware(roles), testAssignment.toggleStatus);
router.post("/test-assignments/:id/duplicate", authMiddleware(roles), testAssignment.duplicate);
router.post("/test-assignments/:id/students", authMiddleware(roles), testAssignment.addStudents);
router.post("/test-assignments/:id/students/bulk-update", authMiddleware(roles), testAssignment.bulkUpdateStudents);
router.patch("/test-assignments/:id/students/:assigneeId", authMiddleware(roles), testAssignment.updateStudent);
router.delete("/test-assignments/:id/students/:assigneeId", authMiddleware(roles), testAssignment.removeStudent);
router.post("/test-assignments/:id/sync-marks", authMiddleware(roles), testAssignment.syncMarks);
router.get("/:resource", authMiddleware(readRoles), controller.list);
router.post("/:resource", authMiddleware(roles), systemWriteAccess, controller.create);
router.put("/:resource/:id", authMiddleware(roles), systemWriteAccess, controller.update);
router.delete("/:resource/:id", authMiddleware(roles), systemWriteAccess, controller.remove);

module.exports = router;
