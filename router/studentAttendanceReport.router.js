const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getStudentAttendanceFilters,
  getStudentAttendanceReport,
} = require("../controller/studentAttendanceReport.controller");

const router = express.Router();

router.get("/filters", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getStudentAttendanceFilters);
router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getStudentAttendanceReport);

module.exports = router;
