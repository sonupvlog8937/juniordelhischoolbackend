const express = require("express");
const authMiddleware = require("../auth/auth");
const controller = require("../controller/account.controller");

const router = express.Router();
const roles = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "ACCOUNTANT", "RECEPTIONIST", "TEACHER", "PARENT", "STUDENT"];

router.get("/payment-requests/students/search", authMiddleware(roles), controller.searchStudents);
router.patch("/payment-requests/:id/status", authMiddleware(roles), controller.updatePaymentRequestStatus);
router.get("/event-collections/options", authMiddleware(roles), controller.getEventCollectionOptions);
router.patch("/event-collections/:id/status", authMiddleware(roles), controller.updateEventCollectionStatus);
router.patch("/income-category/:id/status", authMiddleware(roles), controller.updateCategoryStatus);
router.patch("/expense-category/:id/status", authMiddleware(roles), controller.updateCategoryStatus);
router.patch("/account-head/:id/status", authMiddleware(roles), controller.updateAccountHeadStatus);
router.patch("/account-head/:id/default", authMiddleware(roles), controller.setDefaultAccountHead);
router.get("/income/options", authMiddleware(roles), controller.getIncomeOptions);
router.patch("/income/:id/status", authMiddleware(roles), controller.updateIncomeStatus);
router.get("/expenses/options", authMiddleware(roles), controller.getExpenseOptions);
router.patch("/expenses/:id/status", authMiddleware(roles), controller.updateExpenseStatus);
router.get("/overall-summary/options", authMiddleware(roles), controller.getOverallSummaryOptions);

router.get("/:resource", authMiddleware(roles), controller.list);
router.post("/:resource", authMiddleware(roles), controller.create);
router.put("/:resource/:id", authMiddleware(roles), controller.update);
router.delete("/:resource/:id", authMiddleware(roles), controller.remove);

module.exports = router;
