const express = require("express");
const authMiddleware = require("../auth/auth");
const {
  getStaffAttendanceFilters,
  getStaffAttendanceReport,
} = require("../controller/staffAttendanceReport.controller");

const router = express.Router();

router.get("/filters", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getStaffAttendanceFilters);
router.get("/", authMiddleware(["SCHOOL", "ADMIN", "STAFF"]), getStaffAttendanceReport);

module.exports = router;
