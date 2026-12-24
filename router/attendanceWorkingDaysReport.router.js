const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getAttendanceWorkingDaysFilters,
  getAttendanceWorkingDaysReport,
} = require("../controller/attendanceWorkingDaysReport.controller");

const router = express.Router();

router.get("/filters", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getAttendanceWorkingDaysFilters);
router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getAttendanceWorkingDaysReport);

module.exports = router;
