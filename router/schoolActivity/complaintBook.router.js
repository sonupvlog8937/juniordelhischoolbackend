const express = require("express");
const router = express.Router();
const auth = require("../../auth/auth");
const ctrl = require("../../controller/schoolActivity/complaintBook.controller");

const ROLES = ["SCHOOL", "VICEADMIN", "VICE_ADMIN", "TEACHER", "RECEPTIONIST"];
const STUDENT_ROLES = [...ROLES, "STUDENT", "PARENT"];

// Static student/parent self-service routes must precede /:id
router.get("/my", auth(STUDENT_ROLES), ctrl.myComplaints);
router.post("/my", auth(STUDENT_ROLES), ctrl.createMyComplaint);
router.delete("/my/:id", auth(STUDENT_ROLES), ctrl.deleteMyComplaint);

router.get("/", auth(ROLES), ctrl.getAll);
router.post("/", auth(ROLES), ctrl.create);
router.put("/:id", auth(ROLES), ctrl.update);
router.patch("/:id/status", auth(ROLES), ctrl.updateStatus);
router.delete("/bulk", auth(ROLES), ctrl.bulkRemove);
router.delete("/:id", auth(ROLES), ctrl.remove);

module.exports = router;
