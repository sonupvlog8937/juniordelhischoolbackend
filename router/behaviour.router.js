const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/behaviour.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER", "PARENT", "STUDENT"];

router.get("/my-dashboard", authMiddleware(roles), controller.getMyDashboard);
router.get("/my-tickets", authMiddleware(roles), controller.getMyTickets);
router.get("/dashboard", authMiddleware(roles), controller.getDashboard);
router.get("/dashboard/students", authMiddleware(roles), controller.getDashboardStudents);
router.get("/quick-log/options", authMiddleware(roles), controller.getQuickLogOptions);
router.post("/quick-log/entry", authMiddleware(roles), controller.createQuickLogEntry);
router.get("/escalation-tickets/list", authMiddleware(roles), controller.getEscalationTickets);
router.post("/escalation-tickets/raise", authMiddleware(roles), controller.raiseEscalationTicket);
router.put("/escalation-tickets/:id/status", authMiddleware(roles), controller.updateEscalationTicketStatus);
router.get("/reports/score", authMiddleware(roles), controller.getScoreReport);
router.get("/reports/conduct", authMiddleware(roles), controller.getConductReport);
router.get("/class-roster/list", authMiddleware(roles), controller.getClassRoster);
router.get("/categories/list", authMiddleware(roles), controller.getCategoriesList);
router.post("/categories/save", authMiddleware(roles), controller.createCategory);
router.put("/categories/item/:id", authMiddleware(roles), controller.updateCategory);
router.get("/escalation-levels/list", authMiddleware(roles), controller.getEscalationLevelsList);
router.post("/escalation-levels/save", authMiddleware(roles), controller.createEscalationLevel);
router.put("/escalation-levels/item/:id", authMiddleware(roles), controller.updateEscalationLevel);
router.get("/my-escalations/list", authMiddleware(roles), controller.getMyEscalationsList);
router.get("/staff-student/list", authMiddleware(roles), controller.getStaffStudentList);
router.get("/staff-student/search-students", authMiddleware(roles), controller.searchStaffStudentCandidates);
router.post("/staff-student/assign", authMiddleware(roles), controller.assignStudentsToStaff);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);

module.exports = router;
